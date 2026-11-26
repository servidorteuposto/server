/**
 * Nomes e variáveis dos modelos Meta (Utilidade / pt_BR) — params NOMEADOS.
 * Alinhado aos modelos ativos na WABA (prints ago/2026).
 */

import { sanitizeWaParam, type NamedBodyParam } from './meta-whatsapp.ts'
import {
  alcoholKindForProductKey,
  alcoholWhatsAppTeorValue,
  alcoholWhatsAppTipoLabel,
} from './fuel-alcohol.ts'
import { formatFuelAspecto } from './fuel-aspecto.ts'

export const WA_LANG = 'pt_BR'

/** Modelos do painel Gerenciamento (admin). */
export const ADMIN_TEMPLATES = {
  db: 'aviso_admin_db',
  r2: 'aviso_admin_r2',
  resend: 'aviso_admin_resend',
  dominio: 'aviso_admin_dominio',
} as const

/** Modelos enviados aos postos. */
export const POSTO_TEMPLATES = {
  bloqueio: 'aviso_bloqueio',
  raq: 'aviso_raq1',
  assinatura7d: 'aviso_assinatura_7d',
  assinatura2d: 'aviso_assinatura_2d',
  assinaturaVencida: 'aviso_assinatura_vencida',
  drenagem: 'aviso_drenagem_diesel',
  metrologia: 'aviso_metrologia',
  caixaSeparadora: 'aviso_caixa_separadora',
  compressor: 'aviso_compressor',
  centralResiduos: 'central_residuos',
  raqFora: 'aviso_raq_fora',
  metrologiaFora: 'aviso_metrologia_fora',
  fechado: 'aviso_fechado',
  tecnico: 'aviso_tecnico',
  geralMetrologia: 'geral_metrologia',
  docPrazo: 'aviso_doc_prazo',
  docVencido: 'aviso_doc_vencido',
  laudosEngenharia: 'aviso_laudos_de_engenharia_e_saude_ocupacional',
  cursosFuncionarios: 'aviso_treinamentos',
} as const

export type TemplatePayload = {
  name: string
  language: string
  bodyParams: NamedBodyParam[]
  /** Resumo legível para log / coluna message da fila. */
  summary: string
}

function p(name: string, text: string | null | undefined): NamedBodyParam {
  return { name, text: sanitizeWaParam(text) }
}

function formatCnpj(value: string | null | undefined) {
  const digits = String(value ?? '').replace(/\D/g, '')
  if (digits.length !== 14) return (value ?? '').trim() || 'nao informado'
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`
}

function formatDateKeyPtBr(dateKey: string) {
  const [year, month, day] = dateKey.slice(0, 10).split('-')
  if (!year || !month || !day) return dateKey
  return `${day}/${month}/${year}`
}

function formatEndereco(value: string | null | undefined) {
  return sanitizeWaParam(value, 'nao informado')
}

function formatGbAmount(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0'
  const gb = bytes / (1024 * 1024 * 1024)
  if (gb >= 10) return String(Math.round(gb))
  if (gb >= 1) return gb.toFixed(1).replace('.', ',')
  if (gb <= 0) return '0'
  return gb.toFixed(2).replace('.', ',')
}

/** aviso_admin_db / aviso_admin_r2: {{porcentagem}} {{um}} {{dois}} — o modelo já traz o sufixo GB. */
export function adminDbOrR2Template(
  kind: 'db' | 'r2',
  pct: number,
  usedBytes: number,
  quotaBytes: number,
): TemplatePayload {
  const name = kind === 'db' ? ADMIN_TEMPLATES.db : ADMIN_TEMPLATES.r2
  const pctStr = String(pct)
  const used = formatGbAmount(usedBytes)
  const quota = formatGbAmount(quotaBytes)
  return {
    name,
    language: WA_LANG,
    bodyParams: [p('porcentagem', pctStr), p('um', used), p('dois', quota)],
    summary: `${name}: ${pctStr}% · ${used} GB / ${quota} GB`,
  }
}

/** aviso_admin_resend: {{um}} {{dois}} {{tres}} {{quatro}} */
export function adminResendTemplate(
  periodLabel: 'diaria' | 'mensal',
  used: number,
  quota: number,
): TemplatePayload {
  const left = Math.max(0, quota - used)
  const period = periodLabel === 'diaria' ? 'diaria' : 'mensal'
  return {
    name: ADMIN_TEMPLATES.resend,
    language: WA_LANG,
    bodyParams: [
      p('um', period),
      p('dois', String(used)),
      p('tres', String(quota)),
      p('quatro', String(left)),
    ],
    summary: `aviso_admin_resend: ${period} ${used}/${quota} (restam ${left})`,
  }
}

/** aviso_admin_dominio: {{x}} {{y}} */
export function adminDominioTemplate(daysLeft: number, expiresOn: string): TemplatePayload {
  const days = String(Math.max(0, daysLeft))
  const when = formatDateKeyPtBr(expiresOn)
  return {
    name: ADMIN_TEMPLATES.dominio,
    language: WA_LANG,
    bodyParams: [p('x', days), p('y', when)],
    summary: `aviso_admin_dominio: ${days} dia(s) · ${when}`,
  }
}

/** aviso_bloqueio: {{razao}} {{cnpj}} {{endereco}} */
export function bloqueioTemplate(
  postoNome: string,
  cnpj: string | null | undefined,
  endereco?: string | null,
): TemplatePayload {
  const razao = postoNome.trim() || 'Posto'
  const cnpjFmt = formatCnpj(cnpj)
  return {
    name: POSTO_TEMPLATES.bloqueio,
    language: WA_LANG,
    bodyParams: [p('razao', razao), p('cnpj', cnpjFmt), p('endereco', formatEndereco(endereco))],
    summary: `aviso_bloqueio: ${razao} · ${cnpjFmt}`,
  }
}

/** aviso_raq1: {{razao}} {{cnpj}} {{endereco}} — periódico a cada 7 dias */
export function raqTemplate(input: {
  nome: string
  cnpj: string | null | undefined
  endereco?: string | null
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  const cnpjFmt = formatCnpj(input.cnpj)
  return {
    name: POSTO_TEMPLATES.raq,
    language: WA_LANG,
    bodyParams: [
      p('razao', razao),
      p('cnpj', cnpjFmt),
      p('endereco', formatEndereco(input.endereco)),
    ],
    summary: `aviso_raq1: ${razao}`,
  }
}

/** aviso_assinatura_vencida: {{razao}} {{cnpj}} {{endereco}} — acesso finalizado / renovar plano */
export function assinaturaVencidaTemplate(input: {
  nome: string
  cnpj: string | null | undefined
  endereco?: string | null
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  const cnpjFmt = formatCnpj(input.cnpj)
  return {
    name: POSTO_TEMPLATES.assinaturaVencida,
    language: WA_LANG,
    bodyParams: [
      p('razao', razao),
      p('cnpj', cnpjFmt),
      p('endereco', formatEndereco(input.endereco)),
    ],
    summary: `aviso_assinatura_vencida: ${razao}`,
  }
}

/** aviso_assinatura_7d / 2d: {{razao}} {{cnpj}} {{endereco}} (dias fixos no texto do modelo) */
export function assinaturaTemplate(input: {
  nome: string
  cnpj: string | null | undefined
  endereco?: string | null
  daysLeft: number
  endsKey: string
}): TemplatePayload {
  const name =
    input.daysLeft <= 2 ? POSTO_TEMPLATES.assinatura2d : POSTO_TEMPLATES.assinatura7d
  const razao = input.nome.trim() || 'Posto'
  const cnpjFmt = formatCnpj(input.cnpj)
  return {
    name,
    language: WA_LANG,
    bodyParams: [
      p('razao', razao),
      p('cnpj', cnpjFmt),
      p('endereco', formatEndereco(input.endereco)),
    ],
    summary: `${name}: ${razao} · ${input.daysLeft}d · ${formatDateKeyPtBr(input.endsKey)}`,
  }
}

/**
 * aviso_laudos_de_engenharia_e_saude_ocupacional:
 * {{doc}} {{x}} {{razao}} {{cnpj}} {{endereco}}
 */
export function laudosEngenhariaTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  docTitle: string
  expiresKey: string
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  const cnpjFmt = formatCnpj(input.cnpj)
  const doc = input.docTitle.trim() || 'Documento'
  const when = formatDateKeyPtBr(input.expiresKey)
  return {
    name: POSTO_TEMPLATES.laudosEngenharia,
    language: WA_LANG,
    bodyParams: [
      p('doc', doc),
      p('x', when),
      p('razao', razao),
      p('cnpj', cnpjFmt),
      p('endereco', formatEndereco(input.endereco)),
    ],
    summary: `${POSTO_TEMPLATES.laudosEngenharia}: ${doc} · ${when}`,
  }
}

/**
 * aviso_treinamentos:
 * {{func}} {{tre}} {{dia}} {{razao}} {{cnpj}} {{endereco}}
 */
export function cursosFuncionariosTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  curso: string
  funcionario: string
  expiresKey: string
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  const when = formatDateKeyPtBr(input.expiresKey)
  return {
    name: POSTO_TEMPLATES.cursosFuncionarios,
    language: WA_LANG,
    bodyParams: [
      p('func', input.funcionario),
      p('tre', input.curso),
      p('dia', when),
      p('razao', razao),
      p('cnpj', formatCnpj(input.cnpj)),
      p('endereco', formatEndereco(input.endereco)),
    ],
    summary: `${POSTO_TEMPLATES.cursosFuncionarios}: ${input.curso} · ${input.funcionario} · ${when}`,
  }
}

/**
 * aviso_doc_prazo: {{razao}} {{cnpj}} {{endereco}} {{documento}} {{dias}}
 * aviso_doc_vencido: {{razao}} {{cnpj}} {{endereco}} {{documento}}
 */
export function docTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  docTitle: string
  daysLeft: number
  expiresKey: string
}): TemplatePayload {
  const expired = input.daysLeft <= 0
  const name = expired ? POSTO_TEMPLATES.docVencido : POSTO_TEMPLATES.docPrazo
  const razao = input.nome.trim() || 'Posto'
  const cnpjFmt = formatCnpj(input.cnpj)
  const doc = input.docTitle.trim() || 'Documento'
  const days = String(Math.max(0, input.daysLeft))
  const bodyParams: NamedBodyParam[] = [
    p('razao', razao),
    p('cnpj', cnpjFmt),
    p('endereco', formatEndereco(input.endereco)),
    p('documento', doc),
  ]
  if (!expired) bodyParams.push(p('dias', days))
  return {
    name,
    language: WA_LANG,
    bodyParams,
    summary: `${name}: ${doc} · ${days}d · ${formatDateKeyPtBr(input.expiresKey)}`,
  }
}

/** aviso_metrologia: {{razao}} {{cnpj}} {{endereco}} */
export function metrologiaTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  dueKey: string
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  return {
    name: POSTO_TEMPLATES.metrologia,
    language: WA_LANG,
    bodyParams: [
      p('razao', razao),
      p('cnpj', formatCnpj(input.cnpj)),
      p('endereco', formatEndereco(input.endereco)),
    ],
    summary: `aviso_metrologia: ${razao} · ${formatDateKeyPtBr(input.dueKey)}`,
  }
}

/** aviso_caixa_separadora: {{razao}} {{cnpj}} {{end}} */
export function caixaSeparadoraTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  dueKey: string
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  return {
    name: POSTO_TEMPLATES.caixaSeparadora,
    language: WA_LANG,
    bodyParams: [
      p('razao', razao),
      p('cnpj', formatCnpj(input.cnpj)),
      p('end', formatEndereco(input.endereco)),
    ],
    summary: `aviso_caixa_separadora: ${razao} · ${formatDateKeyPtBr(input.dueKey)}`,
  }
}

/** aviso_compressor: {{razao}} {{cnpj}} {{end}} */
export function compressorTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  dueKey: string
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  return {
    name: POSTO_TEMPLATES.compressor,
    language: WA_LANG,
    bodyParams: [
      p('razao', razao),
      p('cnpj', formatCnpj(input.cnpj)),
      p('end', formatEndereco(input.endereco)),
    ],
    summary: `aviso_compressor: ${razao} · ${formatDateKeyPtBr(input.dueKey)}`,
  }
}

/** central_residuos: {{razao}} {{cnpj}} {{end}} */
export function centralResiduosTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  dueKey: string
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  return {
    name: POSTO_TEMPLATES.centralResiduos,
    language: WA_LANG,
    bodyParams: [
      p('razao', razao),
      p('cnpj', formatCnpj(input.cnpj)),
      p('end', formatEndereco(input.endereco)),
    ],
    summary: `central_residuos: ${razao} · ${formatDateKeyPtBr(input.dueKey)}`,
  }
}

const RAQ_FUEL_LABELS: Record<string, string> = {
  'gasolina-comum': 'Gasolina Comum',
  'gasolina-aditivada': 'Gasolina Aditivada',
  'gasolina-premium': 'Gasolina Premium',
  'etanol-comum': 'Etanol Comum',
  'etanol-aditivado': 'Etanol Aditivado',
  'etanol-premium': 'Etanol Premium',
  'diesel-s10-comum': 'Diesel S-10 Comum',
  'diesel-s10-aditivado': 'Diesel S-10 Aditivado',
  'diesel-s500-comum': 'Diesel S-500 Comum',
  'diesel-s500-aditivado': 'Diesel S-500 Aditivado',
  gnv: 'Gás Natural Veicular',
}

export function raqFuelLabel(key: string) {
  return RAQ_FUEL_LABELS[key] ?? key
}

export type RaqOutOfSpecItem = {
  product_key: string
  aspecto?: string | null
  cor?: string | null
  temperatura_observada?: string | null
  massa_especifica_observada?: string | null
  massa_especifica_convertida?: string | null
  teor_alcool_gasolina?: string | null
}

/**
 * aviso_raq_fora — 12 variáveis nomeadas do modelo na WABA:
 * {{combustivel}} {{data}} {{razao}} {{cnpj}} {{endereco}}
 * {{aspecto}} {{cor}} {{tempo}} {{massa}} {{massac}} {{tipo}} {{teor}}
 */
export function raqForaTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  data: string
  item: RaqOutOfSpecItem
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  const combustivel = raqFuelLabel(input.item.product_key)
    .toUpperCase()
    .replace(/S-10/g, 'S10')
    .replace(/S-500/g, 'S500')
  const alcoholKind = alcoholKindForProductKey(input.item.product_key)
  return {
    name: POSTO_TEMPLATES.raqFora,
    language: WA_LANG,
    bodyParams: [
      p('combustivel', combustivel),
      p('data', input.data),
      p('razao', razao),
      p('cnpj', formatCnpj(input.cnpj)),
      p('endereco', formatEndereco(input.endereco)),
      p('aspecto', formatFuelAspecto(input.item.aspecto)),
      p('cor', input.item.cor),
      p('tempo', input.item.temperatura_observada),
      p('massa', input.item.massa_especifica_observada),
      p('massac', input.item.massa_especifica_convertida),
      p('tipo', alcoholWhatsAppTipoLabel(alcoholKind)),
      p('teor', alcoholWhatsAppTeorValue(input.item.teor_alcool_gasolina, alcoholKind)),
    ],
    summary: `aviso_raq_fora: ${razao} · ${combustivel}`,
  }
}

export type MetrologyOutOfSpecItem = {
  nozzle_number: number
  fuel_product_key: string
  fuel_other_label?: string | null
  item_status?: string
  volumetry_min?: number | null
  volumetry_max?: number | null
  flow_min_liters?: number | null
  flow_max_liters?: number | null
  seals_ok?: boolean | null
  leakage?: boolean | null
  hose_ok?: boolean | null
  display_burned?: boolean | null
  nozzle_ok?: boolean | null
}

function metrologySealsLabel(value: boolean | null | undefined) {
  if (value === false) return 'FALTANDO'
  if (value === true) return 'OK'
  return '-'
}

function metrologyLeakageLabel(value: boolean | null | undefined) {
  if (value === true) return 'POSSUI'
  if (value === false) return 'NAO POSSUI'
  return '-'
}

function metrologyHoseLabel(value: boolean | null | undefined) {
  if (value === false) return 'DANIFICADA'
  if (value === true) return 'OK'
  return '-'
}

function metrologyDisplayLabel(value: boolean | null | undefined) {
  if (value === true) return 'QUEIMADO'
  if (value === false) return 'OK'
  return '-'
}

function metrologyFuelLabel(key: string, otherLabel?: string | null) {
  if (key === 'outro') return otherLabel?.trim() || 'Outro'
  if (key === 'manutencao') return 'Bico em manutenção'
  return raqFuelLabel(key)
}

function formatNozzleNumberWa(nozzleNumber: number) {
  return String(nozzleNumber)
}

function formatVolumetryWa(value: number | null | undefined) {
  if (value == null || !Number.isFinite(Number(value))) return '-'
  const n = Number(value)
  return n > 0 ? `+${n}` : String(n)
}

function formatLitersWa(value: number | null | undefined) {
  if (value == null || !Number.isFinite(Number(value))) return '-'
  const n = Number(value)
  const formatted = Number.isInteger(n) ? String(n) : String(n).replace('.', ',')
  return `${formatted} L`
}

/**
 * aviso_metrologia_fora — 13 variáveis nomeadas do modelo na WABA:
 * {{number}} {{data}} {{razao}} {{cnpj}} {{endereco}}
 * {{volmin}} {{vazaomin}} {{volmax}} {{vazaomax}}
 * {{lacre}} {{vaz}} {{mang}} {{display}}
 */
export function metrologiaForaTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  data: string
  item: MetrologyOutOfSpecItem
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  const fuel = metrologyFuelLabel(input.item.fuel_product_key, input.item.fuel_other_label)
    .toUpperCase()
    .replace(/S-10/g, 'S10')
    .replace(/S-500/g, 'S500')
  const number = formatNozzleNumberWa(input.item.nozzle_number)
  return {
    name: POSTO_TEMPLATES.metrologiaFora,
    language: WA_LANG,
    bodyParams: [
      p('number', number),
      p('data', input.data),
      p('razao', razao),
      p('cnpj', formatCnpj(input.cnpj)),
      p('endereco', formatEndereco(input.endereco)),
      p('volmin', formatVolumetryWa(input.item.volumetry_min)),
      p('vazaomin', formatLitersWa(input.item.flow_min_liters)),
      p('volmax', formatVolumetryWa(input.item.volumetry_max)),
      p('vazaomax', formatLitersWa(input.item.flow_max_liters)),
      p('lacre', metrologySealsLabel(input.item.seals_ok)),
      p('vaz', metrologyLeakageLabel(input.item.leakage)),
      p('mang', metrologyHoseLabel(input.item.hose_ok)),
      p('display', metrologyDisplayLabel(input.item.display_burned)),
    ],
    summary: `aviso_metrologia_fora: ${razao} · ${fuel} · BICO ${number}`,
  }
}

type MetrologyVolumetryAlertItem = {
  nozzle_number: number
  volumetry_min?: number | null
  volumetry_max?: number | null
}

function metrologyVolumetryAlertParams(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  item: MetrologyVolumetryAlertItem
}) {
  const razao = input.nome.trim() || 'Posto'
  const bico = formatNozzleNumberWa(input.item.nozzle_number)
  const volmin = formatVolumetryWa(input.item.volumetry_min)
  const volmax = formatVolumetryWa(input.item.volumetry_max)
  return {
    razao,
    bico,
    volmin,
    volmax,
    bodyParams: [
      p('bico', bico),
      p('volmin', volmin),
      p('volmax', volmax),
      p('razao', razao),
      p('cnpj', formatCnpj(input.cnpj)),
      p('end', formatEndereco(input.endereco)),
    ],
  }
}

/**
 * aviso_fechado — volumetria em ±100 (Portaria 227/2022).
 * Variáveis: {{bico}} {{volmin}} {{volmax}} {{razao}} {{cnpj}} {{end}}
 */
export function avisoFechadoTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  item: MetrologyVolumetryAlertItem
}): TemplatePayload {
  const params = metrologyVolumetryAlertParams(input)
  return {
    name: POSTO_TEMPLATES.fechado,
    language: WA_LANG,
    bodyParams: params.bodyParams,
    summary: `aviso_fechado: ${params.razao} · BICO ${params.bico} · ${params.volmin}/${params.volmax}`,
  }
}

/**
 * aviso_tecnico — 6 variáveis nomeadas do modelo na WABA:
 * {{bico}} {{volmin}} {{volmax}} {{razao}} {{cnpj}} {{end}}
 */
export function avisoTecnicoTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  item: MetrologyVolumetryAlertItem
}): TemplatePayload {
  const params = metrologyVolumetryAlertParams(input)
  return {
    name: POSTO_TEMPLATES.tecnico,
    language: WA_LANG,
    bodyParams: params.bodyParams,
    summary: `aviso_tecnico: ${params.razao} · BICO ${params.bico} · ${params.volmin}/${params.volmax}`,
  }
}

const FLOW_MIN_LITERS_LIMIT = 5
const FLOW_MAX_LITERS_REQUIRED = 5

/**
 * Motivos curtos para {{erro}} do geral_metrologia (um texto por bico).
 * Só erros operacionais — volumetria ±80/±100 fica em aviso_tecnico / aviso_fechado.
 */
export function metrologyGeralErrorLabels(item: MetrologyOutOfSpecItem): string[] {
  const errors: string[] = []
  const flowMin = Number(item.flow_min_liters)
  const flowMax = Number(item.flow_max_liters)
  if (Number.isFinite(flowMin) && flowMin < FLOW_MIN_LITERS_LIMIT) {
    errors.push('Vazão mínima insuficiente')
  }
  if (Number.isFinite(flowMax) && flowMax < FLOW_MAX_LITERS_REQUIRED) {
    errors.push('Vazão máxima insuficiente')
  }
  if (item.seals_ok === false) errors.push('Lacres não OK')
  if (item.leakage === true) errors.push('Vazamento de Bomba')
  if (item.hose_ok === false) errors.push('Mangueira não OK')
  if (item.display_burned === true) errors.push('Display queimado')
  if (item.nozzle_ok === false) errors.push('Bico não está de acordo')

  return errors
}

/**
 * geral_metrologia — 5 variáveis nomeadas do modelo na WABA:
 * {{bico}} {{erro}} {{razao}} {{cnpj}} {{end}}
 */
export function geralMetrologiaTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  nozzleNumber: number
  erro: string
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  const bico = formatNozzleNumberWa(input.nozzleNumber)
  const erro = sanitizeWaParam(input.erro, 'Reprovado')
  return {
    name: POSTO_TEMPLATES.geralMetrologia,
    language: WA_LANG,
    bodyParams: [
      p('bico', bico),
      p('erro', erro),
      p('razao', razao),
      p('cnpj', formatCnpj(input.cnpj)),
      p('end', formatEndereco(input.endereco)),
    ],
    summary: `geral_metrologia: ${razao} · BICO ${bico} · ${erro}`,
  }
}

/** aviso_drenagem_diesel: {{razao}} {{cnpj}} {{endereco}} {{tanque}} */
export function drenagemTemplate(input: {
  nome: string
  cnpj?: string | null
  endereco?: string | null
  tankName: string
  dueKey: string
}): TemplatePayload {
  const razao = input.nome.trim() || 'Posto'
  const tank = input.tankName.trim() || 'Tanque'
  return {
    name: POSTO_TEMPLATES.drenagem,
    language: WA_LANG,
    bodyParams: [
      p('razao', razao),
      p('cnpj', formatCnpj(input.cnpj)),
      p('endereco', formatEndereco(input.endereco)),
      p('tanque', tank),
    ],
    summary: `aviso_drenagem_diesel: ${tank} · ${formatDateKeyPtBr(input.dueKey)}`,
  }
}
