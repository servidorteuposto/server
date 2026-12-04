export type RegulatoryTemplateKey =
  | 'alvara-prefeitura'
  | 'alvara-bombeiros-appci'
  | 'licenca-operacao-ambiental'
  | 'certificado-ibama'
  | 'alvara-sanitario'
  | 'projeto-simplificado-anp'
  | 'certificado-revendedor-anp'
  | 'ficha-cadastral-anp'
  | 'certidao-negativa-debitos-prefeitura'

export type RegulatoryTemplate = {
  key: RegulatoryTemplateKey
  title: string
}

export const REGULATORY_DOCUMENT_TEMPLATES: RegulatoryTemplate[] = [
  { key: 'alvara-prefeitura', title: 'Alvará da Prefeitura' },
  { key: 'alvara-bombeiros-appci', title: 'Alvará do Corpo de Bombeiros (APPCI)' },
  { key: 'licenca-operacao-ambiental', title: 'Licença de Operação (Órgão Ambiental)' },
  { key: 'certificado-ibama', title: 'Certificado de Regularidade IBAMA' },
  { key: 'alvara-sanitario', title: 'Alvará Sanitário ou Dispensa' },
  { key: 'projeto-simplificado-anp', title: 'Projeto Simplificado ANP' },
  { key: 'certificado-revendedor-anp', title: 'Certificado de Revendedor ANP' },
  { key: 'ficha-cadastral-anp', title: 'Ficha Cadastral ANP' },
  { key: 'certidao-negativa-debitos-prefeitura', title: 'Certidão Negativa de Débitos da Prefeitura' },
]

export const REGULATORY_STORAGE_BUCKET = 'regulatory-documents'
export const REGULATORY_MAX_FILE_BYTES = 10 * 1024 * 1024

export function isPdfFile(file: File) {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
}

export type DocumentExpiryStatus = 'valid' | 'expiring_soon' | 'expired' | 'no_expiry'

/** Extrai YYYY-MM-DD de date/timestamptz/ISO sem deslocar o dia por fuso. */
export function toDateKey(value: string | null | undefined): string | null {
  if (!value) return null
  const match = String(value)
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return null
  return `${match[1]}-${match[2]}-${match[3]}`
}

function saoPauloTodayKey() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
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

function daysBetweenKeys(fromKey: string, toKey: string) {
  const [y1, m1, d1] = fromKey.split('-').map(Number)
  const [y2, m2, d2] = toKey.split('-').map(Number)
  const a = Date.UTC(y1, m1 - 1, d1)
  const b = Date.UTC(y2, m2 - 1, d2)
  return Math.round((b - a) / 86_400_000)
}

export function getDocumentExpiryStatus(expiresAt: string | null): DocumentExpiryStatus {
  const expiryKey = toDateKey(expiresAt)
  if (!expiryKey) return 'no_expiry'

  const daysLeft = daysBetweenKeys(saoPauloTodayKey(), expiryKey)

  if (daysLeft <= 0) return 'expired'
  if (daysLeft <= 30) return 'expiring_soon'
  return 'valid'
}

export const EXPIRY_STATUS_LABELS: Record<DocumentExpiryStatus, string> = {
  valid: 'Válido',
  expiring_soon: 'Vence em breve',
  expired: 'Vencido',
  no_expiry: 'Permanente',
}

export const NO_EXPIRY_LABEL = 'Sem vencimento'

export function formatDatePtBr(isoDate: string) {
  const key = toDateKey(isoDate)
  if (!key) return isoDate
  const [year, month, day] = key.split('-')
  return `${day}/${month}/${year}`
}
