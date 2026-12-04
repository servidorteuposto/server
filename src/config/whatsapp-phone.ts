export type WhatsappCountryCode = 'BR' | 'ES' | 'AR' | 'US'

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
    code: 'ES',
    flag: '🇪🇸',
    label: 'Espanha',
    dial: '34',
    nationalMin: 9,
    nationalMax: 9,
    placeholder: '600 000 000',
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
    code: 'US',
    flag: '🇺🇸',
    label: 'EUA',
    dial: '1',
    nationalMin: 10,
    nationalMax: 10,
    placeholder: '(000) 000-0000',
  },
]

export function getWhatsappCountry(code: WhatsappCountryCode) {
  return WHATSAPP_COUNTRIES.find((country) => country.code === code) ?? WHATSAPP_COUNTRIES[0]
}

function onlyDigits(value: string) {
  return value.replace(/\D/g, '')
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
    // 9 11 1234-5678 ou 11 1234-5678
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

  // US
  return digits
    .replace(/^(\d{3})(\d)/, '($1) $2')
    .replace(/^\((\d{3})\) (\d{3})(\d)/, '($1) $2-$3')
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

  if (digits.startsWith('55') && digits.length >= 12 && digits.length <= 13) {
    return {
      country: 'BR',
      nationalFormatted: formatWhatsappNational('BR', digits.slice(2)),
    }
  }
  if (digits.startsWith('34') && digits.length >= 11 && digits.length <= 12) {
    return {
      country: 'ES',
      nationalFormatted: formatWhatsappNational('ES', digits.slice(2)),
    }
  }
  if (digits.startsWith('54') && digits.length >= 12 && digits.length <= 15) {
    return {
      country: 'AR',
      nationalFormatted: formatWhatsappNational('AR', digits.slice(2)),
    }
  }
  // EUA: 1 + 10 dígitos NANP (área 2–9)
  if (/^1[2-9]\d{9}$/.test(digits)) {
    return {
      country: 'US',
      nationalFormatted: formatWhatsappNational('US', digits.slice(1)),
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
