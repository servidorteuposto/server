import { useCallback, useEffect, useMemo, useState } from 'react'
import type { MenuId } from '../config/menu'
import {
  countGestaoAvisosUrgent,
  loadGestaoAvisos,
  type GestaoAvisoItem,
  type GestaoAvisoSection,
} from '../lib/gestao-avisos'
import '../pages/RegulatoryDocumentsPage.css'
import './GestaoAvisosPanel.css'

type GestaoAvisosPanelProps = {
  open: boolean
  onClose: () => void
  onResolve: (menuId: MenuId) => void
  onCountsChange?: (urgentCount: number) => void
  /** Admin sem “entrar no posto” não tem contexto de posto no Supabase. */
  canLoadPostoAvisos?: boolean
  onOpenAdminAccounts?: () => void
}

const SECTION_META: Record<
  GestaoAvisoSection,
  { heading: string; hint: string; className: string }
> = {
  overdue: {
    heading: 'Atrasados',
    hint: 'Itens que já passaram do prazo ou estão vencidos.',
    className: 'gestao-avisos__section--overdue',
  },
  pending: {
    heading: 'Pendentes / nunca feitos',
    hint: 'Cadastros ou anexos que ainda não foram iniciados.',
    className: 'gestao-avisos__section--pending',
  },
  upcoming: {
    heading: 'Próximos dias',
    hint: 'Alertas preventivos antes do vencimento.',
    className: 'gestao-avisos__section--upcoming',
  },
}

const SECTION_ORDER: GestaoAvisoSection[] = ['overdue', 'upcoming', 'pending']

export default function GestaoAvisosPanel({
  open,
  onClose,
  onResolve,
  onCountsChange,
  canLoadPostoAvisos = true,
  onOpenAdminAccounts,
}: GestaoAvisosPanelProps) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [items, setItems] = useState<GestaoAvisoItem[]>([])

  const refresh = useCallback(async () => {
    if (!canLoadPostoAvisos) {
      setLoading(false)
      setError(null)
      setItems([])
      onCountsChange?.(0)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const loaded = await loadGestaoAvisos()
      setItems(loaded)
      onCountsChange?.(countGestaoAvisosUrgent(loaded))
    } catch {
      setError('Não foi possível carregar os avisos. Tente novamente em instantes.')
      setItems([])
      onCountsChange?.(0)
    } finally {
      setLoading(false)
    }
  }, [canLoadPostoAvisos, onCountsChange])

  useEffect(() => {
    if (!open) return
    void refresh()
  }, [open, refresh])

  const grouped = useMemo(() => {
    const map: Record<GestaoAvisoSection, GestaoAvisoItem[]> = {
      overdue: [],
      pending: [],
      upcoming: [],
    }
    for (const item of items) {
      map[item.section].push(item)
    }
    return map
  }, [items])

  if (!open) return null

  const total = items.length

  return (
    <div className="reg-doc-modal gestao-avisos" role="presentation" onClick={onClose}>
      <div
        className="reg-doc-modal__dialog gestao-avisos__dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="gestao-avisos-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="reg-doc-modal__header gestao-avisos__header">
          <div>
            <h2 id="gestao-avisos-title">Avisos gerais</h2>
          </div>
          <button
            type="button"
            className="reg-doc-modal__close"
            onClick={onClose}
            aria-label="Fechar"
          >
            ×
          </button>
        </header>

        {!canLoadPostoAvisos ? (
          <div className="gestao-avisos__status gestao-avisos__admin-hint">
            <p>
              Os avisos são do posto logado. Como administrador, use{' '}
              <strong>Contas dos Usuários</strong> e escolha <strong>Entrar no sistema</strong> do
              posto que deseja revisar — o botão continua nesta tela inicial.
            </p>
            {onOpenAdminAccounts ? (
              <button type="button" className="btn btn--primary" onClick={onOpenAdminAccounts}>
                Abrir Contas dos Usuários
              </button>
            ) : null}
          </div>
        ) : loading ? (
          <p className="gestao-avisos__status">Carregando avisos…</p>
        ) : error ? (
          <div className="gestao-avisos__status gestao-avisos__status--error">
            <p>{error}</p>
            <button type="button" className="btn btn--secondary" onClick={() => void refresh()}>
              Tentar novamente
            </button>
          </div>
        ) : total === 0 ? (
          <p className="gestao-avisos__empty">
            Nenhum aviso no momento. Continue mantendo documentos e rotinas em dia.
          </p>
        ) : (
          <div className="gestao-avisos__body">
            {SECTION_ORDER.map((section) => {
              const sectionItems = grouped[section]
              if (!sectionItems.length) return null
              const meta = SECTION_META[section]
              return (
                <section
                  key={section}
                  className={`gestao-avisos__section ${meta.className}`}
                  aria-label={meta.heading}
                >
                  <header className="gestao-avisos__section-head">
                    <h3>{meta.heading}</h3>
                    <span className="gestao-avisos__section-count">
                      {sectionItems.length}
                    </span>
                  </header>
                  <p className="gestao-avisos__section-hint">{meta.hint}</p>
                  <ul className="gestao-avisos__list">
                    {sectionItems.map((item) => (
                      <li key={item.id} className="gestao-avisos__item">
                        <div className="gestao-avisos__item-text">
                          <strong>{item.title}</strong>
                          <span>{item.detail}</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn--primary gestao-avisos__resolve"
                          onClick={() => onResolve(item.menuId)}
                        >
                          Resolver
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )
            })}
          </div>
        )}

        <footer className="reg-doc-modal__actions gestao-avisos__footer">
          <button type="button" className="btn btn--secondary" onClick={onClose}>
            Fechar
          </button>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => void refresh()}
            disabled={loading}
          >
            Atualizar lista
          </button>
        </footer>
      </div>
    </div>
  )
}