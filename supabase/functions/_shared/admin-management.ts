/** Helpers compartilhados: métricas, quotas e WhatsApp (Meta) do painel Gerenciamento */

import {
  isMetaWhatsAppConfigured,
  normalizeWaPhone,
  sendWhatsAppTemplate,
} from './meta-whatsapp.ts'
import {
  adminDbOrR2Template,
  adminDominioTemplate,
  adminResendTemplate,
  type TemplatePayload,
} from './whatsapp-templates.ts'

export const ADMIN_CNPJ_DIGITS = '99999999000199'
export const ADMIN_EMAIL = 'servidorteuposto@gmail.com'
export const WARN_REMAINING_RATIO = 0.1 // alerta quando resta ≤ 10%
/** Plano free Resend: avisa quando restam ≤ 10 e-mails no dia (cota padrão 100). */
export const RESEND_DAILY_WARN_REMAINING = 10

export type ManagementQuotas = {
  db_bytes: number
  storage_bytes: number
  /** Cota diária Resend (free ≈ 100) */
  resend_daily: number
  /** Cota mensal Resend (free ≈ 3000) */
  resend_monthly: number
}

export type ManagementSettings = {
  id: number
  alert_whatsapp_1: string | null
  alert_whatsapp_2: string | null
  domain_expires_on: string | null
  quotas: ManagementQuotas
  last_alerts: Record<string, string>
  updated_at: string | null
  updated_by: string | null
}

export const DEFAULT_QUOTAS: ManagementQuotas = {
  db_bytes: 512 * 1024 ** 2, // 0.5 GB free (Supabase)
  storage_bytes: 10 * 1024 ** 3, // 10 GB free tier Cloudflare R2
  resend_daily: 100,
  resend_monthly: 3000,
}

export function onlyDigits(value: string) {
  return value.replace(/\D/g, '')
}

export function isAdminAccount(user: {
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

/** @deprecated use normalizeWaPhone — mantido como alias. */
export function toZApiPhone(phone: string) {
  return normalizeWaPhone(phone)
}

export { normalizeWaPhone, isMetaWhatsAppConfigured }

export function normalizeQuotas(raw: unknown): ManagementQuotas {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    db_bytes: Number(obj.db_bytes) > 0 ? Number(obj.db_bytes) : DEFAULT_QUOTAS.db_bytes,
    storage_bytes:
      Number(obj.storage_bytes) > 0 ? Number(obj.storage_bytes) : DEFAULT_QUOTAS.storage_bytes,
    resend_daily:
      Number(obj.resend_daily) > 0 ? Number(obj.resend_daily) : DEFAULT_QUOTAS.resend_daily,
    resend_monthly:
      Number(obj.resend_monthly) > 0 ? Number(obj.resend_monthly) : DEFAULT_QUOTAS.resend_monthly,
  }
}

export function usagePercent(used: number, quota: number) {
  if (!quota || quota <= 0) return 0
  return Math.min(100, Math.round((used / quota) * 1000) / 10)
}

export function remainingRatio(used: number, quota: number) {
  if (!quota || quota <= 0) return 1
  return Math.max(0, (quota - used) / quota)
}

export function isNearLimit(used: number, quota: number) {
  return remainingRatio(used, quota) <= WARN_REMAINING_RATIO
}

/** Cota diária Resend: alerta com ≤10 e-mails restantes no dia. */
export function isResendDailyNearLimit(used: number, quota: number) {
  if (!Number.isFinite(used) || !Number.isFinite(quota) || quota <= 0) return false
  return quota - used <= RESEND_DAILY_WARN_REMAINING
}

export function saoPauloTodayKey() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

export function daysUntilDate(dateKey: string | null | undefined) {
  if (!dateKey) return null
  const today = saoPauloTodayKey()
  const [y1, m1, d1] = today.split('-').map(Number)
  const [y2, m2, d2] = dateKey.slice(0, 10).split('-').map(Number)
  const a = Date.UTC(y1, m1 - 1, d1)
  const b = Date.UTC(y2, m2 - 1, d2)
  return Math.round((b - a) / 86_400_000)
}

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i += 1
  }
  return `${value.toFixed(value >= 10 || i === 0 ? 0 : 1)} ${units[i]}`
}

export function pickVariantIndex(seed: string, count = 10) {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash) % count
}

/** ~6 msgs/min — evita rajada na Cloud API. */
const ADMIN_WHATSAPP_DELAY_MS = 10_000

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function collectAdminAlertPhones(settings: {
  alert_whatsapp_1?: string | null
  alert_whatsapp_2?: string | null
}) {
  const unique = new Set<string>()
  for (const raw of [settings.alert_whatsapp_1, settings.alert_whatsapp_2]) {
    if (!raw) continue
    const phone = normalizeWaPhone(raw)
    if (phone.length >= 12 && phone.length <= 15) unique.add(phone)
  }
  return [...unique]
}

export function alertAlreadySentToday(
  lastAlerts: Record<string, string> | null | undefined,
  key: string,
) {
  const last = lastAlerts?.[key]
  if (!last) return false
  return String(last).slice(0, 10) === saoPauloTodayKey()
}

export function resourceAlertMessage(
  kind: 'supabase_db' | 'supabase_storage' | 'resend_daily' | 'resend_monthly',
  used: number,
  quota: number,
  seed: string,
) {
  const pct = usagePercent(used, quota)
  const isEmail = kind === 'resend_daily' || kind === 'resend_monthly'
  const usedLabel = isEmail ? `${used} e-mails` : formatBytes(used)
  const quotaLabel = isEmail ? `${quota} e-mails` : formatBytes(quota)
  const labels = {
    supabase_db: 'Banco de dados (Supabase)',
    supabase_storage: 'Storage / buckets (Cloudflare R2)',
    resend_daily: 'Cota diária de e-mail (Resend)',
    resend_monthly: 'Cota mensal de e-mail (Resend)',
  } as const
  const label = labels[kind]

  const variants = [
    `⚠️ *Teu Posto — recurso quase esgotado*\n\n*${label}* está em *${pct}%* (${usedLabel} de ${quotaLabel}).\nRestam ≤10%. Considere aumentar o plano ou liberar espaço.`,
    `🚨 *Alerta de capacidade — Teu Posto*\n\n${label}: *${pct}%* usado (${usedLabel}/${quotaLabel}).\nAção recomendada: revisar uso ou upgrade.`,
    `📢 *Gerenciamento Teu Posto*\n\nAtenção: *${label}* perto do limite (*${pct}%*).\nUso: ${usedLabel} · Cota: ${quotaLabel}.`,
    `🛑 *Limite próximo*\n\n${label} em *${pct}%* (${usedLabel} de ${quotaLabel}).\nFaltam cerca de 10% ou menos.`,
    `📊 *Monitoramento*\n\n*${label}* · ${usedLabel} / ${quotaLabel} (*${pct}%*).\nVerifique o menu Gerenciamento.`,
    `❗ *Aviso de infraestrutura*\n\n${label} quase no teto da cota (*${pct}%*).\n${usedLabel} de ${quotaLabel}.`,
    `🔔 *Teu Posto Admin*\n\nRecurso crítico: *${label}* a *${pct}%*.\nLibere espaço ou amplie o plano.`,
    `📈 *Uso elevado*\n\n${label} chegou a *${pct}%* da cota (${usedLabel}/${quotaLabel}).`,
    `🧰 *Manutenção preventiva*\n\n*${label}* com pouco espaço restante (*${pct}%* usado).\nCota: ${quotaLabel}.`,
    `📣 *Alerta automático*\n\n${label}: ${usedLabel} de ${quotaLabel} (*${pct}%*).\nPainel: Gerenciamento no Teu Posto.`,
  ]

  if (kind === 'resend_daily') {
    const left = Math.max(0, quota - used)
    return [
      `📧 *Resend — cota diária quase no fim*\n\nUsados *${used}* de *${quota}*/dia.\nRestam cerca de *${left}* e-mails hoje. Evite disparos extras.`,
      `⚠️ *Limite diário de e-mail*\n\nResend free: *${used}/${quota}* hoje.\nFaltam ≤10 para bater a cota. WhatsApp + Gerenciamento.`,
      `🚨 *Teu Posto Admin — Resend*\n\nCota diária em *${pct}%* (${used} de ${quota}).\nRestam ~${left} envios até zerar o dia.`,
      `📢 *Alerta Resend*\n\nHoje já saíram *${used}* e-mails (limite ${quota}).\nSobram ~${left}. Pause envios não essenciais.`,
      `🛑 *Free Resend perto do teto*\n\n*${used}/${quota}* no dia · restam *${left}*.\nAmanhã a cota renova; hoje economize.`,
      `🔔 *Monitoramento de e-mail*\n\nResend diário: ${used} usados, ~${left} restantes (de ${quota}).`,
      `📣 *Gerenciamento*\n\nCota diária Resend quase cheia (*${pct}%*).\n${used} de ${quota} · ~${left} restantes.`,
      `📊 *Uso de e-mail elevado*\n\nDia atual: *${used}/${quota}*.\nFaltam poucos envios (~${left}).`,
      `❗ *Atenção Resend*\n\nRestam ≤10 e-mails na cota diária free.\nUso: ${used}/${quota}.`,
      `🧰 *Previna bloqueio diário*\n\nResend: ${used} enviados hoje (limite ${quota}).\n~${left} restantes.`,
    ][pickVariantIndex(seed, 10)]
  }

  return variants[pickVariantIndex(seed, variants.length)]
}

export function domainAlertMessage(daysLeft: number, expiresOn: string, seed: string) {
  const when = expiresOn.slice(0, 10).split('-').reverse().join('/')
  if (daysLeft <= 2) {
    const variants = [
      `🚨 *Domínio Teu Posto — renovação urgente*\n\nFaltam *${daysLeft} dia(s)* (vence em ${when}).\nRenove agora para não perder o domínio.`,
      `❗ *Domínio quase expirando*\n\nVencimento: *${when}* (${daysLeft} dia(s)).\nAção imediata necessária.`,
      `🛑 *Alerta de domínio*\n\nRestam *${daysLeft} dia(s)* para ${when}.\nRenove o registro do domínio.`,
      `📢 *Teu Posto — domínio*\n\nPrazo crítico: *${daysLeft} dia(s)* até ${when}.`,
      `⚠️ *Renovação pendente*\n\nDomínio vence em *${when}* (*${daysLeft} dia(s)*).`,
      `🔑 *Domínio em risco*\n\nSó *${daysLeft} dia(s)* até ${when}. Renove já.`,
      `📆 *Contador de domínio*\n\n${daysLeft} dia(s) restantes · ${when}.`,
      `🔔 *Lembrete urgente*\n\nDomínio Teu Posto: *${daysLeft} dia(s)* (${when}).`,
      `📣 *Admin — domínio*\n\nVence em ${when}. Restam *${daysLeft} dia(s)*.`,
      `🧨 *Últimos dias*\n\nDomínio expira em *${when}* (${daysLeft} dia(s)).`,
    ]
    return variants[pickVariantIndex(seed, variants.length)]
  }

  const variants = [
    `📅 *Domínio Teu Posto — 1 semana*\n\nVence em *${when}* (faltam *${daysLeft} dias*).\nPrograme a renovação.`,
    `🔔 *Lembrete de domínio*\n\nExpira em ${when} · *${daysLeft} dias* restantes.`,
    `📢 *Gerenciamento*\n\nDomínio próximo do fim: *${daysLeft} dias* (${when}).`,
    `⚠️ *Renovação em breve*\n\nDomínio vence em ${when} (*${daysLeft} dias*).`,
    `📆 *Aviso antecipado*\n\nFaltam *${daysLeft} dias* para o domínio (${when}).`,
    `🛠️ *Infraestrutura*\n\nLembrete: renovar domínio até ${when} (${daysLeft} dias).`,
    `📣 *Teu Posto Admin*\n\nDomínio: ${when} · ${daysLeft} dias restantes.`,
    `📌 *Checklist*\n\nItem: renovar domínio (*${daysLeft} dias* · ${when}).`,
    `🗓️ *Calendário*\n\nDomínio em *${daysLeft} dias* (${when}).`,
    `✅ *Previna indisponibilidade*\n\nRenove o domínio antes de ${when} (${daysLeft} dias).`,
  ]
  return variants[pickVariantIndex(seed, variants.length)]
}

export async function fetchResendStats() {
  const apiKey = Deno.env.get('RESEND_API_KEY')
  if (!apiKey) {
    return {
      configured: false as const,
      message: 'Configure o secret RESEND_API_KEY para monitorar e-mails.',
      daily_used: null as number | null,
      monthly_used: null as number | null,
      recent: [] as Array<{ id: string; to: string; subject: string; created_at: string; last_event: string }>,
      domains: [] as Array<{ name: string; status: string }>,
      emails_today: 0,
    }
  }

  try {
    const headers = { Authorization: `Bearer ${apiKey}` }
    const [emailsRes, domainsRes] = await Promise.all([
      fetch('https://api.resend.com/emails?limit=100', { headers }),
      fetch('https://api.resend.com/domains', { headers }),
    ])

    const dailyHeader = emailsRes.headers.get('x-resend-daily-quota')
    const monthlyHeader = emailsRes.headers.get('x-resend-monthly-quota')
    const dailyUsed = dailyHeader != null && dailyHeader !== '' ? Number(dailyHeader) : null
    const monthlyUsed =
      monthlyHeader != null && monthlyHeader !== '' ? Number(monthlyHeader) : null

    let recent: Array<{
      id: string
      to: string
      subject: string
      created_at: string
      last_event: string
    }> = []
    let emailsToday = 0
    const today = saoPauloTodayKey()

    if (emailsRes.ok) {
      const payload = (await emailsRes.json()) as {
        data?: Array<{
          id?: string
          to?: string[] | string
          subject?: string
          created_at?: string
          last_event?: string
        }>
      }
      recent = (payload.data ?? []).slice(0, 3).map((row) => {
        const toRaw = Array.isArray(row.to) ? row.to.join(', ') : String(row.to ?? '—')
        return {
          id: String(row.id ?? ''),
          to: toRaw,
          subject: String(row.subject ?? '(sem assunto)'),
          created_at: String(row.created_at ?? ''),
          last_event: String(row.last_event ?? '—'),
        }
      })
      for (const row of payload.data ?? []) {
        const created = String(row.created_at ?? '')
        if (!created) continue
        const key = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/Sao_Paulo',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date(created))
        if (key === today) emailsToday += 1
      }
    }

    let domains: Array<{ name: string; status: string }> = []
    if (domainsRes.ok) {
      const payload = (await domainsRes.json()) as {
        data?: Array<{ name?: string; status?: string }>
      }
      domains = (payload.data ?? []).map((d) => ({
        name: String(d.name ?? '—'),
        status: String(d.status ?? 'unknown'),
      }))
    }

    const ok = emailsRes.ok
    return {
      configured: true as const,
      message: ok
        ? 'Resend conectado.'
        : `Falha ao listar e-mails (HTTP ${emailsRes.status}).`,
      daily_used: Number.isFinite(dailyUsed as number) ? dailyUsed : null,
      monthly_used: Number.isFinite(monthlyUsed as number) ? monthlyUsed : null,
      recent,
      domains,
      emails_today: emailsToday,
    }
  } catch (error) {
    console.error('fetchResendStats', error)
    return {
      configured: true as const,
      message: 'Falha ao consultar a API do Resend.',
      daily_used: null as number | null,
      monthly_used: null as number | null,
      recent: [],
      domains: [],
      emails_today: 0,
    }
  }
}

/** Remetente padrão dos alertas de infraestrutura. */
const DEFAULT_FROM = 'Teu Posto <noreply@appteuposto.com.br>'
const DEFAULT_REPLY_TO = 'Teu Posto Suporte <suporte@appteuposto.com.br>'

export const ALERT_REASON_LABELS: Record<string, string> = {
  supabase_db: 'Banco de dados perto do limite (≤10% restante)',
  supabase_storage: 'Storage R2 perto do limite (≤10% restante)',
  resend_daily: 'Cota diária Resend: restam ≤10 e-mails no dia',
  resend_monthly: 'Cota mensal de e-mail perto do limite',
  domain_7d: 'Domínio vence em 7 dias',
  domain_2d: 'Domínio vence em 2 dias ou menos',
  domain_expired: 'Domínio expirado',
}

export function alertEmailSubject(key: string) {
  const label = ALERT_REASON_LABELS[key] ?? key
  return `Teu Posto — alerta: ${label}`
}

export function alertTextToHtml(text: string) {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  const withBold = escaped.replace(/\*([^*]+)\*/g, '<strong>$1</strong>')
  return [
    '<div style="font-family:Segoe UI,Arial,sans-serif;line-height:1.5;color:#111;">',
    '<p style="margin:0 0 12px;"><strong>Alerta de infraestrutura — Teu Posto</strong></p>',
    `<p style="margin:0;white-space:pre-wrap;">${withBold.replace(/\n/g, '<br>')}</p>`,
    '<p style="margin:16px 0 0;color:#555;font-size:13px;">Abra o menu <strong>Gerenciamento</strong> no site para revisar.</p>',
    '</div>',
  ].join('')
}

export async function sendResendEmail(options: {
  to: string
  subject: string
  html: string
  from?: string
}): Promise<boolean> {
  const resendKey = Deno.env.get('RESEND_API_KEY')
  const from =
    options.from ??
    Deno.env.get('AUTH_EMAIL_FROM') ??
    Deno.env.get('SECURITY_EMAIL_FROM') ??
    DEFAULT_FROM
  const replyTo =
    Deno.env.get('SUPPORT_EMAIL_REPLY_TO') ??
    Deno.env.get('SUPPORT_EMAIL') ??
    DEFAULT_REPLY_TO

  if (!resendKey) {
    console.warn('RESEND_API_KEY not configured, skipping email')
    return false
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: options.to,
      subject: options.subject,
      html: options.html,
      reply_to: replyTo,
    }),
  })

  if (!response.ok) {
    console.error('Failed to send email', await response.text())
    return false
  }

  return true
}

export async function sendAdminAlertEmail(key: string, message: string) {
  return sendResendEmail({
    to: ADMIN_EMAIL,
    subject: alertEmailSubject(key),
    html: alertTextToHtml(message),
  })
}

export type AttentionReason = { code: string; label: string }

// Cliente service_role (createClient) — tipagem frouxa para Deno Edge.
// deno-lint-ignore no-explicit-any
export type ManagementAlertClient = any

export async function loadManagementSettingsRow(admin: ManagementAlertClient) {
  const { data, error } = await admin
    .from('admin_management_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle()

  if (error) throw error

  const row = data ?? {}
  return {
    alert_whatsapp_1: (row.alert_whatsapp_1 as string | null) ?? null,
    alert_whatsapp_2: (row.alert_whatsapp_2 as string | null) ?? null,
    domain_expires_on: (row.domain_expires_on as string | null) ?? null,
    quotas: normalizeQuotas(row.quotas),
    last_alerts:
      row.last_alerts && typeof row.last_alerts === 'object'
        ? (row.last_alerts as Record<string, string>)
        : {},
  }
}

export async function collectAttentionReasons(admin: ManagementAlertClient): Promise<{
  needs_attention: boolean
  reasons: AttentionReason[]
  db_bytes: number
  storage_bytes: number
  quotas: ManagementQuotas
  domain_expires_on: string | null
  domain_days_left: number | null
  resend_daily_used: number | null
  resend_monthly_used: number | null
  settings: Awaited<ReturnType<typeof loadManagementSettingsRow>>
}> {
  const { isR2Configured, listR2UsageByPrefix } = await import('./r2.ts')
  const settings = await loadManagementSettingsRow(admin)
  const [{ data: metrics, error: metricsError }, resend] = await Promise.all([
    admin.rpc('admin_management_metrics'),
    fetchResendStats(),
  ])
  if (metricsError) throw metricsError

  const dbBytes = Number(metrics?.db_bytes ?? 0)
  let storageBytes = Number(metrics?.storage_bytes ?? 0)
  if (isR2Configured()) {
    try {
      const r2Usage = await listR2UsageByPrefix()
      storageBytes = r2Usage.storage_bytes
    } catch (error) {
      console.error('r2 usage list failed in alerts', error)
    }
  }
  const dailyUsed = resend.daily_used ?? resend.emails_today
  const monthlyUsed = resend.monthly_used
  const daysLeft = daysUntilDate(settings.domain_expires_on)
  const reasons: AttentionReason[] = []

  if (isNearLimit(dbBytes, settings.quotas.db_bytes)) {
    reasons.push({ code: 'supabase_db', label: ALERT_REASON_LABELS.supabase_db })
  }
  if (isNearLimit(storageBytes, settings.quotas.storage_bytes)) {
    reasons.push({ code: 'supabase_storage', label: ALERT_REASON_LABELS.supabase_storage })
  }
  if (dailyUsed != null && isResendDailyNearLimit(dailyUsed, settings.quotas.resend_daily)) {
    reasons.push({ code: 'resend_daily', label: ALERT_REASON_LABELS.resend_daily })
  }
  if (monthlyUsed != null && isNearLimit(monthlyUsed, settings.quotas.resend_monthly)) {
    reasons.push({ code: 'resend_monthly', label: ALERT_REASON_LABELS.resend_monthly })
  }
  if (daysLeft != null && settings.domain_expires_on) {
    if (daysLeft < 0) {
      reasons.push({ code: 'domain_expired', label: ALERT_REASON_LABELS.domain_expired })
    } else if (daysLeft === 7) {
      reasons.push({ code: 'domain_7d', label: ALERT_REASON_LABELS.domain_7d })
    } else if (daysLeft <= 2) {
      reasons.push({ code: 'domain_2d', label: ALERT_REASON_LABELS.domain_2d })
    }
  }

  return {
    needs_attention: reasons.length > 0,
    reasons,
    db_bytes: dbBytes,
    storage_bytes: storageBytes,
    quotas: settings.quotas,
    domain_expires_on: settings.domain_expires_on,
    domain_days_left: daysLeft,
    resend_daily_used: dailyUsed,
    resend_monthly_used: monthlyUsed,
    settings,
  }
}

/** Envia template WhatsApp (Meta) + e-mail ao admin, com dedupe diário via last_alerts. */
export async function processManagementAlerts(admin: ManagementAlertClient) {
  const attention = await collectAttentionReasons(admin)
  const phones = collectAdminAlertPhones(attention.settings)
  const sent: string[] = []
  const skipped: string[] = []
  const today = saoPauloTodayKey()
  const lastAlerts = { ...attention.settings.last_alerts }
  let lastAlertsDirty = false
  let whatsappCalls = 0
  const {
    db_bytes: dbBytes,
    storage_bytes: storageBytes,
    quotas,
    domain_expires_on: domainExpires,
    domain_days_left: daysLeft,
    resend_daily_used: dailyUsed,
    resend_monthly_used: monthlyUsed,
  } = attention

  // Limpa chaves antigas de Z-API no last_alerts (migração).
  for (const key of Object.keys(lastAlerts)) {
    if (key.startsWith('zapi_')) {
      delete lastAlerts[key]
      lastAlertsDirty = true
    }
  }

  async function maybeNotify(
    key: string,
    shouldSend: boolean,
    emailMessage: string,
    template: TemplatePayload | null,
  ) {
    if (!shouldSend) {
      skipped.push(`${key}:ok`)
      return
    }
    if (alertAlreadySentToday(lastAlerts, key)) {
      skipped.push(`${key}:already_sent`)
      return
    }

    let delivered = false

    if (template) {
      if (!isMetaWhatsAppConfigured()) {
        skipped.push(`${key}:meta_not_configured`)
      } else if (!phones.length) {
        skipped.push(`${key}:no_phones`)
      } else {
        for (const phone of phones) {
          if (whatsappCalls > 0) await sleep(ADMIN_WHATSAPP_DELAY_MS)
          const ok = await sendWhatsAppTemplate({
            to: phone,
            name: template.name,
            language: template.language,
            bodyParams: template.bodyParams,
          })
          whatsappCalls += 1
          if (ok) delivered = true
        }
        if (!delivered) skipped.push(`${key}:whatsapp_failed`)
      }
    }

    const emailOk = await sendAdminAlertEmail(key, emailMessage)
    if (emailOk) delivered = true
    else skipped.push(`${key}:email_failed`)

    if (delivered) {
      lastAlerts[key] = today
      lastAlertsDirty = true
      sent.push(key)
    } else {
      skipped.push(`${key}:send_failed`)
    }
  }

  const dbNear = isNearLimit(dbBytes, quotas.db_bytes)
  const dbTpl = adminDbOrR2Template(
    'db',
    usagePercent(dbBytes, quotas.db_bytes),
    dbBytes,
    quotas.db_bytes,
  )
  await maybeNotify(
    'supabase_db',
    dbNear,
    resourceAlertMessage('supabase_db', dbBytes, quotas.db_bytes, `${today}:db:${dbBytes}`),
    dbTpl,
  )

  const storageNear = isNearLimit(storageBytes, quotas.storage_bytes)
  const r2Tpl = adminDbOrR2Template(
    'r2',
    usagePercent(storageBytes, quotas.storage_bytes),
    storageBytes,
    quotas.storage_bytes,
  )
  await maybeNotify(
    'supabase_storage',
    storageNear,
    resourceAlertMessage(
      'supabase_storage',
      storageBytes,
      quotas.storage_bytes,
      `${today}:storage:${storageBytes}`,
    ),
    r2Tpl,
  )

  if (dailyUsed != null) {
    const resendTpl = adminResendTemplate('diaria', dailyUsed, quotas.resend_daily)
    await maybeNotify(
      'resend_daily',
      isResendDailyNearLimit(dailyUsed, quotas.resend_daily),
      resourceAlertMessage('resend_daily', dailyUsed, quotas.resend_daily, `${today}:resend:d`),
      resendTpl,
    )
  } else {
    skipped.push('resend_daily:no_data')
  }

  if (monthlyUsed != null) {
    const resendTpl = adminResendTemplate('mensal', monthlyUsed, quotas.resend_monthly)
    await maybeNotify(
      'resend_monthly',
      isNearLimit(monthlyUsed, quotas.resend_monthly),
      resourceAlertMessage(
        'resend_monthly',
        monthlyUsed,
        quotas.resend_monthly,
        `${today}:resend:m`,
      ),
      resendTpl,
    )
  } else {
    skipped.push('resend_monthly:no_data')
  }

  if (daysLeft != null && domainExpires) {
    if (daysLeft < 0) {
      await maybeNotify(
        'domain_expired',
        true,
        domainAlertMessage(0, domainExpires, `${today}:domain:expired`),
        adminDominioTemplate(0, domainExpires),
      )
    } else if (daysLeft === 7) {
      await maybeNotify(
        'domain_7d',
        true,
        domainAlertMessage(daysLeft, domainExpires, `${today}:domain7`),
        adminDominioTemplate(daysLeft, domainExpires),
      )
    } else if (daysLeft <= 2) {
      await maybeNotify(
        'domain_2d',
        true,
        domainAlertMessage(daysLeft, domainExpires, `${today}:domain2:${daysLeft}`),
        adminDominioTemplate(daysLeft, domainExpires),
      )
    } else {
      skipped.push(`domain:days_${daysLeft}`)
    }
  } else {
    skipped.push('domain:not_set')
  }

  if (sent.length || lastAlertsDirty) {
    await admin
      .from('admin_management_settings')
      .update({ last_alerts: lastAlerts, updated_at: new Date().toISOString() })
      .eq('id', 1)
  }

  return {
    sent,
    skipped,
    phones: phones.length,
    last_alerts: lastAlerts,
    needs_attention: attention.needs_attention,
    reasons: attention.reasons,
    meta_configured: isMetaWhatsAppConfigured(),
  }
}
