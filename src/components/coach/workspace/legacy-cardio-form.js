// Lógica pura del editor anterior de cardio (CardioSessionForm), separada para
// poder probarla con node --test (diseño §6.2 y §6.5).
//
// - Carga desde la fila (`cardioPlanInput`): la indicación es la ya filtrada
//   por `readCardioPlan().message`, nunca la columna en crudo.
// - Envía la indicación escrita. Nunca usa el resumen de los bloques como
//   indicación: si va vacía, la ruta v1 de `prepareCardioPlan` pone el resumen
//   de siempre, que la vista reconoce y oculta.
// - Una sesión por pasos (v2) se abre en solo lectura: no produce nada que
//   guardar.

import { findV1Blocks, isCardioPlanV2, readCardioPlan } from '../../../lib/cardio/plan-model.js'
import { CARDIO_SPORTS, cardioSportDef, resolveCardioSportAndType } from '../../../lib/cardio/taxonomy.js'
import { hasRenderableCardioBlocks, summarizeCardioStructure } from '../../../lib/cardio/structure.js'
import { legacyTotalsLookAutomatic } from '../../../lib/cardio/plan-totals.js'

/**
 * @typedef {object} LegacyCardioType
 * @property {string} id        lo que se guarda en `structure.trainingType`
 * @property {string} label
 * @property {string} sport
 * @property {string | null} sessionType
 * @property {string} icon      nombre del icono de lucide (taxonomy.js)
 * @property {string} tone
 *
 * @typedef {object} LegacyCardioValues
 * @property {'free_text' | 'structured'} mode
 * @property {string} trainingType
 * @property {string} customName
 * @property {number | undefined} [targetDistanceKm]
 * @property {number | undefined} [targetDurationMin]
 * @property {string} [targetPace]
 * @property {string} description   estructurado: indicaciones; rápido: el entrenamiento
 * @property {string} notes
 *
 * @typedef {object} LegacyCardioInitial
 * @property {boolean} readOnly     sesión por pasos (v2): no se edita aquí
 * @property {LegacyCardioValues} values
 * @property {any[]} blocks
 * @property {string | null} sport          deporte guardado (para no perder el tipo de bici o natación)
 * @property {string | null} sessionType
 * @property {string | null} expectedUpdatedAt
 */

/** Tipos que ofrece el editor anterior: los de carrera y un deporte por fila. */
export const LEGACY_CARDIO_TYPES = /** @type {LegacyCardioType[]} */ ([
  ...CARDIO_SPORTS[0].sessionTypes.map((type) => ({
    id: type.key, label: type.label, sport: 'run', sessionType: type.key, icon: type.icon, tone: 'run',
  })),
  ...CARDIO_SPORTS.slice(1).map((sport) => ({
    id: sport.trainingType ?? sport.key, label: sport.label, sport: sport.key, sessionType: null, icon: sport.icon, tone: sport.tone,
  })),
])

/**
 * Carrera sin tipo (muchas filas antiguas). Solo se ofrece al editar una de
 * ellas, para que abrir y guardar no le ponga «Rodaje».
 */
export const LEGACY_UNTYPED_RUN = /** @type {LegacyCardioType} */ ({
  id: 'run', label: 'Carrera', sport: 'run', sessionType: null, icon: 'Footprints', tone: 'run',
})

/**
 * Tipos del selector: con «Carrera» sin tipo delante si la sesión abierta lo era.
 * @param {string | null | undefined} initialType
 * @returns {LegacyCardioType[]}
 */
export function legacyTypeOptions(initialType) {
  return initialType === LEGACY_UNTYPED_RUN.id ? [LEGACY_UNTYPED_RUN, ...LEGACY_CARDIO_TYPES] : LEGACY_CARDIO_TYPES
}

/** @param {string | null | undefined} id */
export function legacyCardioType(id) {
  if (id === LEGACY_UNTYPED_RUN.id) return LEGACY_UNTYPED_RUN
  return LEGACY_CARDIO_TYPES.find((type) => type.id === id) ?? null
}

/** @param {unknown} value */
function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value */
function numberOrUndefined(value) {
  if (value === null || value === undefined || value === '') return undefined
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

/**
 * ¿La sesión está hecha con el editor por pasos? Entonces el editor anterior
 * solo la enseña.
 * @param {any} input
 */
export function isLegacyReadOnly(input) {
  return isCardioPlanV2(input?.structure) || isCardioPlanV2(input?.planned_structure)
}

/**
 * Tipo del editor anterior para una fila: el tipo de carrera o el deporte.
 * @param {any} input
 * @param {string} [fallback]
 */
export function legacyTypeFor(input, fallback = 'rodaje') {
  if (!input) return fallback
  const { sport, sessionType } = resolveCardioSportAndType(input)
  if (sport === 'run') return sessionType ? legacyCardioType(sessionType)?.id ?? fallback : LEGACY_UNTYPED_RUN.id
  return cardioSportDef(sport)?.trainingType ?? sport
}

/**
 * Estado inicial del formulario para una fila guardada (o una plantilla) o
 * para una sesión nueva.
 * @param {any} input `cardioPlanInput(fila)` o null
 * @param {{ trainingType?: string }} [options] tipo de una sesión nueva
 * @returns {LegacyCardioInitial}
 */
export function legacyFormInitial(input, { trainingType } = {}) {
  const row = isObject(input) ? input : null
  const structure = isObject(row?.structure) ? row.structure : null
  const readOnly = Boolean(row) && isLegacyReadOnly(row)
  const read = row ? readCardioPlan(row) : null
  const found = row && !readOnly ? findV1Blocks(row) : null
  const blocks = found && hasRenderableCardioBlocks({ blocks: found.blocks }) ? found.blocks.map((block) => ({ ...block })) : []
  const structured = blocks.length > 0 || (structure?.mode === 'structured' && !readOnly)
  const { sport, sessionType } = row ? resolveCardioSportAndType(row) : { sport: null, sessionType: null }
  const type = row ? legacyTypeFor(row) : (trainingType ?? 'rodaje')
  const notes = String(row?.coach_notes || row?.notes || structure?.notes || '').trim()
  const partialSums = Boolean(found) && legacyTotalsLookAutomatic(row)
  /** @type {LegacyCardioValues} */
  const values = {
    mode: structured ? 'structured' : 'free_text',
    trainingType: type,
    customName: String(row?.name ?? '').trim(),
    // Una suma parcial que guardó el editor antiguo no se vuelve a cargar como
    // si la hubiera escrito el entrenador (misma regla que la vista).
    targetDistanceKm: partialSums ? undefined : numberOrUndefined(row?.target_distance_km),
    targetDurationMin: partialSums ? undefined : numberOrUndefined(row?.target_duration_min),
    targetPace: typeof row?.target_pace === 'string' ? row.target_pace : '',
    description: (structured ? read?.message : read?.freeText ?? read?.message) ?? '',
    notes,
  }
  return {
    readOnly,
    values,
    blocks,
    sport: row ? sport : null,
    sessionType: row ? sessionType : null,
    expectedUpdatedAt: typeof row?.updated_at === 'string' ? row.updated_at : null,
  }
}

/**
 * Resumen de los bloques (el texto congelado de siempre) para pasar a texto.
 * @param {any[]} blocks
 */
function blocksSummary(blocks) {
  if (!blocks.length || !hasRenderableCardioBlocks({ blocks })) return ''
  try {
    return summarizeCardioStructure({ mode: 'structured', blocks })
  } catch {
    return ''
  }
}

/**
 * Texto con el que se rellena el entrenamiento al pasar de estructurado a
 * rápido: el resumen de los bloques seguido de las indicaciones.
 * @param {any[]} blocks
 * @param {string} description indicaciones escritas
 */
export function legacyQuickText(blocks, description) {
  const parts = [blocksSummary(blocks), String(description ?? '').trim()].filter(Boolean)
  return [...new Set(parts)].join('\n\n')
}

/**
 * Nombre de la sesión: el escrito o la etiqueta del tipo.
 * @param {LegacyCardioValues} values
 */
export function legacySessionName(values) {
  const typed = String(values.customName ?? '').trim()
  if (typed) return typed
  return legacyCardioType(values.trainingType)?.label ?? 'Cardio'
}

/**
 * Borrador para `prepareCardioPlan` (ruta v1 congelada). Null en una sesión
 * por pasos: el editor anterior no la guarda.
 * @param {LegacyCardioValues} values
 * @param {any[]} blocks
 * @param {{ readOnly?: boolean, sport?: string | null, sessionType?: string | null, totals?: { distanceComplete?: boolean, durationComplete?: boolean } }} [options]
 *   `sport` y `sessionType`: lo guardado, para conservar el tipo de una bici o una natación.
 *   `totals`: con un total completo de los bloques el objetivo escrito no se envía (se calcula).
 * @returns {import('../../../lib/cardio/plan-write.js').CardioPlanDraft | null}
 */
export function legacyFormDraft(values, blocks, { readOnly = false, sport = null, sessionType = null, totals = {} } = {}) {
  if (readOnly) return null
  const type = legacyCardioType(values.trainingType) ?? legacyCardioType('rodaje')
  const structured = values.mode === 'structured'
  const keepType = type.sport !== 'run' && sport === type.sport ? sessionType : null
  const notes = String(values.notes ?? '').trim()
  const description = String(values.description ?? '').trim()
  const structure = {
    mode: values.mode,
    sport: type.sport,
    sessionType: type.sport === 'run' ? type.sessionType : keepType,
    trainingType: type === LEGACY_UNTYPED_RUN ? null : type.id,
    description,
    notes,
    blocks: structured ? blocks : [],
  }
  const distance = numberOrUndefined(values.targetDistanceKm)
  const duration = numberOrUndefined(values.targetDurationMin)
  return {
    structure,
    description,
    targetDistanceKm: structured && totals.distanceComplete ? null : distance ?? null,
    targetDurationMin: structured && totals.durationComplete ? null : duration ?? null,
    targetPace: structured ? String(values.targetPace ?? '').trim() || null : null,
    coachNotes: notes,
    customName: type.sport === 'other' ? legacySessionName(values) : null,
  }
}
