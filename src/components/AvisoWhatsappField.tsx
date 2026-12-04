import { WHATSAPP_COUNTRIES, type WhatsappCountryCode } from '../config/whatsapp-phone'
import {
  formatWhatsappNational,
  getWhatsappCountry,
  toWhatsappE164,
} from '../config/whatsapp-phone'

type AvisoWhatsappFieldProps = {
  label: string
  country: WhatsappCountryCode
  national: string
  disabled?: boolean
  onCountryChange: (country: WhatsappCountryCode) => void
  onNationalChange: (national: string) => void
}

export default function AvisoWhatsappField({
  label,
  country,
  national,
  disabled,
  onCountryChange,
  onNationalChange,
}: AvisoWhatsappFieldProps) {
  const cfg = getWhatsappCountry(country)

  return (
    <label className="reg-doc-form__field aviso-wa-field">
      <span>{label}</span>
      <div className="aviso-wa-field__row">
        <select
          className="aviso-wa-field__country"
          value={country}
          disabled={disabled}
          aria-label={`País do ${label}`}
          onChange={(event) => {
            const next = event.target.value as WhatsappCountryCode
            onCountryChange(next)
            onNationalChange(formatWhatsappNational(next, national))
          }}
        >
          {WHATSAPP_COUNTRIES.map((item) => (
            <option key={item.code} value={item.code}>
              {item.flag} {item.code} +{item.dial}
            </option>
          ))}
        </select>
        <span className="aviso-wa-field__prefix" aria-hidden="true">
          +{cfg.dial}
        </span>
        <input
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          className="aviso-wa-field__input"
          value={national}
          disabled={disabled}
          placeholder={cfg.placeholder}
          onChange={(event) =>
            onNationalChange(formatWhatsappNational(country, event.target.value))
          }
        />
      </div>
    </label>
  )
}

export function avisoWhatsappToStorage(country: WhatsappCountryCode, national: string) {
  return toWhatsappE164(country, national)
}
