export type WhatsappCountryCode =
  | 'BR'
  | 'AR'
  | 'BO'
  | 'CL'
  | 'CO'
  | 'CR'
  | 'CU'
  | 'DO'
  | 'EC'
  | 'SV'
  | 'GT'
  | 'HN'
  | 'MX'
  | 'NI'
  | 'PA'
  | 'PY'
  | 'PE'
  | 'UY'
  | 'VE'
  | 'ES'
  | 'US'

export type WhatsappCountry = {
  code: WhatsappCountryCode
  flag: string
  label: string
  dial: string
  /** Dígitos nacionais (sem DDI). */
  nationalMin: number
  nationalMax: number
  placeholder: string
}

export const WHATSAPP_COUNTRIES: WhatsappCountry[] = [
  {
    code: 'BR',
    flag: '🇧🇷',
    label: 'Brasil',
    dial: '55',
    nationalMin: 10,
    nationalMax: 11,
    placeholder: '(00) 00000-0000',
  },
  {
    code: 'AR',
    flag: '🇦🇷',
    label: 'Argentina',
    dial: '54',
    nationalMin: 10,
    nationalMax: 11,
    placeholder: '9 11 1234-5678',
  },
  {
    code: 'BO',
    flag: '🇧🇴',
    label: 'Bolívia',
    dial: '591',
    nationalMin: 8,
    nationalMax: 8,
    placeholder: '7000 0000',
  },
  {
    code: 'CL',
    flag: '🇨🇱',
    label: 'Chile',
    dial: '56',
    nationalMin: 9,
    nationalMax: 9,
    placeholder: '9 1234 5678',
  },
  {
    code: 'CO',
    flag: '🇨🇴',
    label: 'Colômbia',
    dial: '57',
    nationalMin: 10,
    nationalMax: 10,
    placeholder: '300 123 4567',
  },
  {
    code: 'CR',
    flag: '🇨🇷',
    label: 'Costa Rica',
    dial: '506',
    nationalMin: 8,
    nationalMax: 8,
    placeholder: '8000 0000',
  },
  {
    code: 'CU',
    flag: '🇨🇺',
    label: 'Cuba',
    dial: '53',
    nationalMin: 8,
    nationalMax: 8,
    placeholder: '5000 0000',
  },
  {
    code: 'DO',
    flag: '🇩🇴',
    label: 'Rep. Dominicana',
    dial: '1',
    nationalMin: 10,
    nationalMax: 10,
    placeholder: '(809) 000-0000',
  },
  {
    code: 'EC',
    flag: '🇪🇨',
    label: 'Equador',
    dial: '593',
    nationalMin: 9,
    nationalMax: 9,
    placeholder: '99 123 4567',
  },
  {
    code: 'SV',
    flag: '🇸🇻',
    label: 'El Salvador',
    dial: '503',
    nationalMin: 8,
    nationalMax: 8,
    placeholder: '7000 0000',
  },
  {
    code: 'GT',
    flag: '🇬🇹',
    label: 'Guatemala',
    dial: '502',
    nationalMin: 8,
    nationalMax: 8,
    placeholder: '5000 0000',
  },
  {
    code: 'HN',
    flag: '🇭🇳',
    label: 'Honduras',
    dial: '504',
    nationalMin: 8,
    nationalMax: 8,
    placeholder: '9000 0000',
  },
  {
    code: 'MX',
    flag: '🇲🇽',
    label: 'México',
    dial: '52',
    nationalMin: 10,
    nationalMax: 10,
    placeholder: '55 1234 5678',
  },
  {
    code: 'NI',
    flag: '🇳🇮',
    label: 'Nicarágua',
    dial: '505',
    nationalMin: 8,
    nationalMax: 8,
    placeholder: '8000 0000',
  },
  {
    code: 'PA',
    flag: '🇵🇦',
    label: 'Panamá',
    dial: '507',
    nationalMin: 8,
    nationalMax: 8,
    placeholder: '6000 0000',
  },
  {
    code: 'PY',
    flag: '🇵🇾',
    label: 'Paraguai',
    dial: '595',
    nationalMin: 9,
    nationalMax: 9,
    placeholder: '981 123456',
  },
  {
    code: 'PE',
    flag: '🇵🇪',
    label: 'Peru',
    dial: '51',
    nationalMin: 9,
    nationalMax: 9,
    placeholder: '912 345 678',
  },
  {
    code: 'UY',
    flag: '🇺🇾',
    label: 'Uruguai',
    dial: '598',
    nationalMin: 8,
    nationalMax: 9,
    placeholder: '94 123 456',
  },
  {
    code: 'VE',
    flag: '🇻🇪',
    label: 'Venezuela',
    dial: '58',
    nationalMin: 10,
    nationalMax: 10,
    placeholder: '412 1234567',
  },
  {
    code: 'ES',
    flag: '🇪🇸',
    label: 'Espanha',
    dial: '34',
    nationalMin: 9,
    nationalMax: 9,
    placeholder: '600 000 000',
  },
  {
    code: 'US',
    flag: '🇺🇸',
    label: 'EUA',
    dial: '1',
    nationalMin: 10,
    nationalMax: 10,
    placeholder: '(000) 000-0000',
  },
]

/** DDIs mais longos primeiro (598 antes de 59, etc.). */
const DIAL_MATCHERS = [...WHATSAPP_COUNTRIES]
  .map((country) => ({ code: country.code, dial: country.dial }))
  .sort((a, b) => b.dial.length - a.dial.length || a.dial.localeCompare(b.dial))

export function getWhatsappCountry(code: WhatsappCountryCode) {
  return WHATSAPP_COUNTRIES.find((country) => country.code === code) ?? WHATSAPP_COUNTRIES[0]
}

function onlyDigits(value: string) {
  return value.replace(/\D/g, '')
}

function groupDigits(digits: string, groups: number[]) {
  const parts: string[] = []
  let index = 0
  for (const size of groups) {
    if (index >= digits.length) break
    parts.push(digits.slice(index, index + size))
    index += size
  }
  if (index < digits.length) parts.push(digits.slice(index))
  return parts.filter(Boolean).join(' ')
}

/** Formata só a parte nacional, no estilo do país. */
export function formatWhatsappNational(country: WhatsappCountryCode, value: string) {
  const max = getWhatsappCountry(country).nationalMax
  const digits = onlyDigits(value).slice(0, max)

  if (country === 'BR') {
    if (digits.length <= 10) {
      return digits.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2')
    }
    return digits.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2')
  }

  if (country === 'ES') {
    return digits.replace(/^(\d{3})(\d)/, '$1 $2').replace(/^(\d{3}) (\d{3})(\d)/, '$1 $2 $3')
  }

  if (country === 'AR') {
    if (digits.startsWith('9') && digits.length > 1) {
      const rest = digits.slice(1)
      const area = rest.slice(0, 2)
      const line = rest.slice(2)
      const lineFmt =
        line.length > 4 ? `${line.slice(0, line.length - 4)}-${line.slice(-4)}` : line
      return [`9`, area, lineFmt].filter(Boolean).join(' ').trim()
    }
    if (digits.length <= 6) return digits.replace(/^(\d{2})(\d)/, '$1 $2')
    return digits.replace(/^(\d{2})(\d+)/, (_, a, b) =>
      b.length > 4 ? `${a} ${b.slice(0, b.length - 4)}-${b.slice(-4)}` : `${a} ${b}`,
    )
  }

  if (country === 'US' || country === 'DO') {
    return digits
      .replace(/^(\d{3})(\d)/, '($1) $2')
      .replace(/^\((\d{3})\) (\d{3})(\d)/, '($1) $2-$3')
  }

  if (country === 'MX') return groupDigits(digits, [2, 4, 4])
  if (country === 'CO') return groupDigits(digits, [3, 3, 4])
  if (country === 'CL') return groupDigits(digits, [1, 4, 4])
  if (country === 'PE') return groupDigits(digits, [3, 3, 3])
  if (country === 'VE') return groupDigits(digits, [3, 7])
  if (country === 'PY') return groupDigits(digits, [3, 6])
  if (country === 'EC') return groupDigits(digits, [2, 3, 4])
  if (country === 'UY') return groupDigits(digits, [2, 3, 3])

  // Demais LatAm: blocos de 4
  return groupDigits(digits, [4, 4])
}

export function nationalDigits(value: string) {
  return onlyDigits(value)
}

/** Monta E.164 sem + (DDI + nacional) para gravar/enviar. */
export function toWhatsappE164(country: WhatsappCountryCode, nationalFormatted: string) {
  const national = onlyDigits(nationalFormatted)
  if (!national) return ''
  const { dial } = getWhatsappCountry(country)
  return `${dial}${national}`
}

export function isValidWhatsappE164Input(
  country: WhatsappCountryCode,
  nationalFormatted: string,
) {
  const national = onlyDigits(nationalFormatted)
  if (!national) return true
  const cfg = getWhatsappCountry(country)
  return national.length >= cfg.nationalMin && national.length <= cfg.nationalMax
}

/**
 * Detecta país e parte nacional a partir do valor salvo no banco.
 * Legado BR: 10/11 dígitos sem DDI.
 */
export function parseStoredWhatsapp(raw: string | null | undefined): {
  country: WhatsappCountryCode
  nationalFormatted: string
} {
  const digits = onlyDigits(String(raw ?? ''))
  if (!digits) return { country: 'BR', nationalFormatted: '' }

  for (const matcher of DIAL_MATCHERS) {
    if (!digits.startsWith(matcher.dial)) continue
    const national = digits.slice(matcher.dial.length)
    const cfg = getWhatsappCountry(matcher.code)
    if (national.length < cfg.nationalMin || national.length > cfg.nationalMax) continue
    // EUA/DO compartilham DDI 1 — prefere US salvo se não for área dominicana comum
    if (matcher.code === 'US' || matcher.code === 'DO') {
      if (!/^1[2-9]\d{9}$/.test(digits)) continue
      const area = national.slice(0, 3)
      const dominicanAreas = new Set(['809', '829', '849'])
      const country: WhatsappCountryCode = dominicanAreas.has(area) ? 'DO' : 'US'
      return {
        country,
        nationalFormatted: formatWhatsappNational(country, national),
      }
    }
    return {
      country: matcher.code,
      nationalFormatted: formatWhatsappNational(matcher.code, national),
    }
  }

  // Legado Brasil sem DDI
  if (digits.length === 10 || digits.length === 11) {
    return {
      country: 'BR',
      nationalFormatted: formatWhatsappNational('BR', digits),
    }
  }

  return { country: 'BR', nationalFormatted: formatWhatsappNational('BR', digits.slice(0, 11)) }
}
