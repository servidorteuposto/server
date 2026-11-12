import { supabase } from './supabase'

/** Renova o access token se faltar ou se expirar em menos de 2 minutos. */
const REFRESH_MARGIN_SECONDS = 120

export async function getFreshAccessToken(forceRefresh = false): Promise<string | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession()

  const accessToken = session?.access_token ?? null
  const expiresAt = session?.expires_at ?? 0
  const now = Math.floor(Date.now() / 1000)
  const needsRefresh =
    forceRefresh || !accessToken || !expiresAt || expiresAt - now < REFRESH_MARGIN_SECONDS

  if (!needsRefresh) return accessToken

  const refreshed = await supabase.auth.refreshSession()
  if (refreshed.data.session?.access_token) {
    return refreshed.data.session.access_token
  }

  // Mantém o token atual se o refresh falhar (ex.: rede), para o servidor responder com clareza.
  return accessToken
}

export function isAuthDeniedMessage(message: string | undefined) {
  if (!message) return false
  return (
    message === 'Acesso restrito ao administrador.' ||
    message === 'Não autenticado.' ||
    /jwt|token|expired|autenticad/i.test(message)
  )
}
