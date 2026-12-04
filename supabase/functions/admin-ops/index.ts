import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import { deleteR2Object, isR2Configured, objectKey, type LogicalBucket } from '../_shared/r2.ts'
import {
  isMetaWhatsAppConfigured,
  normalizeWaPhone,
  sendWhatsAppTemplate,
} from '../_shared/meta-whatsapp.ts'
import { assinaturaVencidaTemplate } from '../_shared/whatsapp-templates.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const ADMIN_CNPJ_DIGITS = '99999999000199'
const ADMIN_EMAIL = 'servidorteuposto@gmail.com'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function onlyDigits(value: string) {
  return value.replace(/\D/g, '')
}

function isAdminAccount(user: {
  email?: string | null
  identities?: Array<{ identity_data?: Record<string, unknown> | null }> | null
}) {
  const emails = new Set<string>()
  const primary = String(user.email ?? '')
    .trim()
    .toLowerCase()
  if (primary) emails.add(primary)
  for (const identity of user.identities ?? []) {
    const identityEmail = String(identity.identity_data?.email ?? '')
      .trim()
      .toLowerCase()
    if (identityEmail) emails.add(identityEmail)
  }
  return emails.has(ADMIN_EMAIL)
}

/** Lockout fica por e-mail/CNPJ e sobrevive à exclusão do posto — precisa limpar explicitamente. */
async function clearLoginLockout(
  admin: {
    rpc: (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{ error: { message: string } | null }>
  },
  posto: { email?: string | null; cnpj?: string | null },
) {
  const email = String(posto.email ?? '')
    .trim()
    .toLowerCase()
  if (email) {
    await admin.rpc('security_clear_login_lockout', { p_identifier: email })
  }

  const cnpj = onlyDigits(posto.cnpj ?? '')
  if (cnpj) {
    await admin.rpc('security_clear_login_lockout', { p_identifier: cnpj })
  }
}

function formatPostoAddress(posto: {
  endereco?: string | null
  cep?: string | null
  logradouro?: string | null
  numero?: string | null
  complemento?: string | null
  bairro?: string | null
  cidade?: string | null
  uf?: string | null
}) {
  const parts = [
    posto.logradouro,
    posto.numero,
    posto.complemento,
    posto.bairro,
    posto.cidade,
    posto.uf,
    posto.cep,
  ]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
  if (parts.length) return parts.join(', ')
  if (typeof posto.endereco === 'string' && posto.endereco.trim()) return posto.endereco.trim()
  return ''
}

function collectAvisoPhones(posto: {
  telefone?: string | null
  aviso_whatsapp_1?: string | null
  aviso_whatsapp_2?: string | null
  aviso_whatsapp_3?: string | null
  aviso_whatsapp_4?: string | null
  aviso_whatsapp_5?: string | null
}) {
  const avisos = [
    posto.aviso_whatsapp_1,
    posto.aviso_whatsapp_2,
    posto.aviso_whatsapp_3,
    posto.aviso_whatsapp_4,
    posto.aviso_whatsapp_5,
  ]
  const candidates = avisos.some(Boolean) ? avisos : [posto.telefone]
  const unique = new Set<string>()
  for (const candidate of candidates) {
    if (!candidate) continue
    const normalized = normalizeWaPhone(candidate)
    if (normalized.length >= 10 && normalized.length <= 15) unique.add(normalized)
  }
  return [...unique]
}

async function deleteR2Paths(bucket: LogicalBucket, paths: Iterable<string | null | undefined>) {
  if (!isR2Configured()) return
  for (const path of paths) {
    const key = typeof path === 'string' ? path.trim() : ''
    if (!key) continue
    try {
      await deleteR2Object(objectKey(bucket, key))
    } catch (error) {
      console.error('r2 delete failed', bucket, key, error)
    }
  }
}

async function cancelMercadoPagoPreapproval(preapprovalId: string) {
  const accessToken = Deno.env.get('MP_ACCESS_TOKEN')?.trim()
  if (!accessToken) return
  try {
    await fetch(`https://api.mercadopago.com/preapproval/${preapprovalId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'cancelled' }),
    })
  } catch (error) {
    console.error('pause_access MP cancel failed', error)
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, message: 'Método não permitido.' }, 405)
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return jsonResponse({ ok: false, message: 'Configuração do servidor incompleta.' }, 500)
    }

    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return jsonResponse({ ok: false, message: 'Não autenticado.' }, 401)
    }

    const accessToken = authHeader.slice('Bearer '.length).trim()
    if (!accessToken || accessToken === anonKey) {
      return jsonResponse({ ok: false, message: 'Não autenticado.' }, 401)
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })

    const {
      data: { user },
      error: userError,
    } = await admin.auth.getUser(accessToken)

    if (userError || !user) {
      return jsonResponse({ ok: false, message: 'Não autenticado.' }, 401)
    }

    if (!isAdminAccount(user)) {
      return jsonResponse({ ok: false, message: 'Acesso restrito ao administrador.' }, 403)
    }

    const body = await req.json()
    const action = body?.action

    if (action === 'list_accounts') {
      const { data, error } = await admin
        .from('postos')
        .select(
          'id, nome, cnpj, email, telefone, subscription_status, subscription_ends_at, user_id, created_at',
        )
        .order('created_at', { ascending: false })

      if (error) {
        return jsonResponse({ ok: false, message: error.message }, 500)
      }

      const accounts = (data ?? []).filter((row) => {
        const cnpj = onlyDigits(row.cnpj ?? '')
        const email = String(row.email ?? '').trim().toLowerCase()
        return cnpj !== ADMIN_CNPJ_DIGITS && email !== ADMIN_EMAIL
      })

      return jsonResponse({ ok: true, accounts })
    }

    if (action === 'unlock_access') {
      const postoId = body?.posto_id
      if (!postoId || typeof postoId !== 'string') {
        return jsonResponse({ ok: false, message: 'Informe o posto.' }, 400)
      }

      const { data: posto, error: postoError } = await admin
        .from('postos')
        .select('id, cnpj, email, subscription_status')
        .eq('id', postoId)
        .maybeSingle()

      if (postoError || !posto) {
        return jsonResponse({ ok: false, message: 'Posto não encontrado.' }, 404)
      }

      if (
        onlyDigits(posto.cnpj ?? '') === ADMIN_CNPJ_DIGITS ||
        String(posto.email ?? '').trim().toLowerCase() === ADMIN_EMAIL
      ) {
        return jsonResponse({ ok: false, message: 'Conta administrativa não pode ser alterada.' }, 400)
      }

      const { data: updated, error: updateError } = await admin
        .from('postos')
        .update({
          subscription_status: 'active',
          subscription_ends_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', postoId)
        .select(
          'id, nome, cnpj, email, telefone, subscription_status, subscription_ends_at, user_id, created_at',
        )
        .single()

      if (updateError || !updated) {
        return jsonResponse({ ok: false, message: updateError?.message ?? 'Falha ao liberar acesso.' }, 500)
      }

      return jsonResponse({
        ok: true,
        message: 'Acesso liberado com sucesso.',
        account: updated,
      })
    }

    if (action === 'pause_access') {
      const postoId = body?.posto_id
      if (!postoId || typeof postoId !== 'string') {
        return jsonResponse({ ok: false, message: 'Informe o posto.' }, 400)
      }

      const { data: posto, error: postoError } = await admin
        .from('postos')
        .select(
          'id, nome, cnpj, email, telefone, endereco, cep, logradouro, numero, complemento, bairro, cidade, uf, aviso_whatsapp_1, aviso_whatsapp_2, aviso_whatsapp_3, aviso_whatsapp_4, aviso_whatsapp_5, subscription_status, mp_preapproval_id',
        )
        .eq('id', postoId)
        .maybeSingle()

      if (postoError || !posto) {
        return jsonResponse({ ok: false, message: 'Posto não encontrado.' }, 404)
      }

      if (
        onlyDigits(posto.cnpj ?? '') === ADMIN_CNPJ_DIGITS ||
        String(posto.email ?? '').trim().toLowerCase() === ADMIN_EMAIL
      ) {
        return jsonResponse({ ok: false, message: 'Conta administrativa não pode ser alterada.' }, 400)
      }

      if (posto.subscription_status !== 'active') {
        return jsonResponse({ ok: false, message: 'Esta conta já está inativa.' }, 400)
      }

      if (posto.mp_preapproval_id) {
        await cancelMercadoPagoPreapproval(String(posto.mp_preapproval_id))
      }

      const nowIso = new Date().toISOString()
      const { data: updated, error: updateError } = await admin
        .from('postos')
        .update({
          subscription_status: 'expired',
          subscription_ends_at: nowIso,
          cancel_at_period_end: true,
          subscription_cancelled_at: nowIso,
          billing_mode: 'one_time',
          mp_preapproval_id: null,
          updated_at: nowIso,
        })
        .eq('id', postoId)
        .select(
          'id, nome, cnpj, email, telefone, subscription_status, subscription_ends_at, user_id, created_at',
        )
        .single()

      if (updateError || !updated) {
        return jsonResponse({ ok: false, message: updateError?.message ?? 'Falha ao pausar acesso.' }, 500)
      }

      let whatsappSent = false
      const phones = collectAvisoPhones(posto)
      if (isMetaWhatsAppConfigured() && phones.length) {
        const tpl = assinaturaVencidaTemplate({
          nome: posto.nome,
          cnpj: posto.cnpj,
          endereco: formatPostoAddress(posto),
        })
        const results = await Promise.all(
          phones.map((phone) =>
            sendWhatsAppTemplate({
              to: phone,
              name: tpl.name,
              language: tpl.language,
              bodyParams: tpl.bodyParams,
            }),
          ),
        )
        whatsappSent = results.some(Boolean)
      }

      return jsonResponse({
        ok: true,
        message: 'Acesso pausado. A conta permanece inativa até a renovação.',
        account: updated,
        whatsapp_sent: whatsappSent,
      })
    }

    if (action === 'impersonate') {
      const postoId = body?.posto_id
      if (!postoId || typeof postoId !== 'string') {
        return jsonResponse({ ok: false, message: 'Informe o posto.' }, 400)
      }

      const { data: posto, error: postoError } = await admin
        .from('postos')
        .select('id, nome, cnpj, email, user_id, subscription_status')
        .eq('id', postoId)
        .maybeSingle()

      if (postoError || !posto) {
        return jsonResponse({ ok: false, message: 'Posto não encontrado.' }, 404)
      }

      if (
        onlyDigits(posto.cnpj ?? '') === ADMIN_CNPJ_DIGITS ||
        String(posto.email ?? '').trim().toLowerCase() === ADMIN_EMAIL
      ) {
        return jsonResponse({ ok: false, message: 'Não é possível entrar na conta administrativa.' }, 400)
      }

      const email = String(posto.email ?? '').trim().toLowerCase()
      if (!email || !posto.user_id) {
        return jsonResponse({ ok: false, message: 'Esta conta ainda não possui usuário de login.' }, 400)
      }

      const linkResult = await admin.auth.admin.generateLink({
        type: 'magiclink',
        email,
      })

      if (linkResult.error || !linkResult.data) {
        return jsonResponse(
          { ok: false, message: linkResult.error?.message ?? 'Não foi possível gerar o acesso.' },
          500,
        )
      }

      const hashedToken =
        linkResult.data.properties?.hashed_token ??
        (linkResult.data as { hashed_token?: string }).hashed_token

      if (!hashedToken) {
        return jsonResponse({ ok: false, message: 'Token de acesso indisponível.' }, 500)
      }

      return jsonResponse({
        ok: true,
        token_hash: hashedToken,
        posto: {
          id: posto.id,
          nome: posto.nome,
          cnpj: posto.cnpj,
          email,
        },
      })
    }

    if (action === 'set_password') {
      const postoId = body?.posto_id
      const password = typeof body?.password === 'string' ? body.password : ''

      if (!postoId || typeof postoId !== 'string') {
        return jsonResponse({ ok: false, message: 'Informe o posto.' }, 400)
      }

      if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password) || !/[^a-zA-Z0-9]/.test(password)) {
        return jsonResponse(
          {
            ok: false,
            message:
              'A senha deve ter no mínimo 8 caracteres, incluindo letras, números e um caractere especial.',
          },
          400,
        )
      }

      const { data: posto, error: postoError } = await admin
        .from('postos')
        .select('id, nome, cnpj, email, user_id')
        .eq('id', postoId)
        .maybeSingle()

      if (postoError || !posto) {
        return jsonResponse({ ok: false, message: 'Posto não encontrado.' }, 404)
      }

      if (
        onlyDigits(posto.cnpj ?? '') === ADMIN_CNPJ_DIGITS ||
        String(posto.email ?? '').trim().toLowerCase() === ADMIN_EMAIL
      ) {
        return jsonResponse(
          { ok: false, message: 'Senha da conta administrativa não pode ser alterada por aqui.' },
          400,
        )
      }

      if (!posto.user_id) {
        return jsonResponse({ ok: false, message: 'Esta conta ainda não possui usuário de login.' }, 400)
      }

      const { error: updateError } = await admin.auth.admin.updateUserById(posto.user_id, {
        password,
      })

      if (updateError) {
        return jsonResponse(
          { ok: false, message: updateError.message || 'Não foi possível alterar a senha.' },
          500,
        )
      }

      await clearLoginLockout(admin, posto)

      return jsonResponse({
        ok: true,
        message: `Senha de ${posto.nome} alterada com sucesso. Bloqueio por tentativas foi liberado.`,
        posto_id: postoId,
      })
    }

    if (action === 'delete_account') {
      const postoId = body?.posto_id
      if (!postoId || typeof postoId !== 'string') {
        return jsonResponse({ ok: false, message: 'Informe o posto.' }, 400)
      }

      const { data: posto, error: postoError } = await admin
        .from('postos')
        .select('id, nome, cnpj, email, user_id')
        .eq('id', postoId)
        .maybeSingle()

      if (postoError || !posto) {
        return jsonResponse({ ok: false, message: 'Posto não encontrado.' }, 404)
      }

      if (
        onlyDigits(posto.cnpj ?? '') === ADMIN_CNPJ_DIGITS ||
        String(posto.email ?? '').trim().toLowerCase() === ADMIN_EMAIL
      ) {
        return jsonResponse({ ok: false, message: 'Conta administrativa não pode ser excluída.' }, 400)
      }

      const userId = typeof posto.user_id === 'string' ? posto.user_id : null

      // Libera lockout do e-mail/CNPJ antes de apagar — senão o próximo cadastro fica bloqueado.
      await clearLoginLockout(admin, posto)

      // Apaga o posto (cascade nos dados operacionais). Depois remove o login no Auth.
      const { error: deletePostoError } = await admin.from('postos').delete().eq('id', postoId)
      if (deletePostoError) {
        return jsonResponse(
          { ok: false, message: deletePostoError.message || 'Não foi possível excluir o posto.' },
          500,
        )
      }

      if (userId) {
        const { error: deleteUserError } = await admin.auth.admin.deleteUser(userId)
        if (deleteUserError) {
          return jsonResponse(
            {
              ok: false,
              message:
                deleteUserError.message ||
                'Posto removido, mas falhou ao excluir o login. Tente novamente.',
            },
            500,
          )
        }
      }

      return jsonResponse({
        ok: true,
        message: `Conta de ${posto.nome} excluída com sucesso.`,
        posto_id: postoId,
      })
    }

    if (action === 'list_raqs') {
      const { data, error } = await admin
        .from('fuel_analysis_reports')
        .select(
          `
          id,
          posto_id,
          razao_social,
          cnpj,
          endereco,
          author_full_name,
          submitted_at,
          created_at,
          posto:postos ( id, nome, cnpj ),
          raq_items:fuel_analysis_raq_items ( product_key, invoice_number ),
          analysis_items:fuel_analysis_items ( product_key, densidade_status )
        `,
        )
        .order('submitted_at', { ascending: false })

      if (error) {
        return jsonResponse({ ok: false, message: error.message }, 500)
      }

      const reports = (data ?? []).map((row) => {
        const posto = Array.isArray(row.posto) ? row.posto[0] : row.posto
        const raqItems = Array.isArray(row.raq_items) ? row.raq_items : []
        const analysisItems = Array.isArray(row.analysis_items) ? row.analysis_items : []
        const products = [
          ...new Set(
            [
              ...raqItems.map((item: { product_key?: string }) => item.product_key),
              ...analysisItems.map((item: { product_key?: string }) => item.product_key),
            ].filter((key): key is string => Boolean(key)),
          ),
        ]
        const invoiceNumbers = [
          ...new Set(
            raqItems
              .map((item: { invoice_number?: string | null }) => String(item.invoice_number ?? '').trim())
              .filter(Boolean),
          ),
        ]

        return {
          id: row.id,
          posto_id: row.posto_id,
          posto_nome: String(posto?.nome ?? row.razao_social ?? 'Posto'),
          posto_cnpj: String(posto?.cnpj ?? row.cnpj ?? ''),
          razao_social: row.razao_social,
          cnpj: row.cnpj,
          endereco: row.endereco,
          author_full_name: row.author_full_name,
          submitted_at: row.submitted_at,
          created_at: row.created_at,
          products,
          invoice_numbers: invoiceNumbers,
          has_inapto: analysisItems.some(
            (item: { densidade_status?: string | null }) => item.densidade_status === 'inapto',
          ),
        }
      })

      return jsonResponse({ ok: true, reports })
    }

    if (action === 'delete_raq') {
      const reportId = body?.report_id
      if (!reportId || typeof reportId !== 'string') {
        return jsonResponse({ ok: false, message: 'Informe o RAQ.' }, 400)
      }

      const { data: report, error: reportError } = await admin
        .from('fuel_analysis_reports')
        .select(
          `
          id,
          posto_id,
          razao_social,
          signature_storage_path,
          raq_items:fuel_analysis_raq_items ( invoice_storage_path ),
          analysis_items:fuel_analysis_items ( photo_storage_path )
        `,
        )
        .eq('id', reportId)
        .maybeSingle()

      if (reportError || !report) {
        return jsonResponse({ ok: false, message: 'RAQ não encontrado.' }, 404)
      }

      const paths = new Set<string>()
      if (report.signature_storage_path) paths.add(String(report.signature_storage_path))
      for (const item of Array.isArray(report.raq_items) ? report.raq_items : []) {
        if (item?.invoice_storage_path) paths.add(String(item.invoice_storage_path))
      }
      for (const item of Array.isArray(report.analysis_items) ? report.analysis_items : []) {
        if (item?.photo_storage_path) paths.add(String(item.photo_storage_path))
      }

      await deleteR2Paths('fuel-analyses', paths)

      const { error: deleteError } = await admin.from('fuel_analysis_reports').delete().eq('id', reportId)
      if (deleteError) {
        return jsonResponse(
          { ok: false, message: deleteError.message || 'Não foi possível excluir o RAQ.' },
          500,
        )
      }

      return jsonResponse({
        ok: true,
        message: `RAQ de ${report.razao_social} excluído.`,
        report_id: reportId,
      })
    }

    if (action === 'list_metrology') {
      const { data, error } = await admin
        .from('nozzle_metrology_verifications')
        .select(
          `
          id,
          posto_id,
          verified_at,
          employee_full_name,
          nozzle_count,
          overall_status,
          posto:postos ( id, nome, cnpj )
        `,
        )
        .order('verified_at', { ascending: false })

      if (error) {
        return jsonResponse({ ok: false, message: error.message }, 500)
      }

      const verifications = (data ?? []).map((row) => {
        const posto = Array.isArray(row.posto) ? row.posto[0] : row.posto
        return {
          id: row.id,
          posto_id: row.posto_id,
          posto_nome: String(posto?.nome ?? 'Posto'),
          posto_cnpj: String(posto?.cnpj ?? ''),
          verified_at: row.verified_at,
          employee_full_name: row.employee_full_name,
          nozzle_count: row.nozzle_count,
          overall_status: row.overall_status,
        }
      })

      return jsonResponse({ ok: true, verifications })
    }

    if (action === 'delete_metrology') {
      const verificationId = body?.verification_id
      if (!verificationId || typeof verificationId !== 'string') {
        return jsonResponse({ ok: false, message: 'Informe a verificação.' }, 400)
      }

      const { data: verification, error: verificationError } = await admin
        .from('nozzle_metrology_verifications')
        .select(
          'id, posto_id, signature_storage_path, photo_storage_path, pump_photo_storage_path, posto:postos ( nome )',
        )
        .eq('id', verificationId)
        .maybeSingle()

      if (verificationError || !verification) {
        return jsonResponse({ ok: false, message: 'Verificação não encontrada.' }, 404)
      }

      await deleteR2Paths('nozzle-metrology', [
        verification.signature_storage_path,
        verification.photo_storage_path,
        verification.pump_photo_storage_path,
      ])

      const { error: deleteError } = await admin
        .from('nozzle_metrology_verifications')
        .delete()
        .eq('id', verificationId)
      if (deleteError) {
        return jsonResponse(
          { ok: false, message: deleteError.message || 'Não foi possível excluir a metrologia.' },
          500,
        )
      }

      const posto = Array.isArray(verification.posto) ? verification.posto[0] : verification.posto
      return jsonResponse({
        ok: true,
        message: `Metrologia de ${String(posto?.nome ?? 'posto')} excluída.`,
        verification_id: verificationId,
      })
    }

    if (action === 'list_drainages') {
      const { data, error } = await admin
        .from('diesel_drainage_reports')
        .select(
          `
          id,
          posto_id,
          drained_at,
          operator_full_name,
          drained_volume_liters,
          water_present,
          impurities_present,
          tank_number,
          tank:diesel_tanks ( name ),
          posto:postos ( id, nome, cnpj )
        `,
        )
        .order('drained_at', { ascending: false })

      if (error) {
        return jsonResponse({ ok: false, message: error.message }, 500)
      }

      const reports = (data ?? []).map((row) => {
        const posto = Array.isArray(row.posto) ? row.posto[0] : row.posto
        const tank = Array.isArray(row.tank) ? row.tank[0] : row.tank
        const tankNumberRaw = Number((row as { tank_number?: number | null }).tank_number)
        const tankNumber =
          Number.isFinite(tankNumberRaw) && tankNumberRaw >= 1 && tankNumberRaw <= 12
            ? Math.trunc(tankNumberRaw)
            : null
        return {
          id: row.id,
          posto_id: row.posto_id,
          posto_nome: String(posto?.nome ?? 'Posto'),
          posto_cnpj: String(posto?.cnpj ?? ''),
          drained_at: row.drained_at,
          operator_full_name: row.operator_full_name,
          tank_name: String(tank?.name ?? 'Tanque removido'),
          tank_number: tankNumber,
          drained_volume_liters: row.drained_volume_liters,
          water_present: row.water_present,
          impurities_present: row.impurities_present,
        }
      })

      return jsonResponse({ ok: true, reports })
    }

    if (action === 'delete_drainage') {
      const reportId = body?.report_id
      if (!reportId || typeof reportId !== 'string') {
        return jsonResponse({ ok: false, message: 'Informe a drenagem.' }, 400)
      }

      const { data: report, error: reportError } = await admin
        .from('diesel_drainage_reports')
        .select(
          'id, posto_id, signature_storage_path, photo_storage_path, posto:postos ( nome )',
        )
        .eq('id', reportId)
        .maybeSingle()

      if (reportError || !report) {
        return jsonResponse({ ok: false, message: 'Drenagem não encontrada.' }, 404)
      }

      await deleteR2Paths('diesel-drainages', [report.signature_storage_path, report.photo_storage_path])

      const { error: deleteError } = await admin.from('diesel_drainage_reports').delete().eq('id', reportId)
      if (deleteError) {
        return jsonResponse(
          { ok: false, message: deleteError.message || 'Não foi possível excluir a drenagem.' },
          500,
        )
      }

      const posto = Array.isArray(report.posto) ? report.posto[0] : report.posto
      return jsonResponse({
        ok: true,
        message: `Drenagem de ${String(posto?.nome ?? 'posto')} excluída.`,
        report_id: reportId,
      })
    }

    return jsonResponse({ ok: false, message: 'Ação inválida.' }, 400)
  } catch (error) {
    console.error('admin-ops error', error)
    return jsonResponse({ ok: false, message: 'Erro interno do painel admin.' }, 500)
  }
})
