import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {
  isMetaWhatsAppConfigured,
  normalizeWaPhone,
  sendWhatsAppTemplateDetailed,
} from '../_shared/meta-whatsapp.ts'
import {
  avisoFechadoTemplate,
  avisoTecnicoTemplate,
  geralMetrologiaTemplate,
  metrologyGeralErrorLabels,
  type MetrologyOutOfSpecItem,
} from '../_shared/whatsapp-templates.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const TIME_ZONE = 'America/Sao_Paulo'
const CATEGORY_FECHADO = 'metrology_failed'
const CATEGORY_TECNICO = 'metrology_tecnico_warning'
const CATEGORY_GERAL = 'metrology_geral'
const SEND_DELAY_MS = 800
const MAX_SENDS = 24
const VOLUMETRY_LIMIT_ABS = 100
const VOLUMETRY_WARN_ABS = 80

/** Limite legal da Portaria 227/2022: ±100 (inclusive). */
function hitsVolumetryFechadoLimit(value: number) {
  return value <= -VOLUMETRY_LIMIT_ABS || value >= VOLUMETRY_LIMIT_ABS
}

function hitsVolumetryTechWarn(value: number) {
  return value >= VOLUMETRY_WARN_ABS || value <= -VOLUMETRY_WARN_ABS
}

/** aviso_fechado: volumetria mínima ou máxima em ±100 ou além. */
function itemNeedsFechadoAlert(item: MetrologyOutOfSpecItem) {
  if (item.item_status === 'manutencao') return false
  const vmin = Number(item.volumetry_min)
  const vmax = Number(item.volumetry_max)
  const minHit = Number.isFinite(vmin) && hitsVolumetryFechadoLimit(vmin)
  const maxHit = Number.isFinite(vmax) && hitsVolumetryFechadoLimit(vmax)
  return minHit || maxHit
}

/** aviso_tecnico: volumetria em ±80 ou mais extrema, ainda dentro de ±100. */
function itemNeedsTecnicoAlert(item: MetrologyOutOfSpecItem) {
  if (item.item_status === 'manutencao') return false
  const vmin = Number(item.volumetry_min)
  const vmax = Number(item.volumetry_max)
  if (Number.isFinite(vmin) && hitsVolumetryFechadoLimit(vmin)) return false
  if (Number.isFinite(vmax) && hitsVolumetryFechadoLimit(vmax)) return false
  const minHit = Number.isFinite(vmin) && hitsVolumetryTechWarn(vmin)
  const maxHit = Number.isFinite(vmax) && hitsVolumetryTechWarn(vmax)
  return minHit || maxHit
}

type PostoRow = {
  id: string
  nome: string
  cnpj: string | null
  endereco: string | null
  cep: string | null
  logradouro: string | null
  numero: string | null
  complemento: string | null
  bairro: string | null
  cidade: string | null
  uf: string | null
  telefone: string | null
  aviso_whatsapp_1: string | null
  aviso_whatsapp_2: string | null
  aviso_whatsapp_3: string | null
  aviso_whatsapp_4: string | null
  aviso_whatsapp_5: string | null
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function saoPauloTodayKey() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value
  if (!year || !month || !day) return new Date().toISOString().slice(0, 10)
  return `${year}-${month}-${day}`
}

function formatPostoAddress(posto: PostoRow) {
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

function collectAvisoPhones(posto: PostoRow) {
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

function milestoneFor(nozzleNumber: number) {
  return `bico:${nozzleNumber}`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, message: 'Método não permitido.' }, 405)
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return jsonResponse({ ok: false, message: 'Configuração do servidor incompleta.' }, 500)
    }

    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) {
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

    const body = await req.json().catch(() => ({}))
    const verificationId = typeof body?.verification_id === 'string' ? body.verification_id.trim() : ''
    if (!verificationId) {
      return jsonResponse({ ok: false, message: 'Informe a verificação.' }, 400)
    }

    const { data: postoRow } = await admin
      .from('postos')
      .select(
        'id, nome, cnpj, endereco, cep, logradouro, numero, complemento, bairro, cidade, uf, telefone, aviso_whatsapp_1, aviso_whatsapp_2, aviso_whatsapp_3, aviso_whatsapp_4, aviso_whatsapp_5',
      )
      .eq('user_id', user.id)
      .maybeSingle()

    if (!postoRow?.id) {
      return jsonResponse({ ok: false, message: 'Posto não encontrado.' }, 403)
    }

    const posto = postoRow as PostoRow

    const { data: verification, error: verificationError } = await admin
      .from('nozzle_metrology_verifications')
      .select('id, posto_id')
      .eq('id', verificationId)
      .eq('posto_id', posto.id)
      .maybeSingle()

    if (verificationError) throw verificationError
    if (!verification) {
      return jsonResponse({ ok: false, message: 'Verificação não encontrada.' }, 404)
    }

    const { data: itemRows, error: itemsError } = await admin
      .from('nozzle_metrology_items')
      .select(
        'nozzle_number, fuel_product_key, fuel_other_label, item_status, volumetry_min, volumetry_max, flow_min_liters, flow_max_liters, seals_ok, leakage, hose_ok, display_burned, nozzle_ok',
      )
      .eq('verification_id', verificationId)
      .eq('posto_id', posto.id)
      .order('nozzle_number', { ascending: true })

    if (itemsError) throw itemsError

    const allItems = (itemRows ?? []) as MetrologyOutOfSpecItem[]
    const fechado = allItems.filter(itemNeedsFechadoAlert)
    const tecnicoWarning = allItems.filter(itemNeedsTecnicoAlert)
    const geralItems = allItems.filter((item) => {
      if (item.item_status !== 'reprovado') return false
      return metrologyGeralErrorLabels(item).length > 0
    })

    if (!fechado.length && !tecnicoWarning.length && !geralItems.length) {
      return jsonResponse({
        ok: true,
        skipped: 'no_items',
        fechado_nozzles: 0,
        tecnico_nozzles: 0,
        geral_nozzles: 0,
      })
    }

    const phones = collectAvisoPhones(posto)
    if (!phones.length) {
      return jsonResponse({
        ok: true,
        skipped: 'no_phones',
        templates: ['aviso_fechado', 'aviso_tecnico', 'geral_metrologia'],
      })
    }

    const todayKey = saoPauloTodayKey()
    const endereco = formatPostoAddress(posto)
    const metaConfigured = isMetaWhatsAppConfigured()
    let apiCalls = 0
    let deliveredJobs = 0
    let queuedJobs = 0

    type SendJob = {
      category: string
      milestone: string
      tpl:
        | ReturnType<typeof avisoFechadoTemplate>
        | ReturnType<typeof avisoTecnicoTemplate>
        | ReturnType<typeof geralMetrologiaTemplate>
    }

    const jobs: SendJob[] = []

    for (const item of fechado) {
      const tpl = avisoFechadoTemplate({
        nome: posto.nome,
        cnpj: posto.cnpj,
        endereco,
        item: {
          nozzle_number: item.nozzle_number,
          volumetry_min: item.volumetry_min,
          volumetry_max: item.volumetry_max,
        },
      })
      jobs.push({
        category: CATEGORY_FECHADO,
        milestone: milestoneFor(item.nozzle_number),
        tpl,
      })
    }

    for (const item of tecnicoWarning) {
      const tpl = avisoTecnicoTemplate({
        nome: posto.nome,
        cnpj: posto.cnpj,
        endereco,
        item: {
          nozzle_number: item.nozzle_number,
          volumetry_min: item.volumetry_min,
          volumetry_max: item.volumetry_max,
        },
      })
      jobs.push({
        category: CATEGORY_TECNICO,
        milestone: milestoneFor(item.nozzle_number),
        tpl,
      })
    }

    for (const item of geralItems) {
      const errors = metrologyGeralErrorLabels(item)
      if (!errors.length) continue
      const tpl = geralMetrologiaTemplate({
        nome: posto.nome,
        cnpj: posto.cnpj,
        endereco,
        nozzleNumber: item.nozzle_number,
        erro: errors.join(' · '),
      })
      jobs.push({
        category: CATEGORY_GERAL,
        milestone: milestoneFor(item.nozzle_number),
        tpl,
      })
    }

    for (const job of jobs) {
      const { category, milestone, tpl } = job

      const { data: already } = await admin
        .from('whatsapp_reminder_sends')
        .select('id')
        .eq('posto_id', posto.id)
        .eq('category', category)
        .eq('reference_id', verificationId)
        .eq('milestone', milestone)
        .maybeSingle()

      if (already?.id) continue

      async function enqueueRetry(lastError: string) {
        queuedJobs += 1
        const { error: queueError } = await admin.from('whatsapp_reminder_queue').upsert(
          {
            posto_id: posto.id,
            category,
            reference_id: verificationId,
            milestone,
            message: tpl.summary,
            template_name: tpl.name,
            template_params: tpl.bodyParams,
            phones,
            due_on: todayKey,
            last_error: lastError,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'posto_id,category,reference_id,milestone' },
        )
        if (queueError) {
          console.error('send-metrology-alert enqueue failed', queueError)
        }
      }

      if (!metaConfigured || apiCalls >= MAX_SENDS) {
        await enqueueRetry(metaConfigured ? 'rate_limit_batch' : 'meta_not_configured')
        continue
      }

      let delivered = 0
      let lastSendError = 'whatsapp_send_failed'
      for (const [index, phone] of phones.entries()) {
        if (apiCalls >= MAX_SENDS) break
        if (apiCalls > 0 || index > 0) await sleep(SEND_DELAY_MS)
        const sent = await sendWhatsAppTemplateDetailed({
          to: phone,
          name: tpl.name,
          language: tpl.language,
          bodyParams: tpl.bodyParams,
        })
        apiCalls += 1
        if (sent.ok) delivered += 1
        else if (sent.error) lastSendError = sent.error
      }

      if (delivered > 0) {
        deliveredJobs += 1
        const { error: markError } = await admin.from('whatsapp_reminder_sends').insert({
          posto_id: posto.id,
          category,
          reference_id: verificationId,
          milestone,
          sent_on: todayKey,
        })
        if (markError && !String(markError.message ?? '').includes('duplicate')) {
          console.error('send-metrology-alert markSent failed', markError)
        }
        await admin
          .from('whatsapp_reminder_queue')
          .delete()
          .eq('posto_id', posto.id)
          .eq('category', category)
          .eq('reference_id', verificationId)
          .eq('milestone', milestone)
      } else {
        await enqueueRetry(lastSendError)
      }
    }

    return jsonResponse({
      ok: true,
      templates: ['aviso_fechado', 'aviso_tecnico', 'geral_metrologia'],
      fechado_nozzles: fechado.length,
      tecnico_nozzles: tecnicoWarning.length,
      geral_nozzles: geralItems.length,
      targets: phones.length,
      delivered_jobs: deliveredJobs,
      queued_jobs: queuedJobs,
    })
  } catch (error) {
    console.error('send-metrology-alert error', error)
    return jsonResponse({ ok: false, message: 'Erro ao enviar aviso de metrologia.' }, 500)
  }
})
