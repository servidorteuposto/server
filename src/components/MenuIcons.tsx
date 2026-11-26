import type { ReactNode } from 'react'
import type { MenuId } from '../config/menu'

type IconProps = {
  className?: string
}

function IconBase({ className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className}
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

const icons: Record<MenuId, (props: IconProps) => ReactNode> = {
  'documentos-regulatorios': ({ className }) => (
    <IconBase className={className}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="8" y1="13" x2="16" y2="13" />
      <line x1="8" y1="17" x2="13" y2="17" />
    </IconBase>
  ),
  'seguranca-trabalho': ({ className }) => (
    <IconBase className={className}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </IconBase>
  ),
  'analises-combustiveis': ({ className }) => (
    <IconBase className={className}>
      <path d="M10 2v7.5L4.5 14A6 6 0 1 0 14 4.5" />
      <path d="M8.5 2h3" />
      <path d="M7 16h1" />
    </IconBase>
  ),
  'equipamentos-obrigatorios': ({ className }) => (
    <IconBase className={className}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </IconBase>
  ),
  'verificacao-metrologica-bicos': ({ className }) => (
    <IconBase className={className}>
      <path d="M12 2v4" />
      <path d="M12 18v4" />
      <path d="M4.93 4.93l2.83 2.83" />
      <path d="M16.24 16.24l2.83 2.83" />
      <path d="M2 12h4" />
      <path d="M18 12h4" />
      <path d="M4.93 19.07l2.83-2.83" />
      <path d="M16.24 7.76l2.83-2.83" />
    </IconBase>
  ),
  'relatorios-drenagens-diesel': ({ className }) => (
    <IconBase className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 8h10" />
      <path d="M7 12h10" />
      <path d="M7 16h6" />
    </IconBase>
  ),
  'central-residuos': ({ className }) => (
    <IconBase className={className}>
      <path d="M3 7h18" />
      <path d="M6 7V5h12v2" />
      <path d="M5 7l1.2 13h11.6L19 7" />
      <path d="M10 11v5" />
      <path d="M14 11v5" />
      <circle cx="12" cy="18.5" r="0.8" />
    </IconBase>
  ),
  'inspecao-compressor': ({ className }) => (
    <IconBase className={className}>
      <rect x="4" y="8" width="16" height="10" rx="2" />
      <path d="M8 8V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M9 13h6" />
      <path d="M12 11v4" />
    </IconBase>
  ),
  'vistoria-caixa-separadora': ({ className }) => (
    <IconBase className={className}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M7 10h10" />
      <path d="M7 14h6" />
      <path d="M12 5v4" />
    </IconBase>
  ),
  'placas-obrigatorias': ({ className }) => (
    <IconBase className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 8h10" />
      <path d="M7 12h10" />
      <path d="M7 16h6" />
      <circle cx="17" cy="16" r="1.2" />
    </IconBase>
  ),
  'manutencao-bombas': ({ className }) => (
    <IconBase className={className}>
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </IconBase>
  ),
  'recolhimento-residuos': ({ className }) => (
    <IconBase className={className}>
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M19 6l-1 14H6L5 6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </IconBase>
  ),
  'cadastro-direto': ({ className }) => (
    <IconBase className={className}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M19 8v6" />
      <path d="M22 11h-6" />
    </IconBase>
  ),
  suporte: ({ className }) => (
    <IconBase className={className}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </IconBase>
  ),
  'painel-suporte': ({ className }) => (
    <IconBase className={className}>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      <path d="M8 7h8" />
      <path d="M8 11h8" />
      <path d="M8 15h5" />
    </IconBase>
  ),
  'contas-usuarios': ({ className }) => (
    <IconBase className={className}>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </IconBase>
  ),
  gerenciamento: ({ className }) => (
    <IconBase className={className}>
      <path d="M3 3v18h18" />
      <path d="M7 14l4-4 4 3 5-6" />
    </IconBase>
  ),
  'raqs-lancados': ({ className }) => (
    <IconBase className={className}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M8 13h8" />
      <path d="M8 17h5" />
    </IconBase>
  ),
  'metrologias-lancadas': ({ className }) => (
    <IconBase className={className}>
      <path d="M12 2v4" />
      <path d="M12 18v4" />
      <path d="M4.93 4.93l2.83 2.83" />
      <path d="M16.24 16.24l2.83 2.83" />
      <path d="M2 12h4" />
      <path d="M18 12h4" />
      <path d="M4.93 19.07l2.83-2.83" />
      <path d="M16.24 7.76l2.83-2.83" />
    </IconBase>
  ),
  'drenagens-lancadas': ({ className }) => (
    <IconBase className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 8h10" />
      <path d="M7 12h10" />
      <path d="M7 16h6" />
    </IconBase>
  ),
  configuracoes: ({ className }) => (
    <IconBase className={className}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
    </IconBase>
  ),
}

export function MenuIcon({ id, className }: { id: MenuId; className?: string }) {
  const Icon = icons[id]
  if (!Icon) return null
  return Icon({ className })
}
