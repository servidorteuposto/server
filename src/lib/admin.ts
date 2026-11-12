import type { User } from '@supabase/supabase-js'
import { ADMIN_EMAIL } from './auth'

/** Somente a conta oficial Teu Posto — não use role genérica. */
export function isAdminUser(user: User | null) {
  if (!user) return false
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
