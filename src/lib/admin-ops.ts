import { getFreshAccessToken, isAuthDeniedMessage } from './function-auth'
import { supabase } from './supabase'
import { formatCnpj } from './cnpj'

export type AdminAccount = {
  id: string
  nome: string
  cnpj: string
  email: string | null
  telefone: string | null
  subscription_status: 'pending_payment' | 'active' | 'expired'
  subscription_ends_at: string | null
  user_id: string | null
  created_at: string
}

async function parsePayload<T>(data: T | null, error: unknown): Promise<T | null> {
  if (data) return data
  if (!error || typeof error !== 'object' || !('context' in error)) return null
  const context = (error as { context?: unknown }).context
  if (context instanceof Response) {
    try {
      return (await context.json()) as T
    } catch {
      return null
    }
  }
  return null
}

async function invokeAdminOps<T>(body: Record<string, unknown>, retried = false) {
  const accessToken = await getFreshAccessToken(retried)

  if (!accessToken) {
    return { payload: null as T | null, invokeFailed: true }
  }

  const { data, error } = await supabase.functions.invoke('admin-ops', {
    body,
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  })
  const payload = await parsePayload<T>(data as T | null, error)

  const denied =
    Boolean(payload) &&
    typeof payload === 'object' &&
    'ok' in (payload as object) &&
    (payload as { ok?: boolean }).ok === false &&
    isAuthDeniedMessage((payload as { message?: string }).message)

  if (!retried && (denied || (!payload && Boolean(error)))) {
    return invokeAdminOps<T>(body, true)
  }

  return { payload, invokeFailed: !payload && Boolean(error) }
}

export async function listAdminAccounts(): Promise<AdminAccount[]> {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    accounts?: AdminAccount[]
  }>({ action: 'list_accounts' })

  if (invokeFailed || !payload?.ok) {
    throw new Error(payload?.message || 'Não foi possível carregar as contas.')
  }

  return payload.accounts ?? []
}

export async function unlockAdminAccount(postoId: string): Promise<AdminAccount> {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    account?: AdminAccount
  }>({ action: 'unlock_access', posto_id: postoId })

  if (invokeFailed || !payload?.ok || !payload.account) {
    throw new Error(payload?.message || 'Não foi possível liberar o acesso.')
  }

  return payload.account
}

export async function pauseAdminAccount(postoId: string): Promise<AdminAccount> {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    account?: AdminAccount
  }>({ action: 'pause_access', posto_id: postoId })

  if (invokeFailed || !payload?.ok || !payload.account) {
    throw new Error(payload?.message || 'Não foi possível pausar o acesso.')
  }

  return payload.account
}

export async function startAdminImpersonation(postoId: string) {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    token_hash?: string
    posto?: { id: string; nome: string; cnpj: string; email: string }
  }>({ action: 'impersonate', posto_id: postoId })

  if (invokeFailed || !payload?.ok || !payload.token_hash || !payload.posto) {
    throw new Error(payload?.message || 'Não foi possível entrar na conta.')
  }

  const label = `${payload.posto.nome} · CNPJ ${formatCnpj(payload.posto.cnpj)}`
  const url = `${window.location.origin}/impersonate?token=${encodeURIComponent(payload.token_hash)}&label=${encodeURIComponent(label)}`
  const popup = window.open(url, '_blank', 'noopener,noreferrer')
  if (!popup) {
    throw new Error('O navegador bloqueou a nova aba. Permita pop-ups e tente novamente.')
  }
}

export async function deleteAdminAccount(postoId: string) {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    posto_id?: string
  }>({ action: 'delete_account', posto_id: postoId })

  if (invokeFailed || !payload?.ok) {
    throw new Error(payload?.message || 'Não foi possível excluir a conta.')
  }

  return payload
}

export async function setAdminAccountPassword(postoId: string, password: string) {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    posto_id?: string
  }>({ action: 'set_password', posto_id: postoId, password })

  if (invokeFailed || !payload?.ok) {
    throw new Error(payload?.message || 'Não foi possível alterar a senha.')
  }

  return payload
}

export type AdminRaqReport = {
  id: string
  posto_id: string
  posto_nome: string
  posto_cnpj: string
  razao_social: string
  cnpj: string
  endereco: string | null
  author_full_name: string
  submitted_at: string
  created_at: string
  products: string[]
  invoice_numbers: string[]
  has_inapto: boolean
}

export async function listAdminRaqReports(): Promise<AdminRaqReport[]> {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    reports?: AdminRaqReport[]
  }>({ action: 'list_raqs' })

  if (invokeFailed || !payload?.ok) {
    throw new Error(payload?.message || 'Não foi possível carregar os RAQs.')
  }

  return payload.reports ?? []
}

export async function deleteAdminRaqReport(reportId: string) {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    report_id?: string
  }>({ action: 'delete_raq', report_id: reportId })

  if (invokeFailed || !payload?.ok) {
    throw new Error(payload?.message || 'Não foi possível excluir o RAQ.')
  }

  return payload
}

export type AdminMetrologyVerification = {
  id: string
  posto_id: string
  posto_nome: string
  posto_cnpj: string
  verified_at: string
  employee_full_name: string
  nozzle_count: number
  overall_status: 'aprovado' | 'reprovado'
}

export async function listAdminMetrologyVerifications(): Promise<AdminMetrologyVerification[]> {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    verifications?: AdminMetrologyVerification[]
  }>({ action: 'list_metrology' })

  if (invokeFailed || !payload?.ok) {
    throw new Error(payload?.message || 'Não foi possível carregar as metrologias.')
  }

  return payload.verifications ?? []
}

export async function deleteAdminMetrologyVerification(verificationId: string) {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    verification_id?: string
  }>({ action: 'delete_metrology', verification_id: verificationId })

  if (invokeFailed || !payload?.ok) {
    throw new Error(payload?.message || 'Não foi possível excluir a metrologia.')
  }

  return payload
}

export type AdminDrainageReport = {
  id: string
  posto_id: string
  posto_nome: string
  posto_cnpj: string
  drained_at: string
  operator_full_name: string
  tank_name: string
  tank_number: number | null
  drained_volume_liters: number | null
  water_present: boolean | null
  impurities_present: boolean | null
}

export async function listAdminDrainageReports(): Promise<AdminDrainageReport[]> {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    reports?: AdminDrainageReport[]
  }>({ action: 'list_drainages' })

  if (invokeFailed || !payload?.ok) {
    throw new Error(payload?.message || 'Não foi possível carregar as drenagens.')
  }

  return payload.reports ?? []
}

export async function deleteAdminDrainageReport(reportId: string) {
  const { payload, invokeFailed } = await invokeAdminOps<{
    ok: boolean
    message?: string
    report_id?: string
  }>({ action: 'delete_drainage', report_id: reportId })

  if (invokeFailed || !payload?.ok) {
    throw new Error(payload?.message || 'Não foi possível excluir a drenagem.')
  }

  return payload
}

export function subscriptionStatusLabel(status: AdminAccount['subscription_status']) {
  if (status === 'active') return 'Ativo'
  if (status === 'expired') return 'Inativo'
  return 'Aguardando pagamento'
}
