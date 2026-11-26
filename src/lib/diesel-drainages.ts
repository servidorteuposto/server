import {
  DIESEL_DRAINAGES_STORAGE_BUCKET,
  DIESEL_TANK_TYPES,
  drainageTankTypeNames,
  drainageTankTypeOrderIndex,
} from '../config/diesel-drainages'
import { prepareImageUpload } from './image-webp'
import { getSignedObjectUrl, removeObjects, uploadObject } from './object-storage'
import { getMyPostoId } from './regulatory-documents'
import { supabase } from './supabase'

export type DieselTank = {
  id: string
  posto_id: string
  name: string
  description: string | null
  is_active: boolean
  created_at: string
  updated_at: string
}

export type DieselDrainageReport = {
  id: string
  posto_id: string
  tank_id: string
  tank_number: number | null
  drained_at: string
  operator_full_name: string
  operator_cpf: string | null
  observations: string | null
  residues_confirmed: boolean
  water_present: boolean | null
  impurities_present: boolean | null
  drained_volume_liters: number | null
  measure_taken: string | null
  signature_storage_path: string
  photo_storage_path: string | null
  photo_file_name: string | null
  photo_latitude: number | null
  photo_longitude: number | null
  photo_captured_at: string | null
  created_at: string
  tank?: DieselTank | null
}

export type SaveDieselDrainageInput = {
  postoId: string
  tankId: string
  tankNumber: number
  drainedAt: string
  operatorFullName: string
  observations: string
  residuesConfirmed: boolean
  waterPresent: boolean
  impuritiesPresent: boolean
  drainedVolumeLiters: number
  measureTaken: string
  signatureBlob: Blob
  photoFile: File
  photoLatitude: number
  photoLongitude: number
  photoCapturedAt: string
}

export { getMyPostoId }

export async function listDieselTanks(postoId: string) {
  const { data, error } = await supabase
    .from('diesel_tanks')
    .select('*')
    .eq('posto_id', postoId)
    .order('name', { ascending: true })

  if (error) throw error
  return (data ?? []) as DieselTank[]
}

function findTankForType(byName: Map<string, DieselTank>, type: (typeof DIESEL_TANK_TYPES)[number]) {
  for (const name of drainageTankTypeNames(type)) {
    const found = byName.get(name.trim().toLowerCase())
    if (found) return found
  }
  return undefined
}

/** Garante um tanque para cada combustível do RAQ (exceto GNV). */
export async function ensureStandardDieselTanks(postoId: string) {
  const existing = await listDieselTanks(postoId)
  const byName = new Map(existing.map((tank) => [tank.name.trim().toLowerCase(), tank]))

  const ensured: DieselTank[] = []

  for (const type of DIESEL_TANK_TYPES) {
    const found = findTankForType(byName, type)
    if (found) {
      const needsRename = found.name.trim() !== type.label
      if (!found.is_active || needsRename) {
        const updated = await updateDieselTank(found.id, {
          name: type.label,
          description: found.description ?? `Tanque de ${type.label}`,
          isActive: true,
        })
        byName.delete(found.name.trim().toLowerCase())
        byName.set(updated.name.trim().toLowerCase(), updated)
        ensured.push(updated)
      } else {
        ensured.push(found)
      }
      continue
    }

    const created = await createDieselTank({
      postoId,
      name: type.label,
      description: `Tanque de ${type.label}`,
    })
    byName.set(created.name.trim().toLowerCase(), created)
    ensured.push(created)
  }

  return sortTanksByStandardOrder(ensured)
}

export function sortTanksByStandardOrder(tanks: DieselTank[]) {
  return [...tanks].sort((a, b) => {
    const aOrder = drainageTankTypeOrderIndex(a.name)
    const bOrder = drainageTankTypeOrderIndex(b.name)
    if (aOrder != null && bOrder != null) return aOrder - bOrder
    if (aOrder != null) return -1
    if (bOrder != null) return 1
    return a.name.localeCompare(b.name, 'pt-BR')
  })
}

export async function createDieselTank(input: {
  postoId: string
  name: string
  description?: string
}) {
  const { data, error } = await supabase
    .from('diesel_tanks')
    .insert({
      posto_id: input.postoId,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      is_active: true,
    })
    .select('*')
    .single()

  if (error) throw error
  return data as DieselTank
}

export async function updateDieselTank(
  tankId: string,
  input: { name: string; description?: string; isActive: boolean },
) {
  const { data, error } = await supabase
    .from('diesel_tanks')
    .update({
      name: input.name.trim(),
      description: input.description?.trim() || null,
      is_active: input.isActive,
    })
    .eq('id', tankId)
    .select('*')
    .single()

  if (error) throw error
  return data as DieselTank
}

export async function deleteDieselTank(tankId: string) {
  const { error } = await supabase.from('diesel_tanks').delete().eq('id', tankId)
  if (error) throw error
}

export async function listDieselDrainageReports(postoId: string) {
  const { data, error } = await supabase
    .from('diesel_drainage_reports')
    .select('*, tank:diesel_tanks(*)')
    .eq('posto_id', postoId)
    .order('drained_at', { ascending: false })

  if (error) throw error
  return ((data ?? []) as DieselDrainageReport[]).map((row) => ({
    ...row,
    tank_number:
      row.tank_number == null || !Number.isFinite(Number(row.tank_number))
        ? null
        : Math.trunc(Number(row.tank_number)),
  }))
}

export async function getDrainageSignatureUrl(path: string) {
  return getSignedObjectUrl(DIESEL_DRAINAGES_STORAGE_BUCKET, path, 60 * 60)
}

export async function getDrainagePhotoUrl(path: string) {
  return getSignedObjectUrl(DIESEL_DRAINAGES_STORAGE_BUCKET, path, 60 * 60)
}

export async function saveDieselDrainageReport(input: SaveDieselDrainageInput) {
  if (!input.residuesConfirmed) {
    throw new Error('residues_not_confirmed')
  }

  const reportId = crypto.randomUUID()
  const signaturePrepared = await prepareImageUpload(input.signatureBlob, 'signature.png')
  const photoPrepared = await prepareImageUpload(input.photoFile, input.photoFile.name || 'photo.jpg')
  const signaturePath = `${input.postoId}/${reportId}/signature.${signaturePrepared.extension}`
  const photoPath = `${input.postoId}/${reportId}/photo.${photoPrepared.extension}`
  const uploadedPaths = [signaturePath]

  try {
    await uploadObject(
      DIESEL_DRAINAGES_STORAGE_BUCKET,
      signaturePath,
      signaturePrepared.file,
      signaturePrepared.contentType,
    )

    await uploadObject(
      DIESEL_DRAINAGES_STORAGE_BUCKET,
      photoPath,
      photoPrepared.file,
      photoPrepared.contentType,
    )
    uploadedPaths.push(photoPath)

    const tankNumber = Math.trunc(Number(input.tankNumber))
    if (!Number.isFinite(tankNumber) || tankNumber < 1 || tankNumber > 12) {
      throw new Error('invalid_tank_number')
    }

    const { data, error } = await supabase
      .from('diesel_drainage_reports')
      .insert({
        id: reportId,
        posto_id: input.postoId,
        tank_id: input.tankId,
        tank_number: tankNumber,
        drained_at: input.drainedAt,
        operator_full_name: input.operatorFullName.trim(),
        operator_cpf: null,
        observations: input.observations.trim() || null,
        residues_confirmed: true,
        water_present: input.waterPresent,
        impurities_present: input.impuritiesPresent,
        drained_volume_liters: input.drainedVolumeLiters,
        measure_taken: input.measureTaken.trim(),
        signature_storage_path: signaturePath,
        photo_storage_path: photoPath,
        photo_file_name: photoPrepared.file.name,
        photo_latitude: input.photoLatitude,
        photo_longitude: input.photoLongitude,
        photo_captured_at: input.photoCapturedAt,
      })
      .select('*, tank:diesel_tanks(*)')
      .single()

    if (error) throw error
    const saved = data as DieselDrainageReport
    return {
      ...saved,
      tank_number:
        saved.tank_number == null || !Number.isFinite(Number(saved.tank_number))
          ? tankNumber
          : Math.trunc(Number(saved.tank_number)),
    }
  } catch (error) {
    await removeObjects(DIESEL_DRAINAGES_STORAGE_BUCKET, uploadedPaths)
    throw error
  }
}
