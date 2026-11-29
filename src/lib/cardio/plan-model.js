// Lectura única del plan de una sesión de cardio: cualquier fila guardada
// (pasos v2, bloques v1, texto libre o vacía) se lee igual en la web del
// entrenador, la app del atleta, el MCP y los avisos. No escribe nada: los
// bloques v1 se convierten a pasos al leer. Diseño §3 y §5.1.
//
// JS puro y sin alias: lo importan la web, el MCP (Deno) y las pruebas de node.

import { hasRenderableCardioBlocks, summarizeCardioStructure } from './structure.js'
import { finiteOrNull, paceUnit, positiveOrNull } from './plan-format.js'
import { normalizeTarget, parseLegacyTarget } from './plan-targets.js'
import { cardioSportDef, resolveCardioSportAndType } from './taxonomy.js'

/**
 * @typedef {import('./plan-targets.js').CardioTarget} CardioTarget
 * @typedef {import('./plan-targets.js').CardioPlanContext} CardioPlanContext
 * @typedef {import('./taxonomy.js').CardioSport} CardioSport
 *
 * @typedef {'active' | 'recovery' | 'rest' | 'station' | 'other'} CardioStepType
 * @typedef {'distance' | 'time' | 'reps' | 'calories' | 'hr_below' | 'open'} CardioDurationType
 *
 * @typedef {object} CardioStep
 * @property {string} id
 * @property {CardioStepType} type
 * @property {string} [label]
 * @property {{ type: CardioDurationType, value?: number }} duration   m | s | repeticiones | kcal | ppm
 * @property {CardioTarget[]} [targets]
 * @property {string} [notes]
 * @property {{ stroke?: string, drill?: string, equipment?: string[] }} [swim]
 * @property {{ name: string, catalog_id?: string | null }} [exercise]
 * @property {{ kg: number, count?: number }} [load]
 * @property {number} [height_m]
 *
 * @typedef {object} CardioRepeat
 * @property {string} id
 * @property {'repeat'} type
 * @property {'rounds' | 'emom' | 'amrap' | 'for_time'} [format]
 * @property {number} [times]
 * @property {number} [interval_s]
 * @property {'step' | 'round'} [interval_scope]
 * @property {number} [time_cap_s]
 * @property {boolean} skip_last_recovery
 * @property {string} [title]
 * @property {string} [notes]
 * @property {Array<CardioStep | CardioRepeat>} items
 *
 * @typedef {object} CardioSection
 * @property {string} id
 * @property {'warmup' | 'main' | 'cooldown'} kind
 * @property {string} [title]
 * @property {string} [notes]
 * @property {Array<CardioStep | CardioRepeat>} items
 *
 * @typedef {object} CardioPlanV2
 * @property {'structured'} mode
 * @property {2} version
 * @property {CardioSport} sport
 * @property {string | null} sessionType
 * @property {string | null} trainingType
 * @property {string} description     indicaciones para el atleta (ya filtradas en las filas v1)
 * @property {string} notes
 * @property {25 | 50} [pool_length_m]
 * @property {{ distance_m?: number | null, duration_s?: number | null }} [declared]
 * @property {CardioSection[]} sections
 * @property {CardioPlanContext} [context]
 *
 * Fila de `cardio_sessions` con las columnas de CARDIO_PLAN_COLUMNS.
 * @typedef {object} CardioPlanInput
 * @property {string | null} id
 * @property {string | null} name
 * @property {string | null} scheduled_date
 * @property {string | null} activity_type
 * @property {string | null} training_type
 * @property {string | null} description
 * @property {any} structure
 * @property {any} planned_structure
 * @property {number | null} target_distance_km
 * @property {number | null} target_duration_min
 * @property {string | null} target_pace
 * @property {string | null} coach_notes
 * @property {string | null} notes
 * @property {string | null} source_provider
 * @property {string | null} updated_at
 *
 * @typedef {'steps' | 'blocks_v1' | 'text' | 'empty'} CardioPlanSource
 *
 * @typedef {object} CardioPlanRead
 * @property {CardioPlanSource} source
 * @property {CardioPlanV2 | null} plan       pasos (también los v1 convertidos); null en texto o vacía
 * @property {string | null} message          indicaciones para el atleta, ya sin resúmenes automáticos
 * @property {string | null} freeText         el entrenamiento en texto libre
 */

/**
 * Columnas que leen todos los que pintan una sesión de cardio: calendario del
 * entrenador, app del atleta, avisos y MCP. Diseño §5.1.
 */
export const CARDIO_PLAN_COLUMNS = Object.freeze([
  'id', 'name', 'scheduled_date', 'activity_type', 'training_type', 'description', 'structure', 'planned_structure',
  'target_distance_km', 'target_duration_min', 'target_pace', 'coach_notes', 'notes', 'source_provider', 'updated_at',
])

/** Las mismas columnas listas para `.select()` de Supabase. */
export const CARDIO_PLAN_SELECT = CARDIO_PLAN_COLUMNS.join(', ')

/** Etiquetas por defecto de los bloques v1: no se copian como nombre propio del paso. */
const DEFAULT_V1_LABELS = new Set([
  'calentamiento', 'continuo', 'series', 'bloque principal', 'principal', 'vuelta a la calma', 'vuelta calma',
  'enfriamiento', 'estacion',
])

const STEP_TYPES = new Set(['active', 'recovery', 'rest', 'station', 'other'])
const DURATION_TYPES = new Set(['distance', 'time', 'reps', 'calories', 'hr_below', 'open'])
const SECTION_KINDS = new Set(['warmup', 'main', 'cooldown'])
const REPEAT_FORMATS = new Set(['rounds', 'emom', 'amrap', 'for_time'])
const MAX_TIMES = 100
const MAX_EXPANDED = 2000

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function trimOrNull(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text || null
}

function plainText(value) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

function withoutAiPlan(value) {
  if (!isObject(value) || !('aiPlan' in value)) return value
  const rest = { ...value }
  delete rest.aiPlan
  return rest
}

/**
 * Fila plana con exactamente las columnas de CARDIO_PLAN_COLUMNS. Para el
 * atleta quita `aiPlan` (datos internos del bloque de IA) de `structure` y de
 * `planned_structure`. Es la única entrada de `readCardioPlan` y de la vista.
 *
 * @param {Record<string, any> | null | undefined} row fila de `cardio_sessions` (o ya preparada para guardar)
 * @param {{ audience?: 'athlete' | 'coach' }} [options]
 * @returns {CardioPlanInput}
 */
export function cardioPlanInput(row, { audience = 'coach' } = {}) {
  const source = isObject(row) ? row : {}
  /** @type {Record<string, any>} */
  const input = {}
  for (const column of CARDIO_PLAN_COLUMNS) input[column] = source[column] === undefined ? null : source[column]
  if (input.scheduled_date === null && typeof source.date === 'string') input.scheduled_date = source.date
  if (input.target_distance_km === null && source.distance_km != null) input.target_distance_km = source.distance_km
  if (input.target_duration_min === null && source.duration_minutes != null) input.target_duration_min = source.duration_minutes
  for (const key of ['target_distance_km', 'target_duration_min']) input[key] = finiteOrNull(input[key])
  if (audience === 'athlete') {
    input.structure = withoutAiPlan(input.structure)
    input.planned_structure = withoutAiPlan(input.planned_structure)
  }
  return /** @type {CardioPlanInput} */ (input)
}

/**
 * ¿Es un plan por pasos v2? (`mode: structured`, `version: 2` y `sections`).
 * @param {unknown} structure
 * @returns {boolean}
 */
export function isCardioPlanV2(structure) {
  return isObject(structure) && /** @type {any} */ (structure).mode === 'structured'
    && Number(/** @type {any} */ (structure).version) === 2 && Array.isArray(/** @type {any} */ (structure).sections)
}

/**
 * Bloques v1 de una fila: en `planned_structure` (objeto o el formato antiguo
 * de array) o, si está vacío, en `structure`. Null si la sesión es de texto
 * libre o no tiene bloques.
 * @param {CardioPlanInput} input
 * @returns {{ blocks: any[], holders: any[] } | null}
 */
export function findV1Blocks(input) {
  const structure = isObject(input?.structure) ? input.structure : null
  if (structure?.mode === 'free_text') return null
  const planned = input?.planned_structure
  const holders = []
  let blocks = null
  if (isObject(planned) && Array.isArray(planned.blocks) && planned.blocks.length) {
    blocks = planned.blocks
    holders.push(planned)
  } else if (Array.isArray(planned) && planned.length) {
    blocks = planned
    holders.push({ ...(structure ?? {}), mode: 'structured', blocks: planned })
  }
  if (structure && Array.isArray(structure.blocks) && structure.blocks.length) {
    blocks ??= structure.blocks
    holders.push(structure)
  }
  return blocks ? { blocks, holders } : null
}

/**
 * Indicaciones de una fila v1 sin los dos textos automáticos (diseño §3.5):
 * el resumen del editor web antiguo (igual a `summarizeCardioStructure`, que
 * está congelada) y las descripciones de los bloques unidas con saltos de
 * línea (lo que escribía el MCP). Se comparan por igualdad exacta.
 * @param {CardioPlanInput} input
 * @param {{ blocks: any[], holders: any[] }} found
 * @returns {string | null}
 */
export function legacyCardioMessage(input, found) {
  const structure = isObject(input?.structure) ? input.structure : null
  const message = trimOrNull(structure?.description) ?? trimOrNull(input?.description)
  if (!message) return null
  for (const holder of found.holders) {
    if (!hasRenderableCardioBlocks(holder)) continue
    try {
      if (summarizeCardioStructure(holder) === message) return null
    } catch {
      // un bloque raro no impide leer la sesión
    }
  }
  const joined = found.blocks.map((block) => String(block?.description ?? '').trim()).filter(Boolean).join('\n')
  if (joined && joined === message) return null
  return message
}

// --- De bloques v1 a pasos -------------------------------------------------

function v1SectionKind(block) {
  if (block?.type === 'warmup') return 'warmup'
  if (block?.type === 'cooldown') return 'cooldown'
  if (block?.type === 'continuous') {
    const label = plainText(block.label ?? block.name)
    if (label.includes('calent')) return 'warmup'
    if (/vuelta a la calma|vuelta calma|enfriamiento/.test(label)) return 'cooldown'
  }
  return 'main'
}

function customLabel(block) {
  const label = trimOrNull(block?.label) ?? trimOrNull(block?.name)
  return label && !DEFAULT_V1_LABELS.has(plainText(label)) ? label : null
}

function joinNotes(...values) {
  const parts = []
  for (const value of values) {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text && !parts.includes(text)) parts.push(text)
  }
  return parts.length ? parts.join('\n') : null
}

function v1Duration(distanceKm, durationMin) {
  const distance = positiveOrNull(distanceKm)
  const duration = positiveOrNull(durationMin)
  if (distance !== null) {
    const seconds = duration !== null ? Math.round(duration * 60) : null
    return {
      duration: { type: 'distance', value: Math.round(distance * 1000) },
      timeTarget: seconds ? { type: 'time', min: seconds, max: seconds } : null,
    }
  }
  if (duration !== null) return { duration: { type: 'time', value: Math.round(duration * 60) }, timeTarget: null }
  return { duration: { type: 'open' }, timeTarget: null }
}

function v1Targets(sport, timeTarget, pace, hr, rpe) {
  return [
    timeTarget,
    parseLegacyTarget(pace, 'pace', sport),
    parseLegacyTarget(hr, 'hr', sport),
    parseLegacyTarget(rpe, 'rpe', sport),
  ].filter(Boolean)
}

function stepFrom(base, { duration, targets, notes, label }) {
  /** @type {any} */
  const step = { ...base, duration }
  if (label) step.label = label
  if (targets.length) step.targets = targets
  if (notes) step.notes = notes
  return /** @type {CardioStep} */ (step)
}

function v1BlockToItem(block, index, sport) {
  const id = `st-v1-${index + 1}`
  const label = customLabel(block)
  if (block?.type === 'intervals') {
    const sets = Math.round(Number(block.sets))
    const work = v1Duration(block.workDistance, block.workDuration)
    const items = [stepFrom({ id: `${id}-w`, type: 'active' }, {
      duration: work.duration,
      targets: v1Targets(sport, work.timeTarget, block.workTargetPace || block.workIntensity, block.workTargetHR, block.workTargetRpe),
      notes: null, label: null,
    })]
    if (positiveOrNull(block.restDuration) !== null || positiveOrNull(block.restDistance) !== null) {
      const rest = v1Duration(block.restDistance, block.restDuration)
      // Un registro antiguo sin tipo no se da por parado; una pausa con distancia tampoco.
      const type = block.restType === 'passive' && positiveOrNull(block.restDistance) === null ? 'rest' : 'recovery'
      items.push(stepFrom({ id: `${id}-r`, type }, {
        duration: rest.duration,
        targets: v1Targets(sport, rest.timeTarget, block.restTargetPace || block.restIntensity, block.restTargetHR, null),
        notes: null, label: null,
      }))
    }
    /** @type {any} */
    const repeat = {
      id: `rep-v1-${index + 1}`, type: 'repeat', format: 'rounds',
      times: Number.isFinite(sets) && sets >= 1 ? Math.min(sets, MAX_TIMES) : 1,
      skip_last_recovery: block.restAfterLastRep !== true,
      items,
    }
    if (label) repeat.title = label
    const notes = joinNotes(block.description, block.notes)
    if (notes) repeat.notes = notes
    return /** @type {CardioRepeat} */ (repeat)
  }

  const distance = block?.distance ?? block?.distance_km
  const durationMin = block?.duration ?? block?.duration_min
  const { duration, timeTarget } = v1Duration(distance, durationMin)
  const targets = v1Targets(sport, timeTarget, block?.targetPace || block?.intensity, block?.targetHR, block?.targetRpe)

  if (block?.type === 'station') {
    const description = typeof block.description === 'string' ? block.description.trim() : ''
    if (sport === 'hybrid') {
      return stepFrom({ id, type: 'station' }, { duration, targets, notes: joinNotes(description, block.notes), label })
    }
    // Pausas «Caminar 1 min 30 s…» de los rodajes: un paso de otro tipo.
    const short = description && description.length <= 60
    return stepFrom({ id, type: 'other' }, {
      duration, targets,
      label: short ? description : label,
      notes: short ? joinNotes(block.notes) : joinNotes(description, block.notes),
    })
  }

  const known = ['warmup', 'continuous', 'cooldown'].includes(block?.type)
  return stepFrom({ id, type: known ? 'active' : 'other' }, {
    duration, targets, label, notes: joinNotes(block?.description, block?.notes),
  })
}

/**
 * Convierte bloques v1 en bloques de sesión v2, sin escribir nada. Pura y
 * determinista (los ids salen de la posición). Diseño §3.5.
 * - `warmup` (o un continuo llamado «Calentamiento…») → Calentamiento;
 *   `cooldown` (o «Vuelta a la calma», «Enfriamiento») → Vuelta a la calma; el
 *   resto → Parte principal. Los bloques seguidos del mismo tipo se agrupan.
 * - Duración: la distancia si hay; si no, el tiempo; si no, libre. Con las dos,
 *   el tiempo pasa a objetivo «en …».
 * - Series → repetición; estación → estación en híbrido y paso «otro» en el resto.
 * - Un bloque que no se reconoce pasa a un paso «otro» con su texto.
 *
 * @param {any[]} blocks
 * @param {{ sport?: string }} [options]
 * @returns {CardioSection[]}
 */
export function fromV1Blocks(blocks, { sport = 'run' } = {}) {
  /** @type {CardioSection[]} */
  const sections = []
  ;(Array.isArray(blocks) ? blocks : []).forEach((block, index) => {
    const kind = v1SectionKind(block)
    let section = sections[sections.length - 1]
    if (!section || section.kind !== kind) {
      section = { id: `sec-v1-${sections.length + 1}`, kind, items: [] }
      sections.push(section)
    }
    section.items.push(v1BlockToItem(block, index, sport))
  })
  return sections
}

// --- Lectura de planes v2 --------------------------------------------------

function normalizeDuration(raw) {
  const type = DURATION_TYPES.has(raw?.type) ? raw.type : 'open'
  const value = positiveOrNull(raw?.value)
  // Sin cifra, cualquier duración se lee como libre.
  if (type === 'open' || value === null) return { type: 'open' }
  return { type, value }
}

function normalizeStep(raw, path) {
  /** @type {any} */
  const step = {
    id: trimOrNull(raw?.id) ?? `st-${path}`,
    type: STEP_TYPES.has(raw?.type) ? raw.type : 'other',
    duration: normalizeDuration(raw?.duration),
  }
  const label = trimOrNull(raw?.label)
  if (label) step.label = label
  const targets = Array.isArray(raw?.targets) ? raw.targets.map(normalizeTarget).filter(Boolean) : []
  if (targets.length) step.targets = targets
  const notes = trimOrNull(raw?.notes)
  if (notes) step.notes = notes
  if (isObject(raw?.swim)) {
    const swim = {}
    if (trimOrNull(raw.swim.stroke)) swim.stroke = raw.swim.stroke.trim()
    if (trimOrNull(raw.swim.drill)) swim.drill = raw.swim.drill.trim()
    if (Array.isArray(raw.swim.equipment)) swim.equipment = raw.swim.equipment.filter((item) => typeof item === 'string' && item.trim())
    if (Object.keys(swim).length) step.swim = swim
  }
  if (isObject(raw?.exercise) && trimOrNull(raw.exercise.name)) {
    step.exercise = { name: raw.exercise.name.trim(), catalog_id: trimOrNull(raw.exercise.catalog_id) }
  }
  if (isObject(raw?.load) && positiveOrNull(raw.load.kg) !== null) {
    step.load = { kg: Number(raw.load.kg) }
    const count = positiveOrNull(raw.load.count)
    if (count !== null && count !== 1) step.load.count = Math.round(count)
  }
  const height = positiveOrNull(raw?.height_m)
  if (height !== null) step.height_m = height
  return /** @type {CardioStep} */ (step)
}

function normalizeRepeat(raw, path) {
  const format = REPEAT_FORMATS.has(raw?.format) ? raw.format : 'rounds'
  /** @type {any} */
  const repeat = {
    id: trimOrNull(raw?.id) ?? `rep-${path}`,
    type: 'repeat',
    format,
    skip_last_recovery: raw?.skip_last_recovery === true,
    items: normalizeItems(raw?.items, path),
  }
  const times = Math.round(Number(raw?.times))
  if (Number.isFinite(times) && times >= 1) repeat.times = Math.min(times, MAX_TIMES)
  else if (format !== 'amrap') repeat.times = 1
  const interval = positiveOrNull(raw?.interval_s)
  if (interval !== null && (format === 'rounds' || format === 'emom')) repeat.interval_s = interval
  if (format === 'emom') repeat.interval_scope = raw?.interval_scope === 'round' ? 'round' : 'step'
  const cap = positiveOrNull(raw?.time_cap_s)
  if (cap !== null && (format === 'amrap' || format === 'for_time')) repeat.time_cap_s = cap
  const title = trimOrNull(raw?.title)
  if (title) repeat.title = title
  const notes = trimOrNull(raw?.notes)
  if (notes) repeat.notes = notes
  return /** @type {CardioRepeat} */ (repeat)
}

function normalizeItems(items, path) {
  return (Array.isArray(items) ? items : [])
    .filter(isObject)
    .map((item, index) => (item.type === 'repeat' ? normalizeRepeat(item, `${path}-${index + 1}`) : normalizeStep(item, `${path}-${index + 1}`)))
}

/**
 * Copia limpia de un plan v2 guardado, solo con claves del esquema (se quitan
 * `estimate`, `blocks` y claves desconocidas), con ids si faltan, números y
 * rangos ordenados. Conserva `context`, que es lo único que la vista usa para
 * las cifras de zona y el ritmo suave.
 * @param {any} structure
 * @param {{ sport?: string, sessionType?: string | null, description?: string | null }} [options]
 * @returns {CardioPlanV2}
 */
export function normalizeCardioPlanV2(structure, { sport, sessionType = null, description = null } = {}) {
  const source = isObject(structure) ? structure : {}
  /** @type {any} */
  const plan = {
    mode: 'structured',
    version: 2,
    sport: sport ?? source.sport ?? 'run',
    sessionType: sessionType ?? null,
    trainingType: trimOrNull(source.trainingType),
    description: description ?? (typeof source.description === 'string' ? source.description.trim() : ''),
    notes: typeof source.notes === 'string' ? source.notes.trim() : '',
    sections: (Array.isArray(source.sections) ? source.sections : []).filter(isObject).map((section, index) => {
      /** @type {any} */
      const normalized = {
        id: trimOrNull(section.id) ?? `sec-${index + 1}`,
        kind: SECTION_KINDS.has(section.kind) ? section.kind : 'main',
        items: normalizeItems(section.items, String(index + 1)),
      }
      const title = trimOrNull(section.title)
      if (title) normalized.title = title
      const notes = trimOrNull(section.notes)
      if (notes) normalized.notes = notes
      return normalized
    }),
  }
  if ([25, 50].includes(Number(source.pool_length_m))) plan.pool_length_m = Number(source.pool_length_m)
  if (isObject(source.declared)) {
    const distance = positiveOrNull(source.declared.distance_m)
    const duration = positiveOrNull(source.declared.duration_s)
    if (distance !== null || duration !== null) plan.declared = { distance_m: distance, duration_s: duration }
  }
  if (isObject(source.context)) plan.context = source.context
  return /** @type {CardioPlanV2} */ (plan)
}

/**
 * Ritmo objetivo de la sesión (columna `target_pace` de las filas v1 y de
 * texto libre) como línea para el atleta, o null si no hay o si ya se lee en
 * los textos de la sesión.
 * @param {Partial<CardioPlanInput>} row
 * @param {string} sport
 * @param {unknown[]} texts textos donde ya puede aparecer
 * @returns {string | null}
 */
export function sessionPaceLine(row, sport, texts = []) {
  const pace = trimOrNull(row?.target_pace)
  if (!pace) return null
  const key = pace.replace(/\s+/g, '').toLowerCase()
  const seen = texts.some((text) => {
    const value = typeof text === 'string' ? text : text == null ? '' : JSON.stringify(text)
    return value.replace(/\s+/g, '').toLowerCase().includes(key)
  })
  if (seen) return null
  if (!/^\d/.test(pace)) return `Ritmo: ${pace}`
  const per = cardioSportDef(sport)?.pacePerMeters
  const unit = /\/|km\/h/i.test(pace) || per == null ? '' : ` ${paceUnit(per)}`
  return `Ritmo objetivo ${pace}${unit}`
}

function withPaceNote(sections, line) {
  if (!line || !sections.length) return sections
  const index = Math.max(0, sections.findIndex((section) => section.kind === 'main'))
  return sections.map((section, i) => (i === index
    ? { ...section, notes: section.notes ? `${section.notes}\n${line}` : line }
    : section))
}

/**
 * Lee el plan de cualquier fila guardada. Es la única lectura que usan todos.
 * - `steps`: plan v2. Las indicaciones son `structure.description` tal cual.
 * - `blocks_v1`: bloques v1 convertidos a pasos al leer (sin escribir nada),
 *   con las indicaciones sin los resúmenes automáticos. El ritmo objetivo de la
 *   sesión (`target_pace`) va como nota del bloque principal si no se lee ya.
 * - `text`: texto libre (`freeText`, con «Ritmo objetivo …» al final si
 *   `target_pace` no está ya en el texto). Los bloques antiguos de
 *   `planned_structure` en una sesión de texto libre se ignoran, como hoy.
 * - `empty`: sin plan (muchas de Strava).
 *
 * @param {CardioPlanInput} input salida de `cardioPlanInput` (o una fila preparada para guardar)
 * @returns {CardioPlanRead}
 */
export function readCardioPlan(input) {
  const row = isObject(input) ? input : /** @type {CardioPlanInput} */ ({})
  const structure = isObject(row.structure) ? row.structure : null
  const { sport, sessionType } = resolveCardioSportAndType(row)
  const v2 = isCardioPlanV2(structure) ? structure : isCardioPlanV2(row.planned_structure) ? row.planned_structure : null
  if (v2) {
    const message = typeof v2.description === 'string' ? trimOrNull(v2.description) : trimOrNull(row.description)
    return { source: 'steps', plan: normalizeCardioPlanV2(v2, { sport, sessionType, description: message ?? '' }), message, freeText: null }
  }
  const found = findV1Blocks(row)
  if (found) {
    const message = legacyCardioMessage(row, found)
    /** @type {CardioPlanV2} */
    const plan = {
      mode: 'structured', version: 2, sport, sessionType,
      trainingType: trimOrNull(structure?.trainingType),
      description: message ?? '',
      notes: typeof structure?.notes === 'string' ? structure.notes.trim() : '',
      sections: withPaceNote(fromV1Blocks(found.blocks, { sport }), sessionPaceLine(row, sport, [found.blocks, message])),
    }
    return { source: 'blocks_v1', plan, message, freeText: null }
  }
  const text = trimOrNull(structure?.description) ?? trimOrNull(row.description)
  const paceLine = sessionPaceLine(row, sport, [text])
  const freeText = text && paceLine ? `${text}\n${paceLine}` : text ?? paceLine
  return { source: freeText ? 'text' : 'empty', plan: null, message: null, freeText }
}

// --- Despliegue de repeticiones -------------------------------------------

/**
 * @typedef {object} CardioStepOccurrence
 * @property {CardioStep} step
 * @property {'warmup' | 'main' | 'cooldown'} sectionKind
 * @property {number} sectionIndex
 * @property {boolean} inRepeat
 * @property {'rounds' | 'emom' | 'amrap' | 'for_time' | null} format  formato de la repetición más interna
 * @property {number | null} round                                    vuelta (1…) de la repetición más interna
 * @property {number | null} windowS   EMOM: segundos de la ventana de este paso (0 si comparte la ventana del anterior)
 * @property {boolean} amrap           dentro de un AMRAP (se despliega una sola vez)
 */

/**
 * Pasos de una vuelta sin los de recuperación o descanso del final (la última
 * vuelta de una repetición con `skip_last_recovery`).
 * @template T
 * @param {T[]} items
 * @returns {T[]}
 */
export function withoutTrailingRecovery(items) {
  const copy = /** @type {any[]} */ ([...items])
  while (copy.length && copy[copy.length - 1].type !== 'repeat' && ['recovery', 'rest'].includes(copy[copy.length - 1].type)) copy.pop()
  return copy
}

/**
 * Pasos de un plan en el orden en que se hacen, con las repeticiones
 * desplegadas: en la última vuelta se quitan los pasos finales de
 * recuperación o descanso si `skip_last_recovery`; un AMRAP se despliega una
 * vez (no se sabe cuántas rondas salen). Lo usan la barra de intensidad y el
 * análisis con Strava.
 * @param {CardioPlanV2 | null | undefined} plan
 * @returns {CardioStepOccurrence[]}
 */
export function expandSteps(plan) {
  /** @type {CardioStepOccurrence[]} */
  const out = []
  const push = (occurrence) => { if (out.length < MAX_EXPANDED) out.push(occurrence) }
  const walk = (items, env) => {
    for (const item of items ?? []) {
      if (out.length >= MAX_EXPANDED) return
      if (item.type !== 'repeat') {
        push({ step: item, ...env })
        continue
      }
      const format = item.format ?? 'rounds'
      if (format === 'amrap') {
        walk(item.items, { ...env, inRepeat: true, format, round: 1, windowS: null, amrap: true })
        continue
      }
      const times = item.times ?? 1
      for (let round = 1; round <= times; round += 1) {
        const last = round === times && item.skip_last_recovery && format !== 'emom'
        const roundItems = last ? withoutTrailingRecovery(item.items) : item.items
        if (format === 'emom' && positiveOrNull(item.interval_s) !== null) {
          roundItems.forEach((child, index) => {
            const windowS = item.interval_scope === 'round' ? (index === 0 ? item.interval_s : 0) : item.interval_s
            if (child.type === 'repeat') walk([child], { ...env, inRepeat: true, format, round, windowS, amrap: env.amrap })
            else push({ step: child, ...env, inRepeat: true, format, round, windowS })
          })
        } else {
          walk(roundItems, { ...env, inRepeat: true, format, round, windowS: null })
        }
      }
    }
  }
  ;(plan?.sections ?? []).forEach((section, sectionIndex) => {
    walk(section.items, { sectionKind: section.kind, sectionIndex, inRepeat: false, format: null, round: null, windowS: null, amrap: false })
  })
  return out
}
