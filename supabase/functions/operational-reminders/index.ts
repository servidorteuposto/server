import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {
  isMetaWhatsAppConfigured,
  normalizeWaPhone,
  sendWhatsAppTemplateDetailed,
  type NamedBodyParam,
} from '../_shared/meta-whatsapp.ts'
import {
  assinaturaTemplate,
  assinaturaVencidaTemplate,
  caixaSeparadoraTemplate,
  centralResiduosTemplate,
  compressorTemplate,
  cursosFuncionariosTemplate,
  docTemplate,
  drenagemTemplate,
  laudosEngenhariaTemplate,
  metrologiaTemplate,
  raqTemplate,
  type TemplatePayload,
} from '../_shared/whatsapp-templates.ts'
import { isSaoPauloBusinessTime } from '../_shared/business-hours.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-operational-cron-secret, x-drainage-cron-secret',
}

const TIME_ZONE = 'America/Sao_Paulo'
const DOC_MILESTONES = [30, 15, 7, 1] as const
/** Avisos de vencido: na hora (0), +24h (1), +48h (2) — depois para até renovar. */
const DOC_EXPIRED_STEPS = [0, 1, 2] as const
const SUBSCRIPTION_MILESTONES = [7, 2] as const
const METROLOGY_INTERVAL_DAYS = 15
const SEPARATOR_BOX_INTERVAL_DAYS = 15
const WASTE_CENTER_INTERVAL_DAYS = 30
const COMPRESSOR_INTERVAL_DAYS = 7
const DRAINAGE_INTERVAL_DAYS = 7
const RAQ_INTERVAL_DAYS = 7
/** ~20 msgs/min — lote maior para não entupir a fila de vencidos. */
const SEND_DELAY_MS = 2_000
const MAX_SENDS_PER_RUN = Number(Deno.env.get('OPERATIONAL_MAX_SENDS') ?? '30')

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
  subscription_status: string | null
  subscription_ends_at: string | null
  billing_mode: string | null
}

type ReminderJob = {
  posto_id: string
  category: string
  reference_id: string
  milestone: string
  phones: string[]
  message: string
  template_name: string
  template_params: NamedBodyParam[]
  due_on: string
}

function parseNamedBodyParams(raw: unknown): NamedBodyParam[] {
  if (!Array.isArray(raw)) return []
  const out: NamedBodyParam[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!name) continue
    out.push({
      name,
      text: typeof row.text === 'string' ? row.text : String(row.text ?? ''),
    })
  }
  return out
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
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

function pad2(value: number) {
  return String(value).padStart(2, '0')
}

function toSaoPauloDateKey(value: string | Date = new Date()) {
  const date = typeof value === 'string' ? new Date(value) : value
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)

  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value
  if (!year || !month || !day) return null
  return `${year}-${month}-${day}`
}

function addDaysToDateKey(dateKey: string, days: number) {
  const [year, month, day] = dateKey.split('-').map(Number)
  const utc = new Date(Date.UTC(year, month - 1, day))
  utc.setUTCDate(utc.getUTCDate() + days)
  return `${utc.getUTCFullYear()}-${pad2(utc.getUTCMonth() + 1)}-${pad2(utc.getUTCDate())}`
}

function daysBetweenKeys(fromKey: string, toKey: string) {
  const [y1, m1, d1] = fromKey.split('-').map(Number)
  const [y2, m2, d2] = toKey.split('-').map(Number)
  const a = Date.UTC(y1, m1 - 1, d1)
  const b = Date.UTC(y2, m2 - 1, d2)
  return Math.round((b - a) / 86_400_000)
}

/** Marcos: `d7` (prazo), `expired:YYYY-MM-DD:0|1|2` (vencido +24h/+48h), `d0` legado. */
function parseDocumentMilestone(milestone: string | null | undefined): {
  kind: 'expired' | 'days'
  days?: number
  expiresKey?: string
  step?: number
} | null {
  const value = String(milestone ?? '').trim()
  if (!value) return null
  const expiredMatch = value.match(/^expired:(\d{4}-\d{2}-\d{2}):([012])$/)
  if (expiredMatch) {
    return {
      kind: 'expired',
      expiresKey: expiredMatch[1],
      step: Number(expiredMatch[2]),
    }
  }
  // Legado: um único aviso de vencido
  if (value === 'd0' || /^expired:\d{4}-\d{2}-\d{2}$/.test(value)) {
    return { kind: 'expired', step: 0 }
  }
  const match = value.match(/^d(\d+)$/i)
  if (!match) return null
  const days = Number(match[1])
  if (!Number.isFinite(days)) return null
  return { kind: 'days', days }
}

function expiredDocMilestone(expiresKey: string, step: number) {
  return `expired:${expiresKey}:${step}`
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function jobFromTemplate(
  base: Omit<ReminderJob, 'message' | 'template_name' | 'template_params'>,
  tpl: TemplatePayload,
): ReminderJob {
  return {
    ...base,
    message: tpl.summary,
    template_name: tpl.name,
    template_params: tpl.bodyParams,
  }
}

async function alreadySent(
  admin: ReturnType<typeof createClient>,
  postoId: string,
  category: string,
  referenceId: string,
  milestone: string,
) {
  const { data } = await admin
    .from('whatsapp_reminder_sends')
    .select('id')
    .eq('posto_id', postoId)
    .eq('category', category)
    .eq('reference_id', referenceId)
    .eq('milestone', milestone)
    .maybeSingle()
  return Boolean(data?.id)
}

async function markSent(
  admin: ReturnType<typeof createClient>,
  postoId: string,
  category: string,
  referenceId: string,
  milestone: string,
  sentOn: string,
) {
  const { error } = await admin.from('whatsapp_reminder_sends').insert({
    posto_id: postoId,
    category,
    reference_id: referenceId,
    milestone,
    sent_on: sentOn,
  })
  if (error && !String(error.message ?? '').includes('duplicate')) {
    console.error('markSent failed', error)
    return false
  }
  return true
}

async function enqueueReminder(
  admin: ReturnType<typeof createClient>,
  job: ReminderJob,
) {
  if (
    await alreadySent(admin, job.posto_id, job.category, job.reference_id, job.milestone)
  ) {
    return false
  }

  const now = new Date().toISOString()
  const { error } = await admin.from('whatsapp_reminder_queue').upsert(
    {
      posto_id: job.posto_id,
      category: job.category,
      reference_id: job.reference_id,
      milestone: job.milestone,
      message: job.message,
      template_name: job.template_name,
      template_params: job.template_params,
      phones: job.phones,
      due_on: job.due_on,
      updated_at: now,
    },
    { onConflict: 'posto_id,category,reference_id,milestone' },
  )

  if (error) {
    console.error('enqueueReminder failed', error)
    return false
  }
  return true
}

/** Só avisa depois do primeiro lançamento daquele tipo no posto. */
async function untriggeredSkipReason(
  admin: ReturnType<typeof createClient>,
  row: { category: string; reference_id: string; posto_id: string; milestone?: string | null },
  todayKey: string,
) {
  if (row.category === 'raq' && row.reference_id === 'periodic') {
    const { data: lastReport } = await admin
      .from('fuel_analysis_reports')
      .select('submitted_at')
      .eq('posto_id', row.posto_id)
      .order('submitted_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!lastReport?.submitted_at) return 'raq_never_submitted'
    const lastReportKey = toSaoPauloDateKey(lastReport.submitted_at)
    if (lastReportKey && daysBetweenKeys(lastReportKey, todayKey) < RAQ_INTERVAL_DAYS) {
      return 'raq_interval_reset'
    }
    return null
  }

  if (row.category === 'metrology') {
    const { data } = await admin
      .from('nozzle_metrology_verifications')
      .select('id')
      .eq('posto_id', row.posto_id)
      .limit(1)
      .maybeSingle()
    if (!data?.id) return 'metrology_never_submitted'
    return null
  }

  if (row.category === 'separator_box') {
    const { data: lastInspection } = await admin
      .from('separator_box_inspections')
      .select('inspected_at')
      .eq('posto_id', row.posto_id)
      .order('inspected_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!lastInspection?.inspected_at) return 'separator_box_never_submitted'
    const lastKey = toSaoPauloDateKey(lastInspection.inspected_at)
    if (lastKey && daysBetweenKeys(lastKey, todayKey) < SEPARATOR_BOX_INTERVAL_DAYS) {
      return 'separator_box_interval_reset'
    }
    return null
  }

  if (row.category === 'waste_center') {
    const { data: lastInspection } = await admin
      .from('waste_center_inspections')
      .select('inspected_at')
      .eq('posto_id', row.posto_id)
      .order('inspected_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!lastInspection?.inspected_at) return 'waste_center_never_submitted'
    const lastKey = toSaoPauloDateKey(lastInspection.inspected_at)
    if (lastKey && daysBetweenKeys(lastKey, todayKey) < WASTE_CENTER_INTERVAL_DAYS) {
      return 'waste_center_interval_reset'
    }
    return null
  }

  if (row.category === 'compressor') {
    let query = admin
      .from('compressor_inspections')
      .select('inspected_at, under_maintenance, serial_number')
      .eq('posto_id', row.posto_id)
      .order('inspected_at', { ascending: false })
      .limit(1)

    // Legado: reference_id = 'posto'. Novo: reference_id = número de série.
    if (row.reference_id && row.reference_id !== 'posto') {
      query = query.eq('serial_number', row.reference_id)
    }

    const { data: lastInspection } = await query.maybeSingle()
    if (!lastInspection?.inspected_at) return 'compressor_never_submitted'
    if (lastInspection.under_maintenance) return 'compressor_under_maintenance'
    const lastKey = toSaoPauloDateKey(lastInspection.inspected_at)
    if (lastKey && daysBetweenKeys(lastKey, todayKey) < COMPRESSOR_INTERVAL_DAYS) {
      return 'compressor_interval_reset'
    }
    return null
  }

  if (row.category === 'drainage') {
    const { data: lastDrain } = await admin
      .from('diesel_drainage_reports')
      .select('id, drained_at')
      .eq('tank_id', row.reference_id)
      .order('drained_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!lastDrain?.id || !lastDrain.drained_at) return 'drainage_never_submitted'
    const lastKey = toSaoPauloDateKey(lastDrain.drained_at)
    if (!lastKey) return 'drainage_never_submitted'
    const dueKey = addDaysToDateKey(lastKey, DRAINAGE_INTERVAL_DAYS)
    const milestone = String(row.milestone ?? '')
    const preMatch = milestone.match(/^d1:(.+)$/)
    const dueMatch = milestone.match(/^due:(.+)$/)
    if (preMatch) {
      const expectedDue = preMatch[1]
      if (expectedDue !== dueKey) return 'drainage_milestone_mismatch'
      if (daysBetweenKeys(todayKey, dueKey) !== 1) return 'drainage_milestone_mismatch'
      return null
    }
    if (dueMatch) {
      const expectedDue = dueMatch[1]
      if (expectedDue !== dueKey) return 'drainage_milestone_mismatch'
      if (dueKey > todayKey) return 'drainage_not_due_yet'
      return null
    }
    return 'drainage_milestone_mismatch'
  }

  if (row.category === 'regulatory_doc' || row.category === 'work_safety_doc') {
    const table =
      row.category === 'regulatory_doc' ? 'regulatory_documents' : 'work_safety_documents'
    const { data } = await admin
      .from(table)
      .select('id, expires_at')
      .eq('id', row.reference_id)
      .maybeSingle()
    if (!data?.id) return 'document_missing'
    if (!data.expires_at) return 'document_no_expiry'
    const expiresKey = String(data.expires_at).slice(0, 10)
    const daysLeft = daysBetweenKeys(todayKey, expiresKey)
    const parsed = parseDocumentMilestone(row.milestone)
    if (!parsed) return 'document_milestone_mismatch'
    // Vencido: só se ainda estiver vencido com a mesma data; passo 1/2 só após 24h/48h.
    if (parsed.kind === 'expired') {
      if (daysLeft > 0) return 'document_milestone_mismatch'
      if (parsed.expiresKey && parsed.expiresKey !== expiresKey) {
        return 'document_milestone_mismatch'
      }
      const step = parsed.step ?? 0
      if (daysLeft > -step) return 'document_expired_too_early'
      return null
    }
    // Avisos de prazo (30/15/7/1): só no dia exato; se renovou ou passou, descarta.
    if (daysLeft !== parsed.days) return 'document_milestone_mismatch'
    return null
  }

  if (row.category === 'work_safety_training') {
    const { data } = await admin
      .from('work_safety_employee_trainings')
      .select('id, expires_at')
      .eq('id', row.reference_id)
      .maybeSingle()
    if (!data?.id) return 'training_missing'
    if (!data.expires_at) return 'training_no_expiry'
    const expiresKey = String(data.expires_at).slice(0, 10)
    const daysLeft = daysBetweenKeys(todayKey, expiresKey)
    const parsed = parseDocumentMilestone(row.milestone)
    if (!parsed) return 'training_milestone_mismatch'
    if (parsed.kind === 'expired') {
      if (daysLeft > 0) return 'training_milestone_mismatch'
      if (parsed.expiresKey && parsed.expiresKey !== expiresKey) {
        return 'training_milestone_mismatch'
      }
      const step = parsed.step ?? 0
      if (daysLeft > -step) return 'training_expired_too_early'
      return null
    }
    if (daysLeft !== parsed.days) return 'training_milestone_mismatch'
    return null
  }

  return null
}

async function hasPendingRaq(
  admin: ReturnType<typeof createClient>,
  postoId: string,
) {
  const { data } = await admin
    .from('whatsapp_reminder_queue')
    .select('id')
    .eq('posto_id', postoId)
    .eq('category', 'raq')
    .limit(1)
    .maybeSingle()
  return Boolean(data?.id)
}

const INCIDENT_QUEUE_CATEGORIES = [
  'metrology_failed',
  'metrology_tecnico_warning',
  'metrology_geral',
  'raq_out_of_spec',
] as const

type FlushOptions = {
  onlyCategories?: readonly string[]
  /** Incidentes, docs vencidos e drenagem vencida — prioridade fora do comercial / pré-flush. */
  urgentOnly?: boolean
}

function isUrgentQueueRow(row: {
  category?: string | null
  milestone?: string | null
  template_name?: string | null
}) {
  const category = String(row.category ?? '')
  const milestone = String(row.milestone ?? '')
  const template = String(row.template_name ?? '')

  if ((INCIDENT_QUEUE_CATEGORIES as readonly string[]).includes(category)) return true

  if (template === 'aviso_doc_vencido') return true
  if (milestone.startsWith('expired:')) return true
  if (milestone === 'd0') return true
  if (
    (category === 'regulatory_doc' ||
      category === 'work_safety_doc' ||
      category === 'work_safety_training') &&
    parseDocumentMilestone(milestone)?.kind === 'expired'
  ) {
    return true
  }

  // Drenagem no dia do vencimento ou atrasada (não o aviso d-1).
  if (category === 'drainage' && (template === 'aviso_drenagem_diesel' || milestone.startsWith('due:'))) {
    return true
  }

  return false
}

/** Envia pendências da fila via Meta templates; só marca enviado após sucesso. */
async function flushReminderQueue(
  admin: ReturnType<typeof createClient>,
  todayKey: string,
  options?: FlushOptions | readonly string[],
) {
  const opts: FlushOptions = Array.isArray(options)
    ? { onlyCategories: options }
    : (options ?? {})
  const details: Array<Record<string, unknown>> = []
  let apiCalls = 0
  let jobsSent = 0
  let deferred = 0
  const metaConfigured = isMetaWhatsAppConfigured()

  if (!metaConfigured) {
    const { count } = await admin
      .from('whatsapp_reminder_queue')
      .select('id', { count: 'exact', head: true })

    return {
      details: [
        {
          skipped: 'meta_not_configured',
          pending: count ?? 0,
        },
      ],
      apiCalls: 0,
      jobsSent: 0,
      deferred: count ?? 0,
      meta_configured: false,
      pending_left: count ?? 0,
    }
  }

  let pendingQuery = admin
    .from('whatsapp_reminder_queue')
    .select(
      'id, posto_id, category, reference_id, milestone, message, template_name, template_params, phones, due_on, attempts',
    )
    // Mais recentes primeiro — evita que backlog antigo bloqueie avisos do dia.
    .order('due_on', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(Math.max(MAX_SENDS_PER_RUN * 3, 60))

  if (opts.onlyCategories?.length) {
    pendingQuery = pendingQuery.in('category', [...opts.onlyCategories])
  }

  const { data: pending, error: pendingError } = await pendingQuery

  if (pendingError) throw pendingError

  const rows = (pending ?? []).filter((row) => {
    if (!opts.urgentOnly) return true
    return isUrgentQueueRow(row)
  })

  for (const row of rows) {
    if (apiCalls >= MAX_SENDS_PER_RUN) {
      deferred += 1
      details.push({
        id: row.id,
        category: row.category,
        milestone: row.milestone,
        skipped: 'rate_limit_batch',
        deferred: true,
      })
      continue
    }

    if (
      await alreadySent(
        admin,
        row.posto_id,
        row.category,
        row.reference_id,
        row.milestone,
      )
    ) {
      await admin.from('whatsapp_reminder_queue').delete().eq('id', row.id)
      details.push({ id: row.id, category: row.category, skipped: 'already_sent' })
      continue
    }

    const untriggered = await untriggeredSkipReason(admin, row, todayKey)
    if (untriggered) {
      await admin.from('whatsapp_reminder_queue').delete().eq('id', row.id)
      details.push({
        id: row.id,
        category: row.category,
        skipped: untriggered,
      })
      continue
    }

    const templateName =
      typeof row.template_name === 'string' ? row.template_name.trim() : ''
    if (!templateName) {
      await admin
        .from('whatsapp_reminder_queue')
        .update({
          attempts: Number(row.attempts ?? 0) + 1,
          last_error: 'missing_template_name',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id)
      details.push({
        id: row.id,
        category: row.category,
        sent: false,
        error: 'missing_template_name',
      })
      continue
    }

    const phones = Array.isArray(row.phones) ? row.phones.filter(Boolean) : []
    if (!phones.length) {
      await admin
        .from('whatsapp_reminder_queue')
        .update({
          attempts: Number(row.attempts ?? 0) + 1,
          last_error: 'no_phones',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id)
      details.push({ id: row.id, category: row.category, sent: false, error: 'no_phones' })
      continue
    }

    const bodyParams = parseNamedBodyParams(row.template_params)
    if (!bodyParams.length) {
      await admin
        .from('whatsapp_reminder_queue')
        .update({
          attempts: Number(row.attempts ?? 0) + 1,
          last_error: 'missing_named_template_params',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id)
      details.push({
        id: row.id,
        category: row.category,
        sent: false,
        error: 'missing_named_template_params',
      })
      continue
    }

    let ok = false
    let lastError: string | null = null
    for (const phone of phones) {
      if (apiCalls >= MAX_SENDS_PER_RUN) break
      if (apiCalls > 0) await sleep(SEND_DELAY_MS)
      const delivered = await sendWhatsAppTemplateDetailed({
        to: String(phone),
        name: templateName,
        bodyParams,
      })
      apiCalls += 1
      if (delivered.ok) ok = true
      else lastError = delivered.error || 'whatsapp_send_failed'
    }

    if (ok) {
      await markSent(
        admin,
        row.posto_id,
        row.category,
        row.reference_id,
        row.milestone,
        todayKey,
      )
      await admin.from('whatsapp_reminder_queue').delete().eq('id', row.id)
      jobsSent += 1
      details.push({
        id: row.id,
        category: row.category,
        reference_id: row.reference_id,
        milestone: row.milestone,
        template_name: templateName,
        due_on: row.due_on,
        sent: true,
        catch_up: row.due_on !== todayKey,
      })
    } else {
      await admin
        .from('whatsapp_reminder_queue')
        .update({
          attempts: Number(row.attempts ?? 0) + 1,
          last_error: lastError ?? 'send_failed',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id)
      deferred += 1
      details.push({
        id: row.id,
        category: row.category,
        sent: false,
        deferred: true,
        error: lastError,
      })
    }
  }

  const { count: pendingLeft } = await admin
    .from('whatsapp_reminder_queue')
    .select('id', { count: 'exact', head: true })

  return {
    details,
    apiCalls,
    jobsSent,
    deferred,
    meta_configured: true,
    pending_left: pendingLeft ?? 0,
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const cronSecret =
      Deno.env.get('OPERATIONAL_CRON_SECRET') ?? Deno.env.get('DRAINAGE_CRON_SECRET')
    const provided =
      req.headers.get('x-operational-cron-secret') ??
      req.headers.get('x-drainage-cron-secret')
    const authHeader = req.headers.get('Authorization') ?? ''
    const bearer = authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    const authorizedByCron = Boolean(cronSecret && provided === cronSecret)
    const authorizedByServiceRole = Boolean(
      serviceRoleKey && bearer && bearer === serviceRoleKey,
    )
    if (!authorizedByCron && !authorizedByServiceRole) {
      return jsonResponse({ ok: false, message: 'Unauthorized' }, 401)
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ ok: false, message: 'Missing Supabase credentials' }, 500)
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })

    const todayKey = toSaoPauloDateKey(new Date())
    if (!todayKey) {
      return jsonResponse({ ok: false, message: 'Invalid today date' }, 500)
    }

    // Sempre enfileira. Fora do comercial ainda envia vencidos/incidentes —
    // o cron do GitHub atrasa com frequência e caía só depois das 18h SP.
    const inBusinessTime = isSaoPauloBusinessTime()
    let body: Record<string, unknown> = {}
    try {
      body = (await req.json()) as Record<string, unknown>
    } catch {
      body = {}
    }
    const flushOnly = body?.flush_only === true

    // 1) Descarrega vencidos/incidentes já na fila ANTES de enfileirar o resto
    //    (evita timeout da Edge Function sem enviar o aviso_doc_vencido).
    const preFlush = await flushReminderQueue(admin, todayKey, { urgentOnly: true })
    if (flushOnly) {
      return jsonResponse({
        ok: true,
        today: todayKey,
        business_time: inBusinessTime,
        flush_only: true,
        sent: preFlush.jobsSent,
        api_calls: preFlush.apiCalls,
        deferred: preFlush.deferred,
        pending_left: preFlush.pending_left,
        meta_configured: preFlush.meta_configured,
        details: preFlush.details,
      })
    }

    const { data: postos, error: postosError } = await admin
      .from('postos')
      .select(
        'id, nome, cnpj, endereco, cep, logradouro, numero, complemento, bairro, cidade, uf, telefone, aviso_whatsapp_1, aviso_whatsapp_2, aviso_whatsapp_3, aviso_whatsapp_4, aviso_whatsapp_5, subscription_status, subscription_ends_at, billing_mode',
      )
      .eq('subscription_status', 'active')

    if (postosError) throw postosError

    const activePostos = (postos ?? []).filter((p) => collectAvisoPhones(p as PostoRow).length > 0)
    const postoIds = activePostos.map((p) => p.id)
    let enqueued = 0

    if (!postoIds.length) {
      const flushEmpty = inBusinessTime
        ? await flushReminderQueue(admin, todayKey)
        : preFlush
      return jsonResponse({
        ok: true,
        today: todayKey,
        business_time: inBusinessTime,
        sent: flushEmpty.jobsSent,
        pre_sent: preFlush.jobsSent,
        checked_postos: 0,
        enqueued: 0,
        deferred: flushEmpty.deferred,
        pending_left: flushEmpty.pending_left,
        meta_configured: flushEmpty.meta_configured,
        details: [...preFlush.details, ...flushEmpty.details],
      })
    }

    const postoById = new Map(activePostos.map((p) => [p.id, p as PostoRow]))

    // --- Renovação de plano (7 e 2 dias antes) ---
    for (const raw of activePostos) {
      const posto = raw as PostoRow
      if (!posto.subscription_ends_at) continue
      const endsKey = toSaoPauloDateKey(posto.subscription_ends_at)
      if (!endsKey) continue

      const daysLeft = daysBetweenKeys(todayKey, endsKey)
      if (!(SUBSCRIPTION_MILESTONES as readonly number[]).includes(daysLeft)) continue

      const milestone = `d${daysLeft}`
      const phones = collectAvisoPhones(posto)
      const tpl = assinaturaTemplate({
        nome: posto.nome,
        cnpj: posto.cnpj,
        endereco: formatPostoAddress(posto),
        daysLeft,
        endsKey,
      })
      const ok = await enqueueReminder(
        admin,
        jobFromTemplate(
          {
            posto_id: posto.id,
            category: 'subscription',
            reference_id: endsKey,
            milestone,
            phones,
            due_on: todayKey,
          },
          tpl,
        ),
      )
      if (ok) enqueued += 1
    }

    // --- Documentos regulatórios + laudos ---
    const [{ data: regulatory }, { data: workSafety }] = await Promise.all([
      admin
        .from('regulatory_documents')
        .select('id, posto_id, title, expires_at')
        .in('posto_id', postoIds)
        .not('expires_at', 'is', null)
        .not('storage_path', 'is', null),
      admin
        .from('work_safety_documents')
        .select('id, posto_id, title, expires_at')
        .in('posto_id', postoIds)
        .not('expires_at', 'is', null)
        .not('storage_path', 'is', null),
    ])

    const docJobs = [
      ...(regulatory ?? []).map((d) => ({
        category: 'regulatory_doc' as const,
        id: d.id,
        posto_id: d.posto_id,
        title: d.title,
        expires_at: String(d.expires_at).slice(0, 10).match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? '',
      })),
      ...(workSafety ?? []).map((d) => ({
        category: 'work_safety_doc' as const,
        id: d.id,
        posto_id: d.posto_id,
        title: d.title,
        expires_at: String(d.expires_at).slice(0, 10).match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? '',
      })),
    ].filter((doc) => /^\d{4}-\d{2}-\d{2}$/.test(doc.expires_at))

    for (const doc of docJobs) {
      const rawDaysLeft = daysBetweenKeys(todayKey, doc.expires_at)
      const posto = postoById.get(doc.posto_id)
      if (!posto) continue
      const phones = collectAvisoPhones(posto)

      if (rawDaysLeft <= 0) {
        // No dia: passo 0; +1 dia: passo 1; +2: passo 2. Sem flood de catch-up.
        // Vencidos antigos (>2 dias) sem nenhum aviso da data: só 1 catch-up (passo 0).
        const overdueDays = -rawDaysLeft
        const stepsToEnqueue: number[] =
          overdueDays > 2
            ? [0]
            : DOC_EXPIRED_STEPS.includes(overdueDays as 0 | 1 | 2)
              ? [overdueDays]
              : []
        for (const step of stepsToEnqueue) {
          const milestone = expiredDocMilestone(doc.expires_at, step)
          const tpl =
            doc.category === 'work_safety_doc'
              ? laudosEngenhariaTemplate({
                  nome: posto.nome,
                  cnpj: posto.cnpj,
                  endereco: formatPostoAddress(posto),
                  docTitle: doc.title,
                  expiresKey: doc.expires_at,
                })
              : docTemplate({
                  nome: posto.nome,
                  cnpj: posto.cnpj,
                  endereco: formatPostoAddress(posto),
                  docTitle: doc.title,
                  daysLeft: 0,
                  expiresKey: doc.expires_at,
                })
          const ok = await enqueueReminder(
            admin,
            jobFromTemplate(
              {
                posto_id: doc.posto_id,
                category: doc.category,
                reference_id: doc.id,
                milestone,
                phones,
                due_on: todayKey,
              },
              tpl,
            ),
          )
          if (ok) enqueued += 1
        }
        continue
      }

      if (!(DOC_MILESTONES as readonly number[]).includes(rawDaysLeft)) continue

      const milestone = `d${rawDaysLeft}`
      const tpl =
        doc.category === 'work_safety_doc'
          ? laudosEngenhariaTemplate({
              nome: posto.nome,
              cnpj: posto.cnpj,
              endereco: formatPostoAddress(posto),
              docTitle: doc.title,
              expiresKey: doc.expires_at,
            })
          : docTemplate({
              nome: posto.nome,
              cnpj: posto.cnpj,
              endereco: formatPostoAddress(posto),
              docTitle: doc.title,
              daysLeft: rawDaysLeft,
              expiresKey: doc.expires_at,
            })
      const ok = await enqueueReminder(
        admin,
        jobFromTemplate(
          {
            posto_id: doc.posto_id,
            category: doc.category,
            reference_id: doc.id,
            milestone,
            phones,
            due_on: todayKey,
          },
          tpl,
        ),
      )
      if (ok) enqueued += 1
    }

    // --- Cursos de funcionários (NR-20 / NR-35) ---
    const { data: trainingRows } = await admin
      .from('work_safety_employee_trainings')
      .select('id, posto_id, employee_id, training_type, expires_at')
      .in('posto_id', postoIds)
      .not('expires_at', 'is', null)
      .not('storage_path', 'is', null)

    const trainingEmployeeIds = [
      ...new Set((trainingRows ?? []).map((row) => row.employee_id as string)),
    ]
    const employeeNameById = new Map<string, string>()
    if (trainingEmployeeIds.length) {
      const { data: employees } = await admin
        .from('work_safety_employees')
        .select('id, full_name')
        .in('id', trainingEmployeeIds)
      for (const employee of employees ?? []) {
        employeeNameById.set(employee.id, String(employee.full_name ?? '').trim())
      }
    }

    const TRAINING_LABELS: Record<string, string> = {
      nr20: 'NR-20',
      nr35: 'NR-35',
    }

    for (const row of trainingRows ?? []) {
      const expiresKey =
        String(row.expires_at).slice(0, 10).match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? ''
      if (!expiresKey) continue
      const rawDaysLeft = daysBetweenKeys(todayKey, expiresKey)
      const posto = postoById.get(row.posto_id)
      if (!posto) continue

      const funcionario = employeeNameById.get(row.employee_id) || 'Funcionário'
      const curso = TRAINING_LABELS[String(row.training_type)] ?? String(row.training_type)
      const phones = collectAvisoPhones(posto)
      const tpl = cursosFuncionariosTemplate({
        nome: posto.nome,
        cnpj: posto.cnpj,
        endereco: formatPostoAddress(posto),
        curso,
        funcionario,
        expiresKey,
      })

      if (rawDaysLeft <= 0) {
        const overdueDays = -rawDaysLeft
        const stepsToEnqueue: number[] =
          overdueDays > 2
            ? [0]
            : DOC_EXPIRED_STEPS.includes(overdueDays as 0 | 1 | 2)
              ? [overdueDays]
              : []
        for (const step of stepsToEnqueue) {
          const ok = await enqueueReminder(
            admin,
            jobFromTemplate(
              {
                posto_id: row.posto_id,
                category: 'work_safety_training',
                reference_id: row.id,
                milestone: expiredDocMilestone(expiresKey, step),
                phones,
                due_on: todayKey,
              },
              tpl,
            ),
          )
          if (ok) enqueued += 1
        }
        continue
      }

      if (!(DOC_MILESTONES as readonly number[]).includes(rawDaysLeft)) continue

      const ok = await enqueueReminder(
        admin,
        jobFromTemplate(
          {
            posto_id: row.posto_id,
            category: 'work_safety_training',
            reference_id: row.id,
            milestone: `d${rawDaysLeft}`,
            phones,
            due_on: todayKey,
          },
          tpl,
        ),
      )
      if (ok) enqueued += 1
    }

    // --- Metrologia ---
    const { data: metroRows } = await admin
      .from('nozzle_metrology_verifications')
      .select('posto_id, verified_at')
      .in('posto_id', postoIds)
      .order('verified_at', { ascending: false })

    const lastMetro = new Map<string, string>()
    for (const row of metroRows ?? []) {
      if (!lastMetro.has(row.posto_id)) lastMetro.set(row.posto_id, row.verified_at)
    }

    for (const posto of activePostos) {
      const lastAt = lastMetro.get(posto.id)
      if (!lastAt) continue
      const lastKey = toSaoPauloDateKey(lastAt)
      if (!lastKey) continue
      const dueKey = addDaysToDateKey(lastKey, METROLOGY_INTERVAL_DAYS)
      if (dueKey > todayKey) continue

      const milestone = `due:${dueKey}`
      const phones = collectAvisoPhones(posto as PostoRow)
      const tpl = metrologiaTemplate({
        nome: (posto as PostoRow).nome,
        cnpj: (posto as PostoRow).cnpj,
        endereco: formatPostoAddress(posto as PostoRow),
        dueKey,
      })
      const ok = await enqueueReminder(
        admin,
        jobFromTemplate(
          {
            posto_id: posto.id,
            category: 'metrology',
            reference_id: 'posto',
            milestone,
            phones,
            due_on: dueKey,
          },
          tpl,
        ),
      )
      if (ok) enqueued += 1
    }

    // --- Caixa separadora (aviso_caixa_separadora): 15 dias após a última inspeção ---
    const { data: separatorRows } = await admin
      .from('separator_box_inspections')
      .select('posto_id, inspected_at')
      .in('posto_id', postoIds)
      .order('inspected_at', { ascending: false })

    const lastSeparator = new Map<string, string>()
    for (const row of separatorRows ?? []) {
      if (!lastSeparator.has(row.posto_id)) lastSeparator.set(row.posto_id, row.inspected_at)
    }

    const resetSeparatorPostoIds: string[] = []
    for (const posto of activePostos) {
      const lastAt = lastSeparator.get(posto.id)
      if (!lastAt) {
        resetSeparatorPostoIds.push(posto.id)
        continue
      }
      const lastKey = toSaoPauloDateKey(lastAt)
      if (!lastKey) continue
      const dueKey = addDaysToDateKey(lastKey, SEPARATOR_BOX_INTERVAL_DAYS)
      if (dueKey > todayKey) {
        resetSeparatorPostoIds.push(posto.id)
        continue
      }

      const milestone = `due:${dueKey}`
      const phones = collectAvisoPhones(posto as PostoRow)
      const tpl = caixaSeparadoraTemplate({
        nome: (posto as PostoRow).nome,
        cnpj: (posto as PostoRow).cnpj,
        endereco: formatPostoAddress(posto as PostoRow),
        dueKey,
      })
      const ok = await enqueueReminder(
        admin,
        jobFromTemplate(
          {
            posto_id: posto.id,
            category: 'separator_box',
            reference_id: 'posto',
            milestone,
            phones,
            due_on: dueKey,
          },
          tpl,
        ),
      )
      if (ok) enqueued += 1
    }

    if (resetSeparatorPostoIds.length) {
      await admin
        .from('whatsapp_reminder_queue')
        .delete()
        .eq('category', 'separator_box')
        .eq('reference_id', 'posto')
        .in('posto_id', resetSeparatorPostoIds)
    }

    // --- Central de Resíduos (central_residuos): 30 dias após a última verificação ---
    const { data: wasteCenterRows } = await admin
      .from('waste_center_inspections')
      .select('posto_id, inspected_at')
      .in('posto_id', postoIds)
      .order('inspected_at', { ascending: false })

    const lastWasteCenter = new Map<string, string>()
    for (const row of wasteCenterRows ?? []) {
      if (!lastWasteCenter.has(row.posto_id)) lastWasteCenter.set(row.posto_id, row.inspected_at)
    }

    const resetWasteCenterPostoIds: string[] = []
    for (const posto of activePostos) {
      const lastAt = lastWasteCenter.get(posto.id)
      if (!lastAt) {
        resetWasteCenterPostoIds.push(posto.id)
        continue
      }
      const lastKey = toSaoPauloDateKey(lastAt)
      if (!lastKey) continue
      const dueKey = addDaysToDateKey(lastKey, WASTE_CENTER_INTERVAL_DAYS)
      if (dueKey > todayKey) {
        resetWasteCenterPostoIds.push(posto.id)
        continue
      }

      const milestone = `due:${dueKey}`
      const phones = collectAvisoPhones(posto as PostoRow)
      const tpl = centralResiduosTemplate({
        nome: (posto as PostoRow).nome,
        cnpj: (posto as PostoRow).cnpj,
        endereco: formatPostoAddress(posto as PostoRow),
        dueKey,
      })
      const ok = await enqueueReminder(
        admin,
        jobFromTemplate(
          {
            posto_id: posto.id,
            category: 'waste_center',
            reference_id: 'posto',
            milestone,
            phones,
            due_on: dueKey,
          },
          tpl,
        ),
      )
      if (ok) enqueued += 1
    }

    if (resetWasteCenterPostoIds.length) {
      await admin
        .from('whatsapp_reminder_queue')
        .delete()
        .eq('category', 'waste_center')
        .eq('reference_id', 'posto')
        .in('posto_id', resetWasteCenterPostoIds)
    }

    // --- Compressor (aviso_compressor): 7 dias após a última inspeção por nº de série ---
    const { data: compressorRows } = await admin
      .from('compressor_inspections')
      .select('posto_id, inspected_at, serial_number, under_maintenance')
      .in('posto_id', postoIds)
      .order('inspected_at', { ascending: false })

    type CompressorLast = {
      posto_id: string
      serial_number: string
      inspected_at: string
      under_maintenance: boolean
    }
    const lastCompressorBySerial = new Map<string, CompressorLast>()
    for (const row of compressorRows ?? []) {
      const serial = String(row.serial_number ?? '').trim()
      if (!serial) continue
      const mapKey = `${row.posto_id}::${serial}`
      if (lastCompressorBySerial.has(mapKey)) continue
      lastCompressorBySerial.set(mapKey, {
        posto_id: row.posto_id,
        serial_number: serial,
        inspected_at: row.inspected_at,
        under_maintenance: Boolean(row.under_maintenance),
      })
    }

    const resetCompressorSerials: Array<{ posto_id: string; serial_number: string }> = []

    // Limpa fila legada (reference_id = posto) — o aviso passou a ser por série.
    if (postoIds.length) {
      await admin
        .from('whatsapp_reminder_queue')
        .delete()
        .eq('category', 'compressor')
        .eq('reference_id', 'posto')
        .in('posto_id', postoIds)
    }

    for (const last of lastCompressorBySerial.values()) {
      const posto = postoById.get(last.posto_id)
      if (!posto) continue

      if (last.under_maintenance) {
        resetCompressorSerials.push({
          posto_id: last.posto_id,
          serial_number: last.serial_number,
        })
        continue
      }

      const lastKey = toSaoPauloDateKey(last.inspected_at)
      if (!lastKey) continue
      const dueKey = addDaysToDateKey(lastKey, COMPRESSOR_INTERVAL_DAYS)
      if (dueKey > todayKey) {
        resetCompressorSerials.push({
          posto_id: last.posto_id,
          serial_number: last.serial_number,
        })
        continue
      }

      const milestone = `due:${dueKey}`
      const phones = collectAvisoPhones(posto)
      const tpl = compressorTemplate({
        nome: posto.nome,
        cnpj: posto.cnpj,
        endereco: formatPostoAddress(posto),
        dueKey,
      })
      const ok = await enqueueReminder(
        admin,
        jobFromTemplate(
          {
            posto_id: last.posto_id,
            category: 'compressor',
            reference_id: last.serial_number,
            milestone,
            phones,
            due_on: dueKey,
          },
          tpl,
        ),
      )
      if (ok) enqueued += 1
    }

    for (const ref of resetCompressorSerials) {
      await admin
        .from('whatsapp_reminder_queue')
        .delete()
        .eq('category', 'compressor')
        .eq('posto_id', ref.posto_id)
        .eq('reference_id', ref.serial_number)
    }

    // --- Drenagem: aviso 1 dia antes (d1) e no dia/atrasado (due) ---
    // Consulta por posto_id (não por lista enorme de tank_id — isso quebrava o .in() e
    // a drenagem nunca entrava na fila).
    const { data: tanks, error: tanksError } = await admin
      .from('diesel_tanks')
      .select('id, name, posto_id, is_active')
      .eq('is_active', true)
      .in('posto_id', postoIds)

    if (tanksError) throw tanksError

    const tankRows = tanks ?? []
    if (tankRows.length) {
      const { data: drainReports, error: drainReportsError } = await admin
        .from('diesel_drainage_reports')
        .select('tank_id, drained_at, posto_id')
        .in('posto_id', postoIds)
        .order('drained_at', { ascending: false })
        .limit(5_000)

      if (drainReportsError) throw drainReportsError

      const lastDrain = new Map<string, string>()
      for (const report of drainReports ?? []) {
        if (!lastDrain.has(report.tank_id)) lastDrain.set(report.tank_id, report.drained_at)
      }

      for (const tank of tankRows) {
        const lastAt = lastDrain.get(tank.id)
        if (!lastAt) continue
        const lastKey = toSaoPauloDateKey(lastAt)
        if (!lastKey) continue
        const dueKey = addDaysToDateKey(lastKey, DRAINAGE_INTERVAL_DAYS)
        const daysUntilDue = daysBetweenKeys(todayKey, dueKey)
        // 1 dia antes, no dia, ou atrasado (catch-up único por dueKey).
        if (daysUntilDue > 1) continue

        const posto = postoById.get(tank.posto_id)
        if (!posto) continue
        const phones = collectAvisoPhones(posto)
        const tpl = drenagemTemplate({
          nome: posto.nome,
          cnpj: posto.cnpj,
          endereco: formatPostoAddress(posto),
          tankName: tank.name,
          dueKey,
        })

        const milestones =
          daysUntilDue === 1
            ? ([`d1:${dueKey}`] as const)
            : ([`due:${dueKey}`] as const)

        for (const milestone of milestones) {
          const ok = await enqueueReminder(
            admin,
            jobFromTemplate(
              {
                posto_id: tank.posto_id,
                category: 'drainage',
                reference_id: tank.id,
                milestone,
                phones,
                // due_on = hoje para priorizar no flush (milestone guarda a data real do ciclo).
                due_on: todayKey,
              },
              tpl,
            ),
          )
          if (ok) enqueued += 1
        }
      }
    }

    // --- RAQ (aviso_raq1): 7 dias a partir do último lançamento; se não houver, do último aviso ---
    const resetRaqPostoIds: string[] = []
    for (const posto of activePostos) {
      const [{ data: lastReport }, { data: lastSend }] = await Promise.all([
        admin
          .from('fuel_analysis_reports')
          .select('submitted_at')
          .eq('posto_id', posto.id)
          .order('submitted_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        admin
          .from('whatsapp_reminder_sends')
          .select('sent_on')
          .eq('posto_id', posto.id)
          .eq('category', 'raq')
          .order('sent_on', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ])

      const reportKey = lastReport?.submitted_at
        ? toSaoPauloDateKey(lastReport.submitted_at)
        : null
      if (!reportKey) {
        resetRaqPostoIds.push(posto.id)
        continue
      }

      const sendKey = lastSend?.sent_on ? String(lastSend.sent_on).slice(0, 10) : null
      const lastAnchor = [reportKey, sendKey].filter(Boolean).sort().at(-1)

      if (lastAnchor && daysBetweenKeys(lastAnchor, todayKey) < RAQ_INTERVAL_DAYS) {
        resetRaqPostoIds.push(posto.id)
        continue
      }

      if (await hasPendingRaq(admin, posto.id)) continue

      const milestone = `day:${todayKey}`
      const row = posto as PostoRow
      const phones = collectAvisoPhones(row)
      const tpl = raqTemplate({
        nome: row.nome,
        cnpj: row.cnpj,
        endereco: formatPostoAddress(row),
      })
      const ok = await enqueueReminder(
        admin,
        jobFromTemplate(
          {
            posto_id: posto.id,
            category: 'raq',
            reference_id: 'periodic',
            milestone,
            phones,
            due_on: todayKey,
          },
          tpl,
        ),
      )
      if (ok) enqueued += 1
    }

    if (resetRaqPostoIds.length) {
      await admin
        .from('whatsapp_reminder_queue')
        .delete()
        .eq('category', 'raq')
        .eq('reference_id', 'periodic')
        .in('posto_id', resetRaqPostoIds)
    }

    const flush = await flushReminderQueue(
      admin,
      todayKey,
      inBusinessTime ? undefined : { urgentOnly: true },
    )

    return jsonResponse({
      ok: true,
      today: todayKey,
      business_time: inBusinessTime,
      checked_postos: activePostos.length,
      enqueued,
      queued: enqueued,
      pre_sent: preFlush.jobsSent,
      sent: preFlush.jobsSent + flush.jobsSent,
      api_calls: preFlush.apiCalls + flush.apiCalls,
      deferred: flush.deferred,
      pending_left: flush.pending_left,
      meta_configured: flush.meta_configured,
      send_delay_ms: SEND_DELAY_MS,
      max_sends_per_run: MAX_SENDS_PER_RUN,
      details: [...preFlush.details, ...flush.details],
    })
  } catch (error) {
    console.error('operational-reminders error', error)
    return jsonResponse({ ok: false, message: 'Erro ao processar lembretes operacionais.' }, 500)
  }
})
