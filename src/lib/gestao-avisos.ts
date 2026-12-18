import type { MenuId } from '../config/menu'
import {
  formatDatePtBr,
  getDocumentExpiryStatus,
  REGULATORY_DOCUMENT_TEMPLATES,
} from '../config/regulatory-documents'
import {
  FUEL_PRODUCT_LABELS,
  FUEL_PRODUCTS,
  type FuelProductKey,
} from '../config/fuel-analyses'
import {
  MANDATORY_EQUIPMENT_TEMPLATES,
} from '../config/mandatory-equipments'
import { STANDARD_PLATE_TEMPLATES } from '../config/mandatory-plates'
import { buildEnderecoCompleto } from '../config/posto-settings'
import {
  TRAINING_TYPE_LABELS,
  WORK_SAFETY_DOCUMENT_TEMPLATES,
  type TrainingType,
} from '../config/work-safety'
import {
  addDaysToDateKey,
  buildTankDrainageSchedules,
  formatDateKeyPtBr,
  toSaoPauloDateKey,
} from '../config/diesel-drainages'
import { WASTE_CENTER_INTERVAL_DAYS } from '../config/waste-center-inspection'
import {
  ensureStandardDieselTanks,
  listDieselDrainageReports,
} from './diesel-drainages'
import {
  evaluateEquipmentCompliance,
  listMandatoryEquipments,
} from './mandatory-equipments'
import {
  getFuelProductSettings,
  listFuelAnalysisReports,
  productKeysFromReport,
  type FuelAnalysisReport,
} from './fuel-analyses'
import { listMandatoryPlates } from './mandatory-plates'
import { getMyPostoSettings } from './posto-profile'
import { listEmployeesWithTrainings } from './work-safety-employees'
import { listNozzleMetrologyVerifications } from './nozzle-metrology'
import { listCompressorInspections } from './compressor-inspection'
import { listSeparatorBoxInspections } from './separator-box-inspection'
import { listWasteCenterInspections } from './waste-center-inspection'
import { getMyPostoId, listRegulatoryDocuments } from './regulatory-documents'
import { listWorkSafetyDocuments } from './work-safety-documents'

/** Alinhado ao cron `operational-reminders`. */
const METROLOGY_INTERVAL_DAYS = 15
const SEPARATOR_BOX_INTERVAL_DAYS = 15
const COMPRESSOR_INTERVAL_DAYS = 7
const RAQ_INTERVAL_DAYS = 7

/** Mesmos marcos do cron para cursos (dias antes do vencimento). */
const TRAINING_UPCOMING_MILESTONE_DAYS = [30, 15, 7, 1] as const

export type GestaoAvisoSection = 'overdue' | 'pending' | 'upcoming'

export type GestaoAvisoItem = {
  id: string
  section: GestaoAvisoSection
  title: string
  detail: string
  menuId: MenuId
  sortOrder: number
}

function daysBetweenKeys(fromKey: string, toKey: string) {
  const [y1, m1, d1] = fromKey.split('-').map(Number)
  const [y2, m2, d2] = toKey.split('-').map(Number)
  const a = Date.UTC(y1, m1 - 1, d1)
  const b = Date.UTC(y2, m2 - 1, d2)
  return Math.round((b - a) / 86_400_000)
}

function todayKey() {
  return toSaoPauloDateKey(new Date()) ?? new Date().toISOString().slice(0, 10)
}

function sectionSortWeight(section: GestaoAvisoSection) {
  if (section === 'overdue') return 0
  if (section === 'upcoming') return 1
  return 2
}

function makeItem(
  partial: Omit<GestaoAvisoItem, 'sortOrder'>,
): GestaoAvisoItem {
  return {
    ...partial,
    sortOrder: sectionSortWeight(partial.section),
  }
}

function bucketFromPeriodicLastAt(
  lastAt: string | null | undefined,
  intervalDays: number,
  labels: {
    pending: string
    overdue: (dueKey: string) => string
    dueToday: string
    upcoming: (daysLeft: number, dueKey: string) => string
  },
  upcomingLeadDays = 3,
): { section: GestaoAvisoSection; detail: string } | null {
  if (!lastAt) {
    return { section: 'pending', detail: labels.pending }
  }

  const lastKey = toSaoPauloDateKey(lastAt)
  if (!lastKey) return null

  const today = todayKey()
  const dueKey = addDaysToDateKey(lastKey, intervalDays)
  const daysUntilDue = daysBetweenKeys(today, dueKey)

  if (daysUntilDue < 0) {
    return { section: 'overdue', detail: labels.overdue(dueKey) }
  }
  if (daysUntilDue === 0) {
    return { section: 'overdue', detail: labels.dueToday }
  }
  if (daysUntilDue <= upcomingLeadDays) {
    return {
      section: 'upcoming',
      detail: labels.upcoming(daysUntilDue, dueKey),
    }
  }
  return null
}

function bucketFromExpiryDate(
  expiresAt: string | null | undefined,
): { section: GestaoAvisoSection; detail: string } | null {
  if (!expiresAt) return null
  const expiry = getDocumentExpiryStatus(expiresAt)
  if (expiry === 'expired') {
    return {
      section: 'overdue',
      detail: `Vencido em ${formatDatePtBr(expiresAt)}.`,
    }
  }
  if (expiry === 'expiring_soon') {
    return {
      section: 'upcoming',
      detail: `Vence em ${formatDatePtBr(expiresAt)} (próximos 30 dias).`,
    }
  }
  const expiryKey = toSaoPauloDateKey(expiresAt) ?? expiresAt.slice(0, 10)
  const daysLeft = daysBetweenKeys(todayKey(), expiryKey)
  if ((TRAINING_UPCOMING_MILESTONE_DAYS as readonly number[]).includes(daysLeft)) {
    return {
      section: 'upcoming',
      detail:
        daysLeft === 1
          ? `Vence amanhã (${formatDatePtBr(expiresAt)}).`
          : `Vence em ${daysLeft} dias (${formatDatePtBr(expiresAt)}).`,
    }
  }
  return null
}

function lastRaqSubmittedAtByProduct(reports: FuelAnalysisReport[]) {
  const map = new Map<FuelProductKey, string>()
  for (const report of reports) {
    for (const key of productKeysFromReport(report)) {
      if (!map.has(key)) map.set(key, report.submitted_at)
    }
  }
  return map
}

function trackedFuelProducts(configured: FuelProductKey[]) {
  if (configured.length) {
    return configured.filter((key) => key !== 'gnv')
  }
  return FUEL_PRODUCTS.map((product) => product.key)
}

function hasAnyAvisoWhatsapp(profile: {
  aviso_whatsapp_1: string | null
  aviso_whatsapp_2: string | null
  aviso_whatsapp_3: string | null
  aviso_whatsapp_4: string | null
  aviso_whatsapp_5: string | null
}) {
  return [
    profile.aviso_whatsapp_1,
    profile.aviso_whatsapp_2,
    profile.aviso_whatsapp_3,
    profile.aviso_whatsapp_4,
    profile.aviso_whatsapp_5,
  ].some((value) => Boolean(value?.trim()))
}

export async function loadGestaoAvisos(): Promise<GestaoAvisoItem[]> {
  const postoId = await getMyPostoId()

  const [
    regulatoryDocs,
    workSafetyDocs,
    tanks,
    drainageReports,
    separatorInspections,
    compressorInspections,
    wasteInspections,
    metrologyVerifications,
    fuelReports,
    equipments,
    plates,
    employees,
    postoSettings,
    fuelProductSettings,
  ] = await Promise.all([
    listRegulatoryDocuments(postoId),
    listWorkSafetyDocuments(postoId),
    ensureStandardDieselTanks(postoId),
    listDieselDrainageReports(postoId),
    listSeparatorBoxInspections(postoId),
    listCompressorInspections(postoId),
    listWasteCenterInspections(postoId),
    listNozzleMetrologyVerifications(postoId),
    listFuelAnalysisReports(postoId),
    listMandatoryEquipments(postoId),
    listMandatoryPlates(postoId),
    listEmployeesWithTrainings(postoId),
    getMyPostoSettings(),
    getFuelProductSettings(postoId),
  ])

  const items: GestaoAvisoItem[] = []

  for (const template of REGULATORY_DOCUMENT_TEMPLATES) {
    const doc = regulatoryDocs.find((row) => row.template_key === template.key)
    if (!doc) {
      items.push(
        makeItem({
          id: `reg-pending-${template.key}`,
          section: 'pending',
          title: template.title,
          detail: 'Documento regulatório ainda não anexado.',
          menuId: 'documentos-regulatorios',
        }),
      )
      continue
    }
    if (!doc.expires_at) continue
    const expiry = getDocumentExpiryStatus(doc.expires_at)
    if (expiry === 'expired') {
      items.push(
        makeItem({
          id: `reg-expired-${template.key}`,
          section: 'overdue',
          title: template.title,
          detail: `Documento vencido em ${formatDatePtBr(doc.expires_at)}.`,
          menuId: 'documentos-regulatorios',
        }),
      )
    } else if (expiry === 'expiring_soon') {
      items.push(
        makeItem({
          id: `reg-soon-${template.key}`,
          section: 'upcoming',
          title: template.title,
          detail: `Vencimento em ${formatDatePtBr(doc.expires_at)} (próximos 30 dias).`,
          menuId: 'documentos-regulatorios',
        }),
      )
    }
  }

  for (const template of WORK_SAFETY_DOCUMENT_TEMPLATES) {
    const doc = workSafetyDocs.find((row) => row.template_key === template.key)
    if (!doc) {
      items.push(
        makeItem({
          id: `sst-pending-${template.key}`,
          section: 'pending',
          title: template.title,
          detail: 'Documento de SST ainda não anexado.',
          menuId: 'seguranca-trabalho',
        }),
      )
      continue
    }
    if (!doc.expires_at) continue
    const expiry = getDocumentExpiryStatus(doc.expires_at)
    if (expiry === 'expired') {
      items.push(
        makeItem({
          id: `sst-expired-${template.key}`,
          section: 'overdue',
          title: template.title,
          detail: `Documento vencido em ${formatDatePtBr(doc.expires_at)}.`,
          menuId: 'seguranca-trabalho',
        }),
      )
    } else if (expiry === 'expiring_soon') {
      items.push(
        makeItem({
          id: `sst-soon-${template.key}`,
          section: 'upcoming',
          title: template.title,
          detail: `Vencimento em ${formatDatePtBr(doc.expires_at)} (próximos 30 dias).`,
          menuId: 'seguranca-trabalho',
        }),
      )
    }
  }

  const drainageSchedules = buildTankDrainageSchedules(tanks, drainageReports)
  for (const schedule of drainageSchedules) {
    if (schedule.status === 'never') {
      items.push(
        makeItem({
          id: `drain-never-${schedule.tankId}`,
          section: 'pending',
          title: `Drenagem — ${schedule.tankName}`,
          detail: schedule.message,
          menuId: 'relatorios-drenagens-diesel',
        }),
      )
    } else if (schedule.status === 'overdue' || schedule.status === 'due_today') {
      items.push(
        makeItem({
          id: `drain-overdue-${schedule.tankId}`,
          section: 'overdue',
          title: `Drenagem — ${schedule.tankName}`,
          detail: schedule.message,
          menuId: 'relatorios-drenagens-diesel',
        }),
      )
    } else if (schedule.status === 'day_before') {
      items.push(
        makeItem({
          id: `drain-soon-${schedule.tankId}`,
          section: 'upcoming',
          title: `Drenagem — ${schedule.tankName}`,
          detail: schedule.message,
          menuId: 'relatorios-drenagens-diesel',
        }),
      )
    }
  }

  const periodicChecks: Array<{
    id: string
    title: string
    menuId: MenuId
    lastAt: string | null | undefined
    intervalDays: number
    pending: string
  }> = [
    {
      id: 'separator',
      title: 'Vistoria da caixa separadora',
      menuId: 'vistoria-caixa-separadora',
      lastAt: separatorInspections[0]?.inspected_at,
      intervalDays: SEPARATOR_BOX_INTERVAL_DAYS,
      pending: 'Nenhuma vistoria registrada.',
    },
    {
      id: 'compressor',
      title: 'Inspeção do compressor',
      menuId: 'inspecao-compressor',
      lastAt: compressorInspections[0]?.inspected_at,
      intervalDays: COMPRESSOR_INTERVAL_DAYS,
      pending: 'Nenhuma inspeção registrada.',
    },
    {
      id: 'waste',
      title: 'Central de resíduos',
      menuId: 'central-residuos',
      lastAt: wasteInspections[0]?.inspected_at,
      intervalDays: WASTE_CENTER_INTERVAL_DAYS,
      pending: 'Nenhuma verificação de recolhimento registrada.',
    },
    {
      id: 'metrology',
      title: 'Verificação metrológica dos bicos',
      menuId: 'verificacao-metrologica-bicos',
      lastAt: metrologyVerifications[0]?.verified_at,
      intervalDays: METROLOGY_INTERVAL_DAYS,
      pending: 'Nenhuma verificação metrológica registrada.',
    },
  ]

  for (const check of periodicChecks) {
    const result = bucketFromPeriodicLastAt(
      check.lastAt,
      check.intervalDays,
      {
        pending: check.pending,
        overdue: (dueKey) =>
          `Prazo ultrapassado desde ${formatDateKeyPtBr(dueKey)}.`,
        dueToday: 'Prazo vence hoje. Regularize o quanto antes.',
        upcoming: (daysLeft, dueKey) =>
          `Vence em ${daysLeft} dia(s) (${formatDateKeyPtBr(dueKey)}).`,
      },
      check.id === 'raq' ? 2 : 3,
    )
    if (!result) continue
    items.push(
      makeItem({
        id: `periodic-${check.id}`,
        section: result.section,
        title: check.title,
        detail: result.detail,
        menuId: check.menuId,
      }),
    )
  }

  const lastRaqByProduct = lastRaqSubmittedAtByProduct(fuelReports)
  for (const productKey of trackedFuelProducts(fuelProductSettings)) {
    const label = FUEL_PRODUCT_LABELS[productKey]
    const lastAt = lastRaqByProduct.get(productKey)
    const result = bucketFromPeriodicLastAt(
      lastAt,
      RAQ_INTERVAL_DAYS,
      {
        pending: `Nenhum RAQ lançado para ${label}.`,
        overdue: (dueKey) =>
          `Último RAQ de ${label} ultrapassou o prazo semanal (desde ${formatDateKeyPtBr(dueKey)}).`,
        dueToday: `Hoje completa 1 semana sem novo RAQ de ${label}.`,
        upcoming: (daysLeft, dueKey) =>
          `RAQ de ${label} vence em ${daysLeft} dia(s) (${formatDateKeyPtBr(dueKey)}).`,
      },
      2,
    )
    if (!result) continue
    items.push(
      makeItem({
        id: `raq-product-${productKey}`,
        section: result.section,
        title: `RAQ — ${label}`,
        detail: result.detail,
        menuId: 'analises-combustiveis',
      }),
    )
  }

  for (const template of STANDARD_PLATE_TEMPLATES) {
    const plate = plates.find((row) => row.plate_key === template.key) ?? null
    const plateOk =
      plate &&
      Boolean(plate.photo_path) &&
      plate.photo_latitude != null &&
      plate.photo_longitude != null &&
      Boolean(plate.photo_captured_at)
    if (plateOk) continue
    items.push(
      makeItem({
        id: `plate-${template.key}`,
        section: 'pending',
        title: template.title,
        detail: plate
          ? 'Foto ao vivo da placa incompleta ou ausente.'
          : 'Placa ainda sem foto ao vivo registrada.',
        menuId: 'placas-obrigatorias',
      }),
    )
  }

  for (const plate of plates.filter((row) => !row.is_standard)) {
    const plateOk =
      Boolean(plate.photo_path) &&
      plate.photo_latitude != null &&
      plate.photo_longitude != null &&
      Boolean(plate.photo_captured_at)
    if (plateOk) continue
    items.push(
      makeItem({
        id: `plate-custom-${plate.id}`,
        section: 'pending',
        title: `Placa — ${plate.title}`,
        detail: 'Foto ao vivo pendente para esta placa.',
        menuId: 'placas-obrigatorias',
      }),
    )
  }

  if (employees.length === 0) {
    items.push(
      makeItem({
        id: 'sst-no-employees',
        section: 'pending',
        title: 'Funcionários (SST)',
        detail:
          'Nenhum colaborador cadastrado. Inclua quem precisa de NR-20, NR-35 e documentação.',
        menuId: 'seguranca-trabalho',
      }),
    )
  }

  const trainingTypes: TrainingType[] = ['nr20', 'nr35']
  for (const employee of employees) {
    for (const trainingType of trainingTypes) {
      const course = TRAINING_TYPE_LABELS[trainingType]
      const training = trainingType === 'nr20' ? employee.nr20 : employee.nr35
      if (!training || !training.storage_path) {
        items.push(
          makeItem({
            id: `train-missing-${employee.id}-${trainingType}`,
            section: 'pending',
            title: `${course} — ${employee.full_name}`,
            detail: 'Certificado do treinamento ainda não anexado.',
            menuId: 'seguranca-trabalho',
          }),
        )
        continue
      }
      const expiry = bucketFromExpiryDate(training.expires_at)
      if (!expiry) continue
      items.push(
        makeItem({
          id: `train-exp-${employee.id}-${trainingType}`,
          section: expiry.section,
          title: `${course} — ${employee.full_name}`,
          detail: expiry.detail,
          menuId: 'seguranca-trabalho',
        }),
      )
    }
  }

  const endereco = buildEnderecoCompleto({
    logradouro: postoSettings.logradouro ?? postoSettings.endereco,
    numero: postoSettings.numero,
    complemento: postoSettings.complemento,
    bairro: postoSettings.bairro,
    cidade: postoSettings.cidade,
    uf: postoSettings.uf,
    cep: postoSettings.cep,
  }).trim()

  if (!endereco) {
    items.push(
      makeItem({
        id: 'settings-endereco',
        section: 'pending',
        title: 'Endereço do posto',
        detail: 'Cadastre o endereço completo — exigido no RAQ e nos avisos por WhatsApp.',
        menuId: 'configuracoes',
      }),
    )
  }

  if (!hasAnyAvisoWhatsapp(postoSettings)) {
    items.push(
      makeItem({
        id: 'settings-whatsapp',
        section: 'pending',
        title: 'WhatsApp de avisos',
        detail:
          'Nenhum número de contato para avisos automáticos. Cadastre ao menos um em Configurações.',
        menuId: 'configuracoes',
      }),
    )
  }

  if (postoSettings.latitude == null || postoSettings.longitude == null) {
    items.push(
      makeItem({
        id: 'settings-coords',
        section: 'pending',
        title: 'Localização GPS do posto',
        detail:
          'Coordenadas não informadas. Vários registros exigem foto com localização ao vivo.',
        menuId: 'configuracoes',
      }),
    )
  }

  if (!postoSettings.foto_storage_path) {
    items.push(
      makeItem({
        id: 'settings-foto',
        section: 'pending',
        title: 'Foto do posto',
        detail: 'Ainda não há foto na tela inicial. Envie uma imagem em Configurações.',
        menuId: 'configuracoes',
      }),
    )
  }

  for (const template of MANDATORY_EQUIPMENT_TEMPLATES) {
    const row =
      equipments.find((equipment) => equipment.equipment_key === template.key) ??
      null
    const status = evaluateEquipmentCompliance(row, template.key)
    if (status === 'de_acordo') continue
    items.push(
      makeItem({
        id: `equip-${template.key}`,
        section: 'pending',
        title: template.title,
        detail: row
          ? 'Cadastro do equipamento incompleto (fotos, certificado ou dados faltando).'
          : 'Equipamento obrigatório ainda não cadastrado.',
        menuId: 'equipamentos-obrigatorios',
      }),
    )
  }

  items.sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
    return a.title.localeCompare(b.title, 'pt-BR')
  })

  return items
}

export function countGestaoAvisosUrgent(items: GestaoAvisoItem[]) {
  return items.filter(
    (item) => item.section === 'overdue' || item.section === 'pending',
  ).length
}