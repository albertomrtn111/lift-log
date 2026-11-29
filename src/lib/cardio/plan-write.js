// Escritura del plan de una sesión de cardio: prepara lo que se guarda en
// `cardio_sessions` (o en `training_templates.structure`) a partir de lo que
// envía el editor web o el MCP. Diseño §3.3, §3.6 y §4.3.
//
// - v2 (pasos): valida con mensajes para el entrenador, genera ids, fusiona por
//   id con lo guardado (se conservan las claves que el esquema no conoce y
//   `aiPlan`), calcula la estimación, decide `target_*` (exacto > previsto >
//   estimado > null) y escribe la sombra v1 (`blocks`) para lectores antiguos.
// - v1 (bloques) y texto libre: la ruta congelada de `structure.js`.
//
// JS puro y sin alias: lo importan la web, el MCP (Deno) y las pruebas de node.

import { prepareCardioSessionPlan } from './structure.js'
import { expandSteps, isCardioPlanV2, normalizeCardioPlanV2, withoutTrailingRecovery } from './plan-model.js'
import { chooseTotal, computePlanEstimate } from './plan-totals.js'
import { formatTarget, hasTargetFigures, softTextLevel } from './plan-targets.js'
import { cardioSportDef, cardioStorageFields, resolveCardioSportAndType } from './taxonomy.js'
import { formatClock, formatDecimal, formatRange, formatTotalDistance, formatTotalDuration, parseClock, parseDecimal, positiveOrNull } from './plan-format.js'
import { repeatHeader, shortItemText, stepTexts } from './session-view.js'

/**
 * @typedef {import('./plan-model.js').CardioPlanV2} CardioPlanV2
 * @typedef {import('./plan-model.js').CardioStep} CardioStep
 * @typedef {import('./plan-model.js').CardioRepeat} CardioRepeat
 * @typedef {import('./plan-model.js').CardioSection} CardioSection
 * @typedef {import('./plan-targets.js').CardioPlanContext} CardioPlanContext
 * @typedef {import('./plan-totals.js').CardioPlanEstimate} CardioPlanEstimate
 * @typedef {import('./plan-totals.js').CardioTotalChoice} CardioTotalChoice
 *
 * Lo que llega del editor o del MCP.
 * @typedef {object} CardioPlanDraft
 * @property {any} structure  v2: `{ sport, sessionType, description?, notes?, pool_length_m?, declared?, sections }`
 *   (sin `version`, `estimate`, `context` ni `blocks`; los ids son opcionales). v1: `{ mode: 'structured', blocks }`.
 *   Texto libre: `{ mode: 'free_text', sport?, sessionType?, description }`.
 * @property {string | null} [description]   v2: indicaciones para el atleta (manda sobre structure.description). Texto libre: el entrenamiento
 * @property {number | null} [targetDistanceKm]  v2: distancia prevista (también vale structure.declared). v1 y texto: objetivo escrito
 * @property {number | null} [targetDurationMin] v2: tiempo previsto. v1 y texto: objetivo escrito
 * @property {string | null} [targetPace]  solo v1
 * @property {string | null} [coachNotes]  notas del entrenador (se copian en structure.notes)
 * @property {string | null} [customName]  nombre de la sesión en «Otro» (va a activity_type)
 * @property {string | null} [activityType] lectura antigua del deporte si structure no lo dice
 * @property {string | null} [trainingType] lectura antigua del tipo si structure no lo dice
 *
 * @typedef {object} CardioPlanIssue
 * @property {string | null} id    id del paso, repetición o bloque (null si es de la sesión)
 * @property {string} where        «Parte principal › repetición 1 › paso 2»
 * @property {string} path         «sections[1].items[0].items[1]»
 * @property {string} message      texto para el entrenador
 *
 * Columnas listas para guardar.
 * @typedef {object} CardioPlanColumns
 * @property {string} description
 * @property {any} structure
 * @property {any} planned_structure
 * @property {number | null} target_distance_km
 * @property {number | null} target_duration_min
 * @property {string | null} target_pace
 * @property {string} activity_type
 * @property {string | null} training_type
 *
 * @typedef {object} PreparedCardioPlan
 * @property {1 | 2} version
 * @property {'steps' | 'blocks_v1' | 'text'} source
 * @property {CardioPlanColumns} columns
 * @property {CardioPlanEstimate | null} estimate
 * @property {{ distance: CardioTotalChoice, duration: CardioTotalChoice } | null} totals
 * @property {string[]} warnings
 */

/** Límites del plan por pasos (diseño §3.3). */
export const CARDIO_PLAN_LIMITS = Object.freeze({
  sections: 6, nodes: 60, repeatDepth: 2, times: 100, expandedSteps: 400, notes: 800, label: 160, targets: 4,
  description: 6000, shadowBlocks: 30,
})

const SECTION_KINDS = new Set(['warmup', 'main', 'cooldown'])
const STEP_TYPES = new Set(['active', 'recovery', 'rest', 'station', 'other'])
const DURATION_TYPES = new Set(['distance', 'time', 'reps', 'calories', 'hr_below', 'open'])
const REPEAT_FORMATS = new Set(['rounds', 'emom', 'amrap', 'for_time'])
const TARGET_TYPES = new Set(['pace', 'time', 'hr', 'zone', 'power', 'speed', 'cadence', 'rpe', 'text'])
const SECTION_NAMES = { warmup: 'Calentamiento', main: 'Parte principal', cooldown: 'Vuelta a la calma' }

/** Claves del esquema v2 de la sesión; el resto se conserva tal cual al guardar. */
export const CARDIO_SESSION_SCHEMA_KEYS = Object.freeze([
  'mode', 'version', 'sport', 'trainingType', 'sessionType', 'description', 'notes', 'pool_length_m', 'declared',
  'sections', 'estimate', 'context', 'blocks',
])
const SESSION_KEYS = new Set(CARDIO_SESSION_SCHEMA_KEYS)
const SECTION_KEYS = new Set(['id', 'kind', 'title', 'notes', 'items'])
const STEP_KEYS = new Set(['id', 'type', 'label', 'duration', 'targets', 'notes', 'swim', 'exercise', 'load', 'height_m'])
const REPEAT_KEYS = new Set(['id', 'type', 'format', 'times', 'interval_s', 'interval_scope', 'time_cap_s', 'skip_last_recovery', 'title', 'notes', 'items'])

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function trimOrNull(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text || null
}

function unknownKeys(value, known) {
  if (!isObject(value)) return {}
  /** @type {Record<string, any>} */
  const rest = {}
  for (const [key, item] of Object.entries(value)) if (!known.has(key)) rest[key] = item
  return rest
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

/** Id con prefijo y sufijo aleatorio («st-k3j9x2»). */
export function makeCardioNodeId(prefix) {
  const random = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10)
    : Math.random().toString(36).slice(2, 12)
  return `${prefix}-${random}`
}

// --- Entrada: comodidades y validación -------------------------------------

function coerceNumber(value, clock) {
  if (typeof value !== 'string') return value
  const parsed = clock ? parseClock(value) : parseDecimal(value)
  return parsed === null ? value : parsed
}

function coerceTargets(targets) {
  if (!Array.isArray(targets)) return targets
  return targets.map((target) => {
    if (!isObject(target)) return target
    const clock = target.type === 'pace' || target.type === 'time'
    const copy = { ...target }
    for (const key of ['min', 'max']) if (key in copy) copy[key] = coerceNumber(copy[key], clock)
    return copy
  })
}

function coerceItems(items) {
  if (!Array.isArray(items)) return items
  return items.map((item) => {
    if (!isObject(item)) return item
    if (item.type === 'repeat') return { ...item, items: coerceItems(item.items) }
    return { ...item, ...(item.targets !== undefined ? { targets: coerceTargets(item.targets) } : {}) }
  })
}

/**
 * Copia del borrador con los ritmos y tiempos de los objetivos en segundos
 * («4:24» → 264) y las cifras escritas como texto pasadas a número.
 * @param {any} structure
 * @returns {any}
 */
export function coerceCardioDraft(structure) {
  if (!isObject(structure)) return structure
  const copy = clone(structure)
  if (Array.isArray(copy.sections)) copy.sections = copy.sections.map((section) => (isObject(section) ? { ...section, items: coerceItems(section.items) } : section))
  return copy
}

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function checkTarget(target, add) {
  if (!isObject(target) || !TARGET_TYPES.has(target.type)) return add('Un objetivo no es válido: elige ritmo, tiempo, pulso, zona, potencia, velocidad, cadencia, esfuerzo o texto.')
  if (target.type === 'text') {
    if (!trimOrNull(target.text)) add('Escribe el texto del objetivo o quítalo.')
    return
  }
  for (const key of ['min', 'max']) {
    if (target[key] === undefined || target[key] === null) continue
    if (!isNumber(target[key])) {
      add(target.type === 'pace' || target.type === 'time' ? 'Escribe el ritmo o el tiempo como m:ss (por ejemplo 4:30).' : 'Escribe las cifras del objetivo con números.')
      return
    }
    if (target[key] < 0) return add('Las cifras de un objetivo no pueden ser negativas.')
  }
  const hasFigures = isNumber(target.min) || isNumber(target.max)
  if (!hasFigures) {
    if (!trimOrNull(target.text)) add('Completa el objetivo: escribe sus cifras o quítalo.')
    return
  }
  if (target.type === 'zone') {
    if (target.metric !== undefined && !['hr', 'pace', 'power'].includes(target.metric)) add('La zona es de pulso, de ritmo o de potencia.')
    const top = target.metric === 'power' ? 6 : 5
    if ([target.min, target.max].some((value) => isNumber(value) && (value < 1 || value > top || !Number.isInteger(value)))) add(`Las zonas van de 1 a ${top}.`)
  }
  if (target.type === 'rpe' && [target.min, target.max].some((value) => isNumber(value) && (value < 1 || value > 10))) add('El esfuerzo va de 1 a 10.')
  if (target.type === 'pace' && target.per_m !== undefined && ![100, 500, 1000].includes(Number(target.per_m))) add('El ritmo va por km, por 100 m o por 500 m.')
  if (target.type === 'power' && target.unit !== undefined && !['w', 'pct_ftp'].includes(target.unit)) add('La potencia va en W o en % FTP.')
}

/**
 * Comprueba un plan por pasos antes de guardarlo (diseño §3.3 y §4.4). No
 * corrige nada: devuelve los problemas con el paso que los causa.
 * @param {any} structure plan v2 (borrador)
 * @returns {CardioPlanIssue[]}
 */
export function validateCardioPlanV2(structure) {
  /** @type {CardioPlanIssue[]} */
  const issues = []
  const push = (node, where, path, message) => issues.push({ id: trimOrNull(node?.id), where, path, message })
  const plan = isObject(structure) ? structure : {}
  const sections = Array.isArray(plan.sections) ? plan.sections : []
  if (trimOrNull(plan.description) && plan.description.trim().length > CARDIO_PLAN_LIMITS.description) {
    push(null, 'Indicaciones', 'description', `Las indicaciones pasan de ${CARDIO_PLAN_LIMITS.description} caracteres.`)
  }
  if (!sections.length) {
    push(null, 'Sesión', 'sections', 'Añade al menos un bloque con un paso.')
    return issues
  }
  if (sections.length > CARDIO_PLAN_LIMITS.sections) push(null, 'Sesión', 'sections', `La sesión tiene demasiados bloques (máximo ${CARDIO_PLAN_LIMITS.sections}).`)

  let nodes = 0
  let steps = 0
  const walk = (items, base, path, depth, parentFormat) => {
    if (!Array.isArray(items)) {
      push(null, base, path, 'Faltan los pasos de este bloque.')
      return
    }
    items.forEach((item, index) => {
      const itemPath = `${path}[${index}]`
      const isRepeat = isObject(item) && item.type === 'repeat'
      const where = `${base} › ${isRepeat ? 'repetición' : 'paso'} ${index + 1}`
      const add = (message) => push(item, where, itemPath, message)
      if (!isObject(item)) return add('Este paso no es válido.')
      nodes += 1
      if (typeof item.notes === 'string' && item.notes.trim().length > CARDIO_PLAN_LIMITS.notes) add(`La nota pasa de ${CARDIO_PLAN_LIMITS.notes} caracteres.`)
      if (isRepeat) {
        if (depth >= CARDIO_PLAN_LIMITS.repeatDepth) add('Solo se puede meter una repetición dentro de otra una vez.')
        if (parentFormat === 'emom' || parentFormat === 'amrap') add('En un EMOM o un AMRAP no se pueden meter repeticiones.')
        const format = item.format ?? 'rounds'
        if (!REPEAT_FORMATS.has(format)) add('El formato de la repetición es rondas, EMOM, AMRAP o por tiempo.')
        if (format !== 'amrap' && !(Number.isInteger(item.times) && item.times >= 1 && item.times <= CARDIO_PLAN_LIMITS.times)) add('Las veces van de 1 a 100.')
        if (format === 'amrap' && item.times !== undefined && item.times !== null && !(Number.isInteger(item.times) && item.times >= 1 && item.times <= CARDIO_PLAN_LIMITS.times)) add('Las veces van de 1 a 100.')
        if (format === 'emom' && positiveOrNull(item.interval_s) === null) add('Indica cada cuánto empieza (EMOM).')
        if (format === 'amrap' && positiveOrNull(item.time_cap_s) === null) add('Indica el tiempo límite (AMRAP).')
        if (item.interval_scope !== undefined && item.interval_scope !== null && format !== 'emom') add('Hacer todo en el mismo minuto solo vale en un EMOM.')
        if (item.interval_scope !== undefined && item.interval_scope !== null && !['step', 'round'].includes(item.interval_scope)) add('En un EMOM, elige un ejercicio por minuto o todos en el mismo minuto.')
        if (typeof item.title === 'string' && item.title.trim().length > CARDIO_PLAN_LIMITS.label) add(`El nombre pasa de ${CARDIO_PLAN_LIMITS.label} caracteres.`)
        if (!Array.isArray(item.items) || !item.items.length) add('Una repetición necesita al menos un paso dentro.')
        else walk(item.items, where, `${itemPath}.items`, depth + 1, format)
        return
      }
      steps += 1
      if (!STEP_TYPES.has(item.type)) add('El tipo de paso no es válido: correr, recuperar, descanso, estación u otro.')
      const duration = item.duration
      if (!isObject(duration) || !DURATION_TYPES.has(duration.type) || (duration.type !== 'open' && positiveOrNull(duration.value) === null)) {
        add('Este paso necesita cuánto dura: distancia, tiempo o libre.')
      } else if (item.type === 'rest' && duration.type === 'distance') {
        add('Un descanso parado no lleva distancia. Si es en movimiento, elige Recuperar.')
      }
      if (item.type === 'station' && !trimOrNull(item.exercise?.name) && !trimOrNull(item.notes)) add('Escribe qué ejercicio es la estación.')
      if (typeof item.label === 'string' && item.label.trim().length > CARDIO_PLAN_LIMITS.label) add(`El nombre pasa de ${CARDIO_PLAN_LIMITS.label} caracteres.`)
      if (item.targets !== undefined && item.targets !== null) {
        if (!Array.isArray(item.targets)) add('Los objetivos van en una lista.')
        else {
          if (item.targets.length > CARDIO_PLAN_LIMITS.targets) add(`Un paso lleva como mucho ${CARDIO_PLAN_LIMITS.targets} objetivos.`)
          for (const target of item.targets) checkTarget(target, add)
        }
      }
      if (item.load !== undefined && item.load !== null && (!isObject(item.load) || positiveOrNull(item.load.kg) === null)) add('Escribe la carga en kg o quítala.')
      if (item.height_m !== undefined && item.height_m !== null && positiveOrNull(item.height_m) === null) add('Escribe la altura en metros o quítala.')
    })
  }

  const kinds = sections.map((section) => (isObject(section) ? section.kind : null))
  sections.forEach((section, index) => {
    const path = `sections[${index}]`
    if (!isObject(section)) return push(null, `Bloque ${index + 1}`, path, 'Este bloque no es válido.')
    const name = section.kind === 'main' ? trimOrNull(section.title) ?? SECTION_NAMES.main : SECTION_NAMES[section.kind] ?? `Bloque ${index + 1}`
    const add = (message) => push(section, name, path, message)
    if (!SECTION_KINDS.has(section.kind)) add('Elige el tipo de bloque: calentamiento, parte principal o vuelta a la calma.')
    if (section.kind === 'warmup' && (index !== 0 || kinds.filter((kind) => kind === 'warmup').length > 1)) add('Solo hay un calentamiento y va el primero.')
    if (section.kind === 'cooldown' && (index !== sections.length - 1 || kinds.filter((kind) => kind === 'cooldown').length > 1)) add('Solo hay una vuelta a la calma y va la última.')
    if (typeof section.notes === 'string' && section.notes.trim().length > CARDIO_PLAN_LIMITS.notes) add(`La nota pasa de ${CARDIO_PLAN_LIMITS.notes} caracteres.`)
    if (typeof section.title === 'string' && section.title.trim().length > CARDIO_PLAN_LIMITS.label) add(`El nombre pasa de ${CARDIO_PLAN_LIMITS.label} caracteres.`)
    walk(section.items, name, `${path}.items`, 0, null)
  })
  if (nodes > CARDIO_PLAN_LIMITS.nodes) push(null, 'Sesión', 'sections', `La sesión tiene demasiados pasos (máximo ${CARDIO_PLAN_LIMITS.nodes}).`)
  if (!steps && !issues.length) push(null, 'Sesión', 'sections', 'Añade al menos un paso.')
  return issues
}

/** Error de validación con todos los problemas en `issues`. */
export class CardioPlanError extends Error {
  /**
   * @param {CardioPlanIssue[]} issues
   */
  constructor(issues) {
    const first = issues[0]
    super(first ? `${first.where}: ${first.message}` : 'El plan no es válido.')
    this.name = 'CardioPlanError'
    /** @type {CardioPlanIssue[]} */
    this.issues = issues
  }
}

// --- Ids y fusión por id ---------------------------------------------------

function assignIds(sections, makeId) {
  const seen = new Set()
  const fresh = (prefix) => {
    let id = makeId(prefix)
    while (seen.has(id)) id = makeId(prefix)
    seen.add(id)
    return id
  }
  const claim = (node, prefix) => {
    const id = trimOrNull(node.id)
    if (id && !seen.has(id)) {
      seen.add(id)
      return { ...node, id }
    }
    return { ...node, id: fresh(prefix) }
  }
  const items = (list) => list.map((item) => {
    if (!isObject(item)) return item
    if (item.type === 'repeat') {
      const repeat = claim(item, 'rep')
      return { ...repeat, items: Array.isArray(item.items) ? items(item.items) : item.items }
    }
    return claim(item, 'st')
  })
  return sections.map((section) => {
    const claimed = claim(section, 'sec')
    return { ...claimed, items: Array.isArray(section.items) ? items(section.items) : section.items }
  })
}

function indexNodes(structure) {
  /** @type {Map<string, any>} */
  const byId = new Map()
  if (!isCardioPlanV2(structure)) return byId
  const visit = (items) => {
    for (const item of Array.isArray(items) ? items : []) {
      if (!isObject(item) || !trimOrNull(item.id)) continue
      byId.set(`${item.type === 'repeat' ? 'repeat' : 'step'}:${item.id.trim()}`, item)
      if (item.type === 'repeat') visit(item.items)
    }
  }
  for (const section of structure.sections) {
    if (!isObject(section)) continue
    if (trimOrNull(section.id)) byId.set(`section:${section.id.trim()}`, section)
    visit(section.items)
  }
  return byId
}

/**
 * Fusión por id (diseño §3.3): manda el plan que llega en las claves del
 * esquema; un paso, repetición o bloque que conserva su id mantiene las claves
 * guardadas que el esquema no conoce (y las que traiga el borrador). Lo que
 * desaparece se quita y lo nuevo se añade.
 * @param {CardioSection[]} normalized secciones ya normalizadas
 * @param {any[]} draftSections secciones del borrador (con ids)
 * @param {any} previous structure guardada
 * @returns {CardioSection[]}
 */
export function mergeSectionsById(normalized, draftSections, previous) {
  const stored = indexNodes(previous)
  const draft = indexNodes({ mode: 'structured', version: 2, sections: draftSections })
  const extra = (kind, id, known) => ({
    ...unknownKeys(stored.get(`${kind}:${id}`), known),
    ...unknownKeys(draft.get(`${kind}:${id}`), known),
  })
  const items = (list) => list.map((item) => (item.type === 'repeat'
    ? { ...extra('repeat', item.id, REPEAT_KEYS), ...item, items: items(item.items) }
    : { ...extra('step', item.id, STEP_KEYS), ...item }))
  return normalized.map((section) => ({ ...extra('section', section.id, SECTION_KEYS), ...section, items: items(section.items) }))
}

// --- Sombra v1 -------------------------------------------------------------

const V1_LABELS = { warmup: 'Calentamiento', continuous: 'Continuo', intervals: 'Series', cooldown: 'Vuelta a la calma', station: 'Estación' }

function roundTo(value, decimals) {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

function joinLines(...values) {
  const parts = []
  for (const value of values) {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text && !parts.includes(text)) parts.push(text)
  }
  return parts.join('\n')
}

function exactTimeTarget(step) {
  const target = (step.targets ?? []).find((item) => item.type === 'time' && hasTargetFigures(item))
  if (!target) return null
  const min = target.min ?? target.max
  const max = target.max ?? target.min
  return min === max ? { target, seconds: min } : null
}

/** Objetivos de un paso como los tres textos de v1 (ritmo, pulso y esfuerzo). */
function legacyTargets(step, env, skip) {
  const fields = { pace: [], hr: [], rpe: [] }
  for (const target of step.targets ?? []) {
    if (target === skip) continue
    if (target.type === 'rpe' && hasTargetFigures(target)) {
      fields.rpe.push(formatRange(target.min ?? null, target.max ?? null, (value) => formatDecimal(value, 1)))
      continue
    }
    const text = formatTarget(target, { sport: env.sport, context: env.context, style: 'short' })
    if (!text) continue
    if (target.type === 'time') fields.pace.push(/^en\s/.test(text) ? text : `en ${text}`)
    else if (target.type === 'hr' || (target.type === 'zone' && target.metric === 'hr') || (target.type === 'text' && target.hint === 'hr')) fields.hr.push(text)
    else if (target.type === 'text' && target.hint === 'rpe') fields.rpe.push(text)
    else fields.pace.push(text)
  }
  const join = (list) => (list.length ? list.join(' · ') : undefined)
  return { pace: join(fields.pace), hr: join(fields.hr), rpe: join(fields.rpe) }
}

function stepMeasures(step) {
  const duration = step.duration ?? { type: 'open' }
  const time = exactTimeTarget(step)
  const out = { distanceKm: undefined, durationMin: undefined, usedTime: null }
  // Los metros de una estación no suman a la distancia de la sesión (los lectores antiguos sí los sumarían).
  if (duration.type === 'distance' && step.type !== 'rest' && step.type !== 'station') out.distanceKm = roundTo(Number(duration.value) / 1000, 4)
  if (duration.type === 'time') out.durationMin = roundTo(Number(duration.value) / 60, 4)
  else if (time) {
    out.durationMin = roundTo(time.seconds / 60, 4)
    out.usedTime = time.target
  }
  return out
}

function ensureNative(block, text) {
  const hasNumbers = ['distance', 'duration'].some((key) => positiveOrNull(block[key]) !== null)
  if (!hasNumbers && !block.targetPace && !block.targetHR && !block.targetRpe) block.notes = text || block.description || block.label
  return block
}

function stepToBlock(step, sectionKind, env, id = step.id) {
  const type = step.type === 'station' ? 'station' : sectionKind === 'warmup' ? 'warmup' : sectionKind === 'cooldown' ? 'cooldown' : 'continuous'
  const measures = stepMeasures(step)
  const targets = legacyTargets(step, env, measures.usedTime)
  const texts = stepTexts(step, env)
  const described = ['station', 'other', 'rest', 'recovery'].includes(step.type) ? texts.main : step.label
  /** @type {Record<string, any>} */
  const block = { id, type, label: step.type === 'station' ? step.exercise?.name ?? step.label ?? V1_LABELS.station : step.label ?? V1_LABELS[type] }
  const description = joinLines(described, step.notes)
  if (description) block.description = description
  if (measures.distanceKm !== undefined) block.distance = measures.distanceKm
  if (measures.durationMin !== undefined) block.duration = measures.durationMin
  if (targets.pace) block.targetPace = targets.pace
  if (targets.hr) block.targetHR = targets.hr
  if (targets.rpe) block.targetRpe = targets.rpe
  return ensureNative(block, texts.main)
}

function isSimpleRepeat(repeat) {
  if ((repeat.format ?? 'rounds') !== 'rounds') return false
  const [work, rest, ...others] = repeat.items
  if (!work || others.length || work.type !== 'active') return false
  if (rest && (rest.type === 'repeat' || !['recovery', 'rest'].includes(rest.type))) return false
  const measures = stepMeasures(work)
  return measures.distanceKm !== undefined || measures.durationMin !== undefined
}

function repeatToIntervals(repeat, env) {
  const [work, rest] = repeat.items
  const workMeasures = stepMeasures(work)
  const workTargets = legacyTargets(work, env, workMeasures.usedTime)
  /** @type {Record<string, any>} */
  const block = { id: repeat.id, type: 'intervals', label: repeat.title ?? V1_LABELS.intervals, sets: repeat.times ?? 1 }
  if (workMeasures.distanceKm !== undefined) block.workDistance = workMeasures.distanceKm
  if (workMeasures.durationMin !== undefined) block.workDuration = workMeasures.durationMin
  if (workTargets.pace) block.workTargetPace = workTargets.pace
  if (workTargets.hr) block.workTargetHR = workTargets.hr
  if (workTargets.rpe) block.workTargetRpe = workTargets.rpe
  if (rest) {
    const restMeasures = stepMeasures(rest)
    if (restMeasures.distanceKm !== undefined && rest.type === 'recovery') block.restDistance = restMeasures.distanceKm
    if (restMeasures.durationMin !== undefined) block.restDuration = restMeasures.durationMin
    block.restType = rest.type === 'rest' ? 'passive' : 'active'
    const restTargets = legacyTargets(rest, env, restMeasures.usedTime)
    const restText = [restTargets.pace, restTargets.hr, restTargets.rpe ? `RPE ${restTargets.rpe}` : null].filter(Boolean).join(' · ')
    if (restText) block.restTargetPace = restText
  }
  block.restAfterLastRep = !repeat.skip_last_recovery
  const description = joinLines(
    repeat.interval_s ? `Salida cada ${formatClock(repeat.interval_s)}` : null,
    work.label, work.notes, rest?.label, rest?.notes, repeat.notes,
  )
  if (description) block.description = description
  return block
}

function containsStation(items) {
  return (items ?? []).some((item) => (item.type === 'repeat' ? containsStation(item.items) : item.type === 'station'))
}

function groupBlock(repeat, sectionKind, env, plan) {
  const estimate = computePlanEstimate({ ...plan, declared: undefined, sections: [{ id: 'group', kind: sectionKind, items: [repeat] }] }, env.context)
  const hasStation = containsStation(repeat.items)
  const type = hasStation ? 'station' : sectionKind === 'warmup' ? 'warmup' : sectionKind === 'cooldown' ? 'cooldown' : 'continuous'
  const lines = repeat.items.map((item) => (item.type === 'repeat' ? shortItemText(item, env) : stepTexts(item, env).main)).filter(Boolean)
  const text = joinLines([repeatHeader(repeat), ...lines].join('\n'), repeat.notes)
  /** @type {Record<string, any>} */
  const block = { id: repeat.id, type, label: repeat.title ?? V1_LABELS[type], description: text, notes: text }
  if (['exact', 'estimated'].includes(estimate.duration_status) && estimate.duration_s) block.duration = roundTo(estimate.duration_s / 60, 4)
  if (['exact', 'estimated'].includes(estimate.distance_status) && estimate.distance_m) block.distance = roundTo(estimate.distance_m / 1000, 4)
  return block
}

function repeatToBlocks(repeat, sectionKind, env, plan) {
  const format = repeat.format ?? 'rounds'
  if (format === 'emom' || format === 'amrap') return [groupBlock(repeat, sectionKind, env, plan)]
  if (isSimpleRepeat(repeat)) return [repeatToIntervals(repeat, env)]
  const blocks = []
  const times = repeat.times ?? 1
  for (let round = 1; round <= times; round += 1) {
    const items = round === times && repeat.skip_last_recovery ? withoutTrailingRecovery(repeat.items) : repeat.items
    for (const item of items) {
      if (item.type === 'repeat') {
        for (const block of repeatToBlocks(item, sectionKind, env, plan)) blocks.push({ ...block, id: `${block.id}-r${round}` })
      } else {
        blocks.push(stepToBlock(item, sectionKind, env, `${item.id}-r${round}`))
      }
    }
    if (blocks.length > CARDIO_PLAN_LIMITS.shadowBlocks) return [groupBlock(repeat, sectionKind, env, plan)]
  }
  if (blocks[0] && repeat.notes) blocks[0].description = joinLines(blocks[0].description, repeat.notes)
  return blocks
}

/**
 * Sombra v1 de un plan por pasos (diseño §3.6): bloques con los que un lector
 * antiguo pinta algo razonable. Todos pasan `isNativeBlock`. No se edita ni se
 * lee si hay `version: 2`.
 * - Paso de primer nivel → un bloque (calentamiento, vuelta a la calma,
 *   estación o continuo).
 * - Repetición de un nivel con un paso de trabajo y, como mucho, uno de
 *   recuperación o descanso → `intervals`.
 * - El resto se despliega en bloques seguidos; si salen más de 30, el grupo va
 *   en un solo bloque con su texto y su tiempo. EMOM y AMRAP van siempre en un
 *   solo bloque con su texto y su tiempo.
 * @param {CardioPlanV2} plan
 * @param {{ context?: CardioPlanContext | null }} [options]
 * @returns {any[]}
 */
export function toLegacyBlocks(plan, { context = plan?.context ?? null } = {}) {
  const env = { sport: plan?.sport ?? 'run', context, soft: false }
  const blocks = []
  for (const section of plan?.sections ?? []) {
    for (const item of section.items ?? []) {
      if (item.type === 'repeat') blocks.push(...repeatToBlocks(item, section.kind, env, plan))
      else blocks.push(stepToBlock(item, section.kind, env))
    }
  }
  return blocks
}

// --- Totales y avisos ------------------------------------------------------

function declaredFrom(draft, structure) {
  const fromStructure = isObject(structure?.declared) ? structure.declared : {}
  const distanceKm = positiveOrNull(draft.targetDistanceKm)
  const durationMin = positiveOrNull(draft.targetDurationMin)
  const pick = (stored, given, label, tolerance) => {
    const a = positiveOrNull(stored)
    if (a !== null && given !== null && Math.abs(a - given) > tolerance) {
      throw new CardioPlanError([{ id: null, where: 'Total previsto', path: 'declared', message: `La ${label} prevista está escrita dos veces con cifras distintas; deja una.` }])
    }
    return given ?? a
  }
  return {
    distance_m: pick(fromStructure.distance_m, distanceKm === null ? null : Math.round(distanceKm * 1000), 'distancia', 2),
    duration_s: pick(fromStructure.duration_s, durationMin === null ? null : Math.round(durationMin * 60), 'duración', 6),
  }
}

function checkDeclared(kind, estimate, declared, warnings, sport) {
  const value = kind === 'distance' ? estimate.distance_m : estimate.duration_s
  const status = kind === 'distance' ? estimate.distance_status : estimate.duration_status
  const tolerance = kind === 'distance' ? 2 : 6
  const format = (number) => (kind === 'distance' ? formatTotalDistance(number, { sport }) : formatTotalDuration(number))
  const label = kind === 'distance' ? 'la distancia prevista' : 'el tiempo previsto'
  if (declared === null || value === null) return declared
  const fail = (message) => { throw new CardioPlanError([{ id: null, where: 'Total previsto', path: `declared.${kind === 'distance' ? 'distance_m' : 'duration_s'}`, message }]) }
  if (status === 'exact') {
    if (Math.abs(declared - value) > tolerance) fail(`Los pasos suman ${format(value)} y ${label} dice ${format(declared)}. Quita el total previsto o revisa los pasos.`)
    return null
  }
  if (status === 'partial' && declared + tolerance < value) {
    fail(`Solo los pasos que se conocen ya suman ${format(value)}; ${label} (${format(declared)}) no puede ser menor.`)
  }
  if (status === 'estimated' && value > 0 && Math.abs(declared - value) / value > 0.15) {
    warnings.push(`${label.charAt(0).toUpperCase()}${label.slice(1)} (${format(declared)}) se aleja más de un 15 % de lo calculado (≈ ${format(value)}).`)
  }
  return declared
}

function planWarnings(plan, estimate, declared) {
  const warnings = []
  const occurrences = expandSteps(plan)
  if (plan.sport === 'swim' && plan.pool_length_m) {
    const pool = plan.pool_length_m
    if (occurrences.some(({ step }) => step.duration?.type === 'distance' && Number(step.duration.value) % pool !== 0)) {
      warnings.push(`Hay distancias que no son múltiplo del largo de la piscina (${pool} m).`)
    }
  }
  const unread = new Set()
  for (const { step } of occurrences) {
    // Un texto suave («trote suave», «Z2») se entiende solo: no hace falta avisar
    for (const target of step.targets ?? []) if (target.type === 'text' && target.hint && target.text && softTextLevel(target.text) === null) unread.add(target.text)
  }
  if (unread.size) {
    warnings.push(`${[...unread].slice(0, 3).map((text) => `«${text}»`).join(', ')}${unread.size > 3 ? '…' : ''} se le ${unread.size === 1 ? 'muestra' : 'muestran'} tal cual al atleta, sin cifras para calcular los totales.`)
  }
  if (estimate.distance_status === 'partial' && declared.distance_m === null && plan.sport !== 'hybrid') {
    warnings.push('No se sabe la distancia de todos los tramos, así que no se muestra un total de km. Puedes escribir una distancia prevista.')
  }
  if (estimate.duration_status === 'partial' && declared.duration_s === null) {
    warnings.push('Hay pasos sin tiempo (estaciones, repeticiones o tramos libres), así que no se muestra un tiempo total. Puedes escribir un tiempo previsto.')
  }
  const description = plan.description ?? ''
  const plain = description.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  if ((plain.includes('calentamiento') && /vuelta a la calma|enfriamiento/.test(plain)) || (description.length > 250 && /\d/.test(description))) {
    warnings.push('El atleta ya ve los pasos debajo. En las indicaciones basta con lo que no cabe en ellos.')
  }
  return warnings
}

// --- Preparación -----------------------------------------------------------

function previousStructure(previous) {
  if (!isObject(previous)) return null
  if ('structure' in previous || 'planned_structure' in previous) {
    return isObject(previous.structure) ? previous.structure : isObject(previous.planned_structure) ? previous.planned_structure : null
  }
  return previous
}

function sportAndType(draft, structure) {
  const explicit = cardioSportDef(structure?.sport)
  if (explicit) return { sport: explicit.key, sessionType: explicit.key === 'other' ? null : trimOrNull(structure.sessionType) }
  return resolveCardioSportAndType({ structure: isObject(structure) ? structure : {}, training_type: draft.trainingType ?? null, activity_type: draft.activityType ?? null })
}

function prepareV2(draft, structure, { previous, context, makeId }) {
  const stored = previousStructure(previous)
  const coerced = coerceCardioDraft(structure)
  const description = typeof draft.description === 'string' ? draft.description.trim() : typeof coerced.description === 'string' ? coerced.description.trim() : ''
  const issues = validateCardioPlanV2({ ...coerced, description })
  if (issues.length) throw new CardioPlanError(issues)

  const { sport, sessionType } = sportAndType(draft, coerced)
  const storage = cardioStorageFields({ sport, sessionType, customName: draft.customName })
  const draftSections = assignIds(coerced.sections, makeId)
  const notes = draft.coachNotes !== undefined && draft.coachNotes !== null
    ? String(draft.coachNotes).trim()
    : typeof coerced.notes === 'string' ? coerced.notes.trim() : typeof stored?.notes === 'string' ? stored.notes.trim() : ''
  const normalized = normalizeCardioPlanV2({ ...coerced, sections: draftSections, context: undefined, declared: undefined }, { sport, sessionType: storage.structure.sessionType, description })
  const sections = mergeSectionsById(normalized.sections, draftSections, stored)
  const planContext = context === undefined ? (isCardioPlanV2(stored) && isObject(stored.context) ? stored.context : null) : context

  /** @type {CardioPlanV2} */
  const plan = { ...normalized, trainingType: storage.structure.trainingType, notes, sections, ...(planContext ? { context: planContext } : {}) }
  if (sport !== 'swim') delete plan.pool_length_m
  const expanded = expandSteps(plan).length
  if (expanded > CARDIO_PLAN_LIMITS.expandedSteps) {
    throw new CardioPlanError([{ id: null, where: 'Sesión', path: 'sections', message: `La sesión tiene demasiados pasos una vez repetidos (máximo ${CARDIO_PLAN_LIMITS.expandedSteps}).` }])
  }

  const estimate = computePlanEstimate(plan, planContext)
  const warnings = []
  const wanted = declaredFrom(draft, coerced)
  const declared = {
    distance_m: checkDeclared('distance', estimate, wanted.distance_m, warnings, sport),
    duration_s: checkDeclared('duration', estimate, wanted.duration_s, warnings, sport),
  }
  if (declared.distance_m !== null || declared.duration_s !== null) {
    plan.declared = { distance_m: declared.distance_m, duration_s: declared.duration_s }
    if (!estimate.basis.includes('declared')) estimate.basis.push('declared')
  } else {
    estimate.basis = estimate.basis.filter((basis) => basis !== 'declared')
  }
  warnings.unshift(...planWarnings(plan, estimate, declared))

  const distance = chooseTotal(estimate.distance_m, estimate.distance_status, declared.distance_m)
  const duration = chooseTotal(estimate.duration_s, estimate.duration_status, declared.duration_s)
  const blocks = toLegacyBlocks(plan, { context: planContext })
  const extras = { ...unknownKeys(stored, SESSION_KEYS), ...unknownKeys(structure, SESSION_KEYS) }
  const saved = {
    ...extras,
    mode: 'structured',
    version: 2,
    sport,
    trainingType: storage.structure.trainingType,
    sessionType: storage.structure.sessionType,
    description,
    notes,
    ...(plan.pool_length_m ? { pool_length_m: plan.pool_length_m } : {}),
    ...(plan.declared ? { declared: plan.declared } : {}),
    sections,
    estimate,
    ...(planContext ? { context: planContext } : {}),
    blocks,
  }
  return {
    version: /** @type {2} */ (2),
    source: /** @type {'steps'} */ ('steps'),
    columns: {
      description,
      structure: saved,
      planned_structure: clone(saved),
      target_distance_km: distance.value === null ? null : roundTo(distance.value / 1000, 3),
      target_duration_min: duration.value === null ? null : roundTo(duration.value / 60, 1),
      target_pace: null,
      activity_type: storage.activity_type,
      training_type: storage.training_type,
    },
    estimate,
    totals: { distance, duration },
    warnings,
  }
}

function prepareV1(draft, structure, { previous }) {
  const stored = previousStructure(previous)
  const { sport, sessionType } = sportAndType(draft, structure)
  const storage = cardioStorageFields({ sport, sessionType, customName: draft.customName })
  const mode = structure?.mode ?? (Array.isArray(structure?.blocks) && structure.blocks.length ? 'structured' : 'free_text')
  const notes = draft.coachNotes !== undefined && draft.coachNotes !== null
    ? String(draft.coachNotes).trim() || undefined
    : structure?.notes ?? (typeof stored?.notes === 'string' ? stored.notes : undefined)
  const withKeys = {
    ...unknownKeys(stored, SESSION_KEYS),
    ...structure,
    mode,
    ...(cardioSportDef(structure?.sport) || mode === 'free_text' ? { sport: storage.structure.sport, sessionType: storage.structure.sessionType } : {}),
    trainingType: structure?.trainingType ?? storage.structure.trainingType,
    ...(notes !== undefined ? { notes } : {}),
  }
  delete withKeys.version
  delete withKeys.sections
  delete withKeys.estimate
  delete withKeys.context
  delete withKeys.declared
  const prepared = prepareCardioSessionPlan({
    structure: withKeys,
    description: draft.description ?? undefined,
    targetDistanceKm: draft.targetDistanceKm ?? undefined,
    targetDurationMin: draft.targetDurationMin ?? undefined,
    targetPace: draft.targetPace ?? undefined,
  })
  return {
    version: /** @type {1} */ (1),
    source: /** @type {'blocks_v1' | 'text'} */ (mode === 'free_text' ? 'text' : 'blocks_v1'),
    columns: {
      description: prepared.description,
      structure: prepared.structure,
      planned_structure: prepared.planned_structure,
      target_distance_km: prepared.target_distance_km ?? null,
      target_duration_min: prepared.target_duration_min ?? null,
      target_pace: prepared.target_pace ?? null,
      activity_type: storage.activity_type,
      training_type: withKeys.trainingType ?? storage.training_type,
    },
    estimate: null,
    totals: null,
    warnings: [],
    v1Totals: prepared.totals,
  }
}

/**
 * ¿El borrador es un plan por pasos? (`sections`, aunque falten `mode` y `version`).
 * @param {any} structure
 * @returns {boolean}
 */
export function isCardioDraftV2(structure) {
  return isObject(structure) && Array.isArray(structure.sections) && structure.mode !== 'free_text'
}

/**
 * Prepara lo que se guarda de una sesión de cardio. La usan el editor web y el
 * MCP, así que los dos guardan lo mismo para el mismo borrador.
 * - Plan por pasos (`structure.sections`): v2 completo (diseño §3.3, §3.6 y §4.3).
 * - Bloques v1 o texto libre: la ruta congelada de `prepareCardioSessionPlan`.
 *
 * Lanza `CardioPlanError` (con `issues`) si el plan no es válido o si el total
 * previsto contradice un total exacto.
 *
 * @param {CardioPlanDraft} draft
 * @param {{ previous?: any, context?: CardioPlanContext | null, makeId?: (prefix: string) => string }} [options]
 *   `previous`: la fila o la structure guardada (fusión por id y claves que se conservan).
 *   `context`: umbrales del atleta (`buildCardioPlanContext`); `null` lo quita; sin pasarlo se mantiene el guardado.
 * @returns {PreparedCardioPlan}
 */
export function prepareCardioPlan(draft, { previous = null, context = undefined, makeId = makeCardioNodeId } = {}) {
  const input = isObject(draft) ? draft : {}
  const structure = isObject(input.structure) ? input.structure : null
  if (isCardioDraftV2(structure)) return prepareV2(input, structure, { previous, context, makeId })
  return prepareV1(input, structure ?? { mode: 'free_text' }, { previous })
}
