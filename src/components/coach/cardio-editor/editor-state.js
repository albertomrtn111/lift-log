// Estado del editor de sesiones de cardio por pasos (useReducer). JS puro y
// sin llamadas al servidor: abre cualquier fila guardada (pasos v2, bloques v1,
// texto libre o vacía), aplica los cambios del entrenador y prepara lo que se
// guarda con la misma función que el servidor (`prepareCardioPlan`). La vista
// previa sale de `buildCardioSessionView` sobre la fila preparada, igual que la
// ficha del atleta. Diseño docs/cardio-builder/diseno.md §1.1, §4 y §5.
//
// Lo prueban scripts/cardio-editor-state.test.mjs (node) y el banco de pruebas
// del navegador (scripts/cardio-editor-browser.mjs).

import { cardioPlanInput, normalizeCardioPlanV2, readCardioPlan } from '../../../lib/cardio/plan-model.js'
import { buildCardioSessionView, cardioViewToText, shortItemText } from '../../../lib/cardio/session-view.js'
import { CardioPlanError, coerceCardioDraft, makeCardioNodeId, prepareCardioPlan } from '../../../lib/cardio/plan-write.js'
import { buildCardioPreset, defaultPresetFor, HYROX_DIVISIONS, listCardioPresets } from '../../../lib/cardio/plan-presets.js'
import { computePlanEstimate } from '../../../lib/cardio/plan-totals.js'
import { cardioSessionTypeDef, cardioSportDef, resolveCardioCategory } from '../../../lib/cardio/taxonomy.js'
import { formatDecimal, formatTotalDistance, formatTotalDuration, parseDecimal, positiveOrNull } from '../../../lib/cardio/plan-format.js'
import { applyHyroxLoads, linkStations } from './stations.js'

/**
 * @typedef {import('../../../lib/cardio/plan-model.js').CardioPlanInput} CardioPlanInput
 * @typedef {import('../../../lib/cardio/plan-model.js').CardioSection} CardioSection
 * @typedef {import('../../../lib/cardio/plan-model.js').CardioStep} CardioStep
 * @typedef {import('../../../lib/cardio/plan-model.js').CardioRepeat} CardioRepeat
 * @typedef {import('../../../lib/cardio/plan-targets.js').CardioPlanContext} CardioPlanContext
 * @typedef {import('../../../lib/cardio/plan-write.js').CardioPlanIssue} CardioPlanIssue
 * @typedef {import('../../../lib/cardio/plan-write.js').CardioPlanDraft} CardioPlanDraft
 * @typedef {import('../../../lib/cardio/plan-write.js').PreparedCardioPlan} PreparedCardioPlan
 * @typedef {import('../../../lib/cardio/session-view.js').CardioSessionView} CardioSessionView
 *
 * @typedef {'steps' | 'text'} CardioEditorMode
 * @typedef {import('./stations.js').StationCatalog} StationCatalog
 *
 * División, categoría y mitad del esqueleto de Hyrox cargado (no se guarda: solo
 * sirve para regenerar el esqueleto o cambiar las cargas).
 * @typedef {object} CardioEditorHyrox
 * @property {'open' | 'pro' | 'doubles'} division
 * @property {'women' | 'men' | 'mixed'} category
 * @property {'first' | 'second'} half
 *
 * Plantilla propia que se ofrece en «Empezar desde…».
 * @typedef {object} CardioEditorTemplate
 * @property {string} id
 * @property {string} name
 * @property {any} structure            `training_templates.structure` (v2, v1 o texto libre)
 * @property {string | null} [description]
 * @property {string | null} [activity_type]
 * @property {string | null} [training_type]
 *
 * @typedef {object} CardioEditorState
 * @property {'session' | 'template'} variant
 * @property {string} sport
 * @property {string | null} sessionType
 * @property {string} name                 nombre escrito por el entrenador (vacío: se usa el automático)
 * @property {boolean} nameTouched
 * @property {CardioEditorMode} mode
 * @property {CardioSection[]} sections    borrador de los pasos, con ids
 * @property {25 | 50 | null} poolLength
 * @property {string} description          indicaciones para el atleta (por pasos)
 * @property {string} freeText             el entrenamiento (texto libre)
 * @property {string} textDistance         km escritos a mano en texto libre
 * @property {string} textDuration         minutos escritos a mano en texto libre
 * @property {string} coachNotes
 * @property {{ distance_m: number | null, duration_s: number | null }} declared  total previsto (por pasos)
 * @property {string | null} presetKey
 * @property {string | null} presetSnapshot  pasos del esqueleto tal como se cargó (para saber si se ha tocado)
 * @property {CardioSection[] | null} stashedSections  pasos guardados en memoria al pasar a texto
 * @property {string | null} previousText  texto que había al pasar de texto a pasos (solo de referencia)
 * @property {string | null} expectedUpdatedAt
 * @property {'new' | 'steps' | 'blocks_v1' | 'text' | 'empty'} origin
 * @property {CardioPlanContext | null} context  umbrales con los que se abrió (los de `contextSport`)
 * @property {string} contextSport             deporte de `context`
 * @property {Record<string, CardioPlanContext | null> | null} contexts  umbrales de cada deporte, si se pudieron leer
 * @property {CardioEditorHyrox | null} hyrox   opciones del esqueleto de Hyrox cargado
 * @property {StationCatalog | null} catalog     catálogo de ejercicios (solo lectura) para enlazar las estaciones
 * @property {(prefix: string) => string} makeId
 *
 * Lo que devuelve el editor al guardar (WP5 lo guarda con `prepareCardioPlan`).
 * @typedef {object} CardioEditorPayload
 * @property {string} name
 * @property {any} structure          borrador: v2 `{ sport, sessionType, description, pool_length_m?, declared?, sections }` o texto libre `{ mode: 'free_text', sport, sessionType, description }`
 * @property {string} description     indicaciones (por pasos) o el entrenamiento (texto libre)
 * @property {string} coachNotes
 * @property {{ distance_m: number | null, duration_s: number | null }} declared  total previsto (por pasos) o la distancia y el tiempo escritos (texto libre)
 * @property {string | null} expectedUpdatedAt
 * @property {CardioEditorMode} mode
 * @property {string} sport
 * @property {string | null} sessionType
 * @property {CardioPlanDraft} draft  listo para `prepareCardioPlan(draft, { previous, context })`
 */

/** Clave del navegador con el último modo usado por el entrenador. */
export const CARDIO_EDITOR_MODE_KEY = 'nt-cardio-editor-mode'
/** Clave del navegador que recuerda «Usar el editor anterior». */
export const CARDIO_LEGACY_EDITOR_KEY = 'nt-cardio-editor-legacy'
/** Estaciones, EMOM, AMRAP y esqueletos de Hyrox (entrega 4.2): Híbrido se ofrece al crear. */
export const HYBRID_EDITOR_READY = true

/** Opciones de Hyrox por defecto: Open mujer, primeras 4 estaciones en la media simulación. */
export const DEFAULT_HYROX = Object.freeze({ division: 'open', category: 'women', half: 'first' })

const SECTION_ORDER = { warmup: 0, main: 1, cooldown: 2 }

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function trimOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

/** Deportes que ofrece el selector (Híbrido solo si ya es la sesión que se edita). */
export function editorSports(current) {
  return ['run', 'bike', 'swim', 'hybrid', 'other'].filter((key) => key !== 'hybrid' || HYBRID_EDITOR_READY || current === 'hybrid')
}

/** Esqueletos que se ofrecen en «Empezar desde…» para un deporte. */
export function editorPresets(sport) {
  return listCardioPresets(sport).filter((preset) => !preset.hyrox || HYBRID_EDITOR_READY)
}

// --- Pasos nuevos ya rellenos ---------------------------------------------

const ACTIVE_LABELS = { run: 'Correr', bike: 'Pedalear', swim: 'Nadar', hybrid: 'Correr', other: 'Actividad' }

/** Nombre del tipo de paso «activo» en un deporte («Correr», «Pedalear»…). */
export function activeStepLabel(sport) {
  return ACTIVE_LABELS[sport] ?? 'Actividad'
}

const easyTarget = () => ({ type: 'text', text: 'suave' })

/**
 * Paso nuevo ya relleno según su tipo, su bloque y el deporte (diseño §1.1):
 * calentamiento 15 min suave, vuelta a la calma 10 min suave, correr 1 km,
 * recuperar 2 min, descanso 1 min (20 s en natación) y estación 10 repeticiones.
 * @param {CardioStep['type']} type
 * @param {{ sport: string, sectionKind?: string, makeId?: (prefix: string) => string }} env
 * @returns {CardioStep}
 */
export function newStep(type, { sport, sectionKind = 'main', makeId = makeCardioNodeId }) {
  const id = makeId('st')
  const swim = sport === 'swim'
  switch (type) {
    case 'recovery':
      return swim
        ? { id, type, duration: { type: 'distance', value: 50 }, targets: [easyTarget()] }
        : { id, type, duration: { type: 'time', value: 120 }, targets: [{ type: 'text', text: sport === 'bike' ? 'suave' : 'trote suave' }] }
    case 'rest':
      return { id, type, duration: { type: 'time', value: swim ? 20 : 60 } }
    case 'station':
      return { id, type, exercise: { name: '', catalog_id: null }, duration: { type: 'reps', value: 10 } }
    case 'other':
      return { id, type, label: '', duration: { type: 'time', value: 300 } }
    default: {
      if (sectionKind === 'warmup') return { id, type: 'active', duration: swim ? { type: 'distance', value: 200 } : { type: 'time', value: 900 }, targets: [easyTarget()] }
      if (sectionKind === 'cooldown') return { id, type: 'active', duration: swim ? { type: 'distance', value: 100 } : { type: 'time', value: 600 }, targets: [easyTarget()] }
      if (swim) return { id, type: 'active', duration: { type: 'distance', value: 100 } }
      if (sport === 'bike') return { id, type: 'active', duration: { type: 'time', value: 300 } }
      if (sport === 'other') return { id, type: 'active', duration: { type: 'time', value: 600 } }
      return { id, type: 'active', duration: { type: 'distance', value: 1000 } }
    }
  }
}

/**
 * Repetición nueva con un paso de trabajo y su recuperación.
 * @param {{ sport: string, makeId?: (prefix: string) => string, nested?: boolean }} env
 * @returns {CardioRepeat}
 */
export function newRepeat({ sport, makeId = makeCardioNodeId, nested = false }) {
  const work = newStep('active', { sport, makeId })
  if (sport === 'swim') {
    return { id: makeId('rep'), type: 'repeat', format: 'rounds', times: nested ? 4 : 8, skip_last_recovery: false, items: [work, newStep('rest', { sport, makeId })] }
  }
  const recovery = sport === 'bike'
    ? { ...newStep('recovery', { sport, makeId }), duration: { type: 'time', value: 180 } }
    : newStep('recovery', { sport, makeId })
  return { id: makeId('rep'), type: 'repeat', format: 'rounds', times: nested ? 3 : 4, skip_last_recovery: true, items: [work, recovery] }
}

function newSection(kind, { sport, makeId, title }) {
  /** @type {CardioSection} */
  const section = { id: makeId('sec'), kind, items: [newStep('active', { sport, sectionKind: kind, makeId })] }
  if (title) section.title = title
  return section
}

// Esqueleto sencillo para los tipos que no tienen uno en plan-presets.js.
function fallbackSections(sport, sessionType, makeId) {
  const type = cardioSessionTypeDef(sport, sessionType)
  const soft = type?.soft ?? sport === 'other'
  if (sport === 'hybrid') {
    // Técnica de estaciones (o sin tipo): 3 rondas de una estación por elegir
    const station = newStep('station', { sport, makeId })
    return [{ id: makeId('sec'), kind: 'main', items: [{ id: makeId('rep'), type: 'repeat', format: 'rounds', times: 3, skip_last_recovery: false, items: [station] }] }]
  }
  /** @type {CardioStep} */
  const step = sport === 'swim'
    ? { id: makeId('st'), type: 'active', duration: { type: 'distance', value: 1000 }, targets: [soft ? easyTarget() : { type: 'rpe', min: 6, max: 7 }] }
    : {
        id: makeId('st'), type: 'active',
        duration: { type: 'time', value: sport === 'bike' ? 3600 : 2700 },
        targets: [soft ? (sport === 'other' ? { type: 'rpe', min: 4, max: 5 } : { type: 'zone', metric: 'hr', min: 2, max: 2 }) : { type: 'rpe', min: 6, max: 7 }],
      }
  return [{ id: makeId('sec'), kind: 'main', items: [step] }]
}

// Copia con ids nuevos (los esqueletos y las plantillas traen ids fijos).
function withFreshIds(sections, makeId) {
  const items = (list) => list.map((item) => (item.type === 'repeat'
    ? { ...item, id: makeId('rep'), items: items(item.items) }
    : { ...clone(item), id: makeId('st') }))
  return sections.map((section) => ({ ...section, id: makeId('sec'), items: items(section.items ?? []) }))
}

// --- Abrir ------------------------------------------------------------------

function readStoredMode(lastMode) {
  return lastMode === 'text' ? 'text' : 'steps'
}

/**
 * Umbrales del atleta para un deporte: los de `contexts` si se leyeron; si no,
 * los de apertura solo si son de ese deporte. Nunca los de otro deporte.
 * @param {Pick<CardioEditorState, 'context' | 'contextSport' | 'contexts' | 'sport'>} state
 * @param {string} [sport]
 * @returns {CardioPlanContext | null}
 */
export function editorContext(state, sport = state.sport) {
  if (state.contexts) return state.contexts[sport] ?? null
  return sport === state.contextSport ? state.context ?? null : null
}

/**
 * Estado inicial del editor para una fila guardada (o null para una sesión nueva).
 * Las indicaciones salen de `readCardioPlan().message`, ya sin resúmenes
 * automáticos; las notas, de `coach_notes || notes || structure.notes`.
 *
 * `contexts` (umbrales de cada deporte) manda sobre `context`: así la vista
 * previa y los esqueletos usan siempre los del deporte elegido en el editor.
 *
 * @param {{ initial?: Partial<CardioPlanInput> | null, variant?: 'session' | 'template', context?: CardioPlanContext | null,
 *   contexts?: Record<string, CardioPlanContext | null> | null,
 *   lastMode?: string | null, makeId?: (prefix: string) => string, sport?: string, catalog?: StationCatalog | null }} [options]
 * @returns {CardioEditorState}
 */
export function createEditorState({ initial = null, variant = 'session', context = null, contexts = null, lastMode = null, makeId = makeCardioNodeId, sport: startSport, catalog = null } = {}) {
  /** @type {CardioEditorState} */
  const base = {
    variant,
    sport: startSport && cardioSportDef(startSport) ? startSport : 'run',
    sessionType: null,
    name: '',
    nameTouched: false,
    mode: readStoredMode(lastMode),
    sections: [],
    poolLength: null,
    description: '',
    freeText: '',
    textDistance: '',
    textDuration: '',
    coachNotes: '',
    declared: { distance_m: null, duration_s: null },
    presetKey: null,
    presetSnapshot: null,
    stashedSections: null,
    previousText: null,
    expectedUpdatedAt: null,
    origin: 'new',
    context: context ?? null,
    contextSport: 'run',
    contexts: isObject(contexts) ? contexts : null,
    hyrox: null,
    catalog: catalog ?? null,
    makeId,
  }
  base.contextSport = base.sport
  if (base.sport === 'swim') base.poolLength = 25
  if (!initial) return base

  const input = cardioPlanInput(initial)
  const read = readCardioPlan(input)
  const view = buildCardioSessionView(input)
  const structure = isObject(input.structure) ? input.structure : {}
  // En «Otro» sin nombre guardado vale la actividad escrita («Gimnasio»)
  const name = trimOrEmpty(input.name) || (view.category.sport === 'other' && view.category.label !== 'Otro' ? view.category.label : '')
  const state = {
    ...base,
    sport: view.category.sport,
    sessionType: view.category.sessionType,
    name,
    nameTouched: Boolean(name),
    coachNotes: trimOrEmpty(input.coach_notes) || trimOrEmpty(input.notes) || trimOrEmpty(structure.notes),
    expectedUpdatedAt: input.updated_at ?? null,
    origin: read.source,
    // Al editar, el contexto guardado manda si no llega otro
    context: context ?? (isObject(read.plan?.context) ? read.plan.context : null),
    contextSport: view.category.sport,
  }
  state.poolLength = state.sport === 'swim' ? ([25, 50].includes(Number(read.plan?.pool_length_m)) ? Number(read.plan?.pool_length_m) : 25) : null
  if (read.plan) {
    const declared = read.plan.declared
    return {
      ...state,
      mode: 'steps',
      sections: clone(read.plan.sections),
      description: read.message ?? '',
      // v2: lo previsto; v1: los target_* que cuentan como previstos (cálculo incompleto)
      declared: read.source === 'steps'
        ? { distance_m: positiveOrNull(declared?.distance_m), duration_s: positiveOrNull(declared?.duration_s) }
        : {
            distance_m: view.totals.distance.declared ? view.totals.distance.value : null,
            duration_s: view.totals.duration.declared ? view.totals.duration.value : null,
          },
    }
  }
  if (read.source === 'text') {
    return {
      ...state,
      mode: 'text',
      freeText: read.freeText ?? '',
      // Un 0 guardado es «sin dato»; la distancia conserva los metros (21,097 km).
      textDistance: positiveOrNull(input.target_distance_km) !== null ? formatDecimal(Number(input.target_distance_km), 3) : '',
      textDuration: positiveOrNull(input.target_duration_min) !== null ? formatDecimal(Number(input.target_duration_min), 1) : '',
    }
  }
  return state
}

/** Estado a partir de una plantilla: como una sesión nueva con sus pasos. */
function templateInput(template) {
  return cardioPlanInput({
    name: template.name,
    structure: template.structure,
    planned_structure: template.structure,
    description: template.description ?? null,
    activity_type: template.activity_type ?? null,
    training_type: template.training_type ?? null,
  })
}

// --- Árbol de pasos -------------------------------------------------------

/**
 * Aplica `fn` a cada lista de pasos (la de cada bloque y la de cada
 * repetición), de dentro afuera. Lo que no cambia conserva su identidad, así
 * las filas memorizadas no se vuelven a pintar.
 * @param {CardioSection[]} sections
 * @param {(ownerId: string, items: any[], depth: number) => any[]} fn
 * @returns {CardioSection[]}
 */
function mapLists(sections, fn) {
  const walk = (ownerId, items, depth) => {
    let changed = false
    const mapped = items.map((item) => {
      if (item.type !== 'repeat') return item
      const inner = walk(item.id, item.items, depth + 1)
      if (inner === item.items) return item
      changed = true
      return { ...item, items: inner }
    })
    return fn(ownerId, changed ? mapped : items, depth)
  }
  let any = false
  const next = sections.map((section) => {
    const items = walk(section.id, section.items, 0)
    if (items === section.items) return section
    any = true
    return { ...section, items }
  })
  return any ? next : sections
}

/**
 * Dónde está un paso o repetición: lista que lo contiene, posición y
 * profundidad (repeticiones que lo rodean).
 * @param {CardioSection[]} sections
 * @param {string} id
 * @returns {{ node: any, ownerId: string, index: number, depth: number, length: number, sectionKind: string, parentRepeat: any | null } | null}
 */
export function locateNode(sections, id) {
  for (const section of sections) {
    const found = findIn(section.items, id, section.id, 0, section.kind, null)
    if (found) return found
  }
  return null
}

function findIn(items, id, ownerId, depth, sectionKind, parentRepeat) {
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    if (item.id === id) return { node: item, ownerId, index, depth, length: items.length, sectionKind, parentRepeat }
    if (item.type === 'repeat') {
      const found = findIn(item.items, id, item.id, depth + 1, sectionKind, item)
      if (found) return found
    }
  }
  return null
}

function repeatDepth(item) {
  if (item.type !== 'repeat') return 0
  return 1 + Math.max(0, ...item.items.map(repeatDepth))
}

/** ¿Se puede meter este paso o repetición en una repetición nueva? (máximo 2 niveles) */
export function canWrapNode(sections, id) {
  const found = locateNode(sections, id)
  if (!found) return false
  if (found.parentRepeat && ['emom', 'amrap'].includes(found.parentRepeat.format)) return false
  return found.depth + 1 + repeatDepth(found.node) <= 2
}

function patchObject(item, patch) {
  const next = { ...item }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  return next
}

function updateNode(sections, id, update) {
  return mapLists(sections, (_, items) => {
    const index = items.findIndex((item) => item.id === id)
    if (index < 0) return items
    const next = [...items]
    next[index] = update(items[index])
    return next
  })
}

function changeList(sections, ownerId, change) {
  const owner = sections.find((section) => section.id === ownerId)
  if (owner) return sections.map((section) => (section.id === ownerId ? { ...section, items: change(section.items) } : section))
  return mapLists(sections, (listOwner, items) => (listOwner === ownerId ? change(items) : items))
}

function reid(item, makeId) {
  return item.type === 'repeat'
    ? { ...clone(item), id: makeId('rep'), items: item.items.map((child) => reid(child, makeId)) }
    : { ...clone(item), id: makeId('st') }
}

function sortSections(sections) {
  return [...sections].sort((a, b) => SECTION_ORDER[a.kind] - SECTION_ORDER[b.kind])
}

function nextMainTitle(sections) {
  const mains = sections.filter((section) => section.kind === 'main').length
  return `Bloque ${String.fromCharCode(65 + Math.min(mains, 25))}`
}

// --- Reducer ----------------------------------------------------------------

function loadSections(state, sections, extra = {}) {
  return { ...state, sections, stashedSections: null, ...extra }
}

function presetSections(state, key, hyrox = null) {
  const def = listCardioPresets().find((preset) => preset.key === key)
  const options = def?.hyrox ? { ...DEFAULT_HYROX, ...(state.hyrox ?? {}), ...(hyrox ?? {}) } : null
  const preset = buildCardioPreset(key, { context: editorContext(state, def?.sport ?? state.sport), ...(options ?? {}) })
  const sections = linkStations(withFreshIds(preset.sections, state.makeId), state.catalog)
  return { preset, sections, hyrox: preset.hyrox && options ? { ...preset.hyrox, half: options.half === 'second' ? 'second' : 'first' } : null }
}

/**
 * Opciones de Hyrox tras un cambio: «Mixto» solo existe en Dobles (elegirlo
 * pasa a Dobles; salir de Dobles con Mixto pasa a Hombre, que tiene las mismas cargas).
 * @param {CardioEditorHyrox | null} current
 * @param {Partial<CardioEditorHyrox>} patch
 * @returns {CardioEditorHyrox}
 */
export function nextHyroxChoice(current, patch = {}) {
  const merged = { ...DEFAULT_HYROX, ...(current ?? {}), ...patch }
  let division = HYROX_DIVISIONS.some((item) => item.key === merged.division) ? merged.division : 'open'
  let category = ['women', 'men', 'mixed'].includes(merged.category) ? merged.category : 'women'
  if (patch.category === 'mixed') division = 'doubles'
  if (category === 'mixed' && division !== 'doubles') category = 'men'
  return { division, category, half: merged.half === 'second' ? 'second' : 'first' }
}

/** ¿El esqueleto cargado sigue sin tocar? (cambiar de tipo lo sustituye). */
export function isPristinePreset(state) {
  return state.presetSnapshot !== null && JSON.stringify(state.sections) === state.presetSnapshot
}

function hasSteps(sections) {
  return sections.some((section) => section.items.length > 0)
}

// Al elegir tipo: si el plan está vacío o es el esqueleto sin tocar, se carga el del tipo nuevo.
function skeletonFor(state, sport, sessionType) {
  const key = defaultPresetFor(sport, sessionType)
  if (key && editorPresets(sport).some((preset) => preset.key === key)) {
    const { preset, sections, hyrox } = presetSections({ ...state, sport }, key)
    return { sections, presetKey: key, presetSnapshot: JSON.stringify(sections), hyrox, poolLength: sport === 'swim' ? preset.pool_length_m ?? state.poolLength ?? 25 : null }
  }
  const sections = fallbackSections(sport, sessionType, state.makeId)
  return { sections, presetKey: null, presetSnapshot: JSON.stringify(sections), hyrox: null, poolLength: sport === 'swim' ? state.poolLength ?? 25 : null }
}

/**
 * Texto de los pasos para pasar a «Texto libre»: la vista del atleta en líneas
 * seguida de las indicaciones.
 * @param {CardioEditorState} state
 * @returns {string}
 */
export function stepsAsText(state) {
  const view = buildCardioSessionView(rawPreviewRow({ ...state, description: '' }))
  const steps = cardioViewToText(view, { header: false, notes: false })
  return [steps, state.description.trim()].filter(Boolean).join('\n\n')
}

/**
 * @param {CardioEditorState} state
 * @param {{ type: string, [key: string]: any }} action
 * @returns {CardioEditorState}
 */
export function editorReducer(state, action) {
  const { makeId } = state
  switch (action.type) {
    case 'sport': {
      const sport = action.sport
      if (!cardioSportDef(sport) || sport === state.sport) return state
      const sessionType = cardioSessionTypeDef(sport, state.sessionType) ? state.sessionType : null
      const next = { ...state, sport, sessionType, poolLength: sport === 'swim' ? state.poolLength ?? 25 : null, hyrox: sport === 'hybrid' ? state.hyrox : null }
      const replace = state.mode === 'steps' && (!hasSteps(state.sections) || isPristinePreset(state))
      if (!replace) return next
      if (sport === 'other' || sessionType) return { ...next, ...skeletonFor(next, sport, sessionType) }
      return { ...next, sections: [], presetKey: null, presetSnapshot: null, hyrox: null }
    }
    case 'sessionType': {
      const sessionType = action.sessionType && cardioSessionTypeDef(state.sport, action.sessionType) ? action.sessionType : null
      if (sessionType === state.sessionType) return state
      const next = { ...state, sessionType }
      if (state.mode !== 'steps' || !sessionType) return next
      if (!hasSteps(state.sections) || isPristinePreset(state)) return { ...next, ...skeletonFor(next, state.sport, sessionType) }
      return next
    }
    case 'name': {
      const name = String(action.name ?? '')
      return { ...state, name, nameTouched: name.trim() !== '' }
    }
    case 'field': {
      if (!['description', 'freeText', 'textDistance', 'textDuration', 'coachNotes'].includes(action.field)) return state
      return { ...state, [action.field]: String(action.value ?? '') }
    }
    case 'pool':
      return { ...state, poolLength: action.poolLength === 50 ? 50 : 25 }
    case 'declared': {
      const declared = { ...state.declared }
      if ('distance_m' in action) declared.distance_m = positiveOrNull(action.distance_m)
      if ('duration_s' in action) declared.duration_s = positiveOrNull(action.duration_s)
      return { ...state, declared }
    }
    case 'mode': {
      if (action.mode === state.mode) return state
      if (action.mode === 'text') {
        const text = hasSteps(state.sections) ? stepsAsText(state) : state.description
        const view = buildCardioSessionView(rawPreviewRow(state))
        // Solo cifras seguras (exactas o escritas por el entrenador): en texto
        // libre se ven sin «≈», así que un estimado no pasa como dato.
        const sure = (total) => (total.declared || total.status === 'exact' ? total.value : null)
        const km = sure(view.totals.distance)
        const min = sure(view.totals.duration)
        return {
          ...state,
          mode: 'text',
          stashedSections: state.sections,
          freeText: state.freeText.trim() ? state.freeText : text,
          textDistance: state.textDistance || (km ? formatDecimal(km / 1000, 3) : ''),
          textDuration: state.textDuration || (min ? formatDecimal(Math.round(min / 60), 0) : ''),
        }
      }
      const previousText = state.freeText.trim() || null
      if (state.stashedSections && hasSteps(state.stashedSections)) {
        return { ...state, mode: 'steps', sections: state.stashedSections, stashedSections: null, previousText }
      }
      const skeleton = state.sessionType || state.sport === 'other' ? skeletonFor(state, state.sport, state.sessionType) : { sections: state.sections }
      return { ...state, mode: 'steps', ...skeleton, stashedSections: null, previousText }
    }
    case 'dismissPreviousText':
      return { ...state, previousText: null }
    case 'loadPreset': {
      const { preset, sections, hyrox } = presetSections(state, action.key)
      return loadSections(state, sections, {
        hyrox,
        sport: preset.sport,
        sessionType: preset.sessionType,
        mode: 'steps',
        presetKey: preset.key,
        presetSnapshot: JSON.stringify(sections),
        poolLength: preset.sport === 'swim' ? preset.pool_length_m ?? 25 : null,
      })
    }
    case 'loadTemplate': {
      const template = action.template
      const input = templateInput(template)
      const read = readCardioPlan(input)
      const category = resolveCardioCategory(input)
      const common = { sport: category.sport, sessionType: category.sessionType, presetKey: null, presetSnapshot: null, hyrox: null }
      if (read.plan) {
        const sections = withFreshIds(read.plan.sections, makeId)
        return loadSections(state, sections, {
          ...common,
          mode: 'steps',
          description: state.description.trim() ? state.description : read.message ?? '',
          poolLength: category.sport === 'swim' ? ([25, 50].includes(Number(read.plan.pool_length_m)) ? Number(read.plan.pool_length_m) : 25) : null,
          declared: {
            distance_m: positiveOrNull(read.plan.declared?.distance_m),
            duration_s: positiveOrNull(read.plan.declared?.duration_s),
          },
        })
      }
      return { ...state, ...common, mode: 'text', freeText: read.freeText ?? '', stashedSections: state.sections }
    }
    case 'hyrox': {
      // División, categoría o mitad del esqueleto de Hyrox cargado
      if (!state.hyrox || !state.presetKey) return state
      const hyrox = nextHyroxChoice(state.hyrox, action.patch ?? {})
      const same = hyrox.division === state.hyrox.division && hyrox.category === state.hyrox.category && hyrox.half === state.hyrox.half
      if (same) return state
      const halfChanged = hyrox.half !== state.hyrox.half
      if (isPristinePreset(state) || (halfChanged && action.replace)) {
        // Sin tocar (o confirmado): se vuelve a generar el esqueleto
        const { sections } = presetSections(state, state.presetKey, hyrox)
        return { ...state, sections, hyrox, presetSnapshot: JSON.stringify(sections), stashedSections: null }
      }
      // Otra mitad sobre pasos tocados: el editor pide confirmación antes (replace)
      if (halfChanged) return state
      // Pasos tocados: solo cambian las cargas de las estaciones de Hyrox
      return { ...state, hyrox, sections: applyHyroxLoads(state.sections, { ...hyrox, presetKey: state.presetKey }) }
    }
    case 'catalog': {
      // Llega el catálogo: se enlazan las estaciones que se llaman igual
      const catalog = action.catalog ?? null
      const pristine = isPristinePreset(state)
      const sections = linkStations(state.sections, catalog)
      return {
        ...state,
        catalog,
        sections,
        presetSnapshot: pristine && sections !== state.sections ? JSON.stringify(sections) : state.presetSnapshot,
      }
    }
    case 'addSection': {
      const kind = action.kind
      if (!(kind in SECTION_ORDER)) return state
      if (kind !== 'main' && state.sections.some((section) => section.kind === kind)) return state
      let sections = state.sections
      let title
      if (kind === 'main' && sections.some((section) => section.kind === 'main')) {
        title = nextMainTitle(sections)
        // Con dos partes principales, la primera pasa a llamarse «Bloque A»
        const first = sections.find((section) => section.kind === 'main' && !section.title)
        if (first) sections = sections.map((section) => (section === first ? { ...section, title: 'Bloque A' } : section))
      }
      return { ...state, sections: sortSections([...sections, newSection(kind, { sport: state.sport, makeId, title })]) }
    }
    case 'removeSection':
      return { ...state, sections: state.sections.filter((section) => section.id !== action.id) }
    case 'section': {
      return {
        ...state,
        sections: state.sections.map((section) => (section.id === action.id ? patchObject(section, action.patch ?? {}) : section)),
      }
    }
    case 'addStep': {
      const owner = locateOwnerKind(state.sections, action.ownerId)
      if (!owner) return state
      const step = newStep(action.stepType ?? 'active', { sport: state.sport, sectionKind: owner.inRepeat ? 'main' : owner.kind, makeId })
      return { ...state, sections: changeList(state.sections, action.ownerId, (items) => [...items, step]) }
    }
    case 'addRepeat': {
      const owner = locateOwnerKind(state.sections, action.ownerId)
      if (!owner || owner.depth >= 2) return state
      const repeat = newRepeat({ sport: state.sport, makeId, nested: owner.depth >= 1 })
      return { ...state, sections: changeList(state.sections, action.ownerId, (items) => [...items, repeat]) }
    }
    case 'update': {
      const patch = action.patch ?? {}
      return { ...state, sections: updateNode(state.sections, action.id, (item) => normalizeEdited(patchObject(item, patch), item, state.sport)) }
    }
    case 'remove':
      return { ...state, sections: mapLists(state.sections, (_, items) => (items.some((item) => item.id === action.id) ? items.filter((item) => item.id !== action.id) : items)) }
    case 'duplicate':
      return {
        ...state,
        sections: mapLists(state.sections, (_, items) => {
          const index = items.findIndex((item) => item.id === action.id)
          if (index < 0) return items
          const next = [...items]
          next.splice(index + 1, 0, reid(items[index], makeId))
          return next
        }),
      }
    case 'move': {
      const delta = action.delta < 0 ? -1 : 1
      return {
        ...state,
        sections: mapLists(state.sections, (_, items) => {
          const index = items.findIndex((item) => item.id === action.id)
          const target = index + delta
          if (index < 0 || target < 0 || target >= items.length) return items
          const next = [...items]
          ;[next[index], next[target]] = [next[target], next[index]]
          return next
        }),
      }
    }
    case 'wrap': {
      if (!canWrapNode(state.sections, action.id)) return state
      return {
        ...state,
        sections: mapLists(state.sections, (_, items) => {
          const index = items.findIndex((item) => item.id === action.id)
          if (index < 0) return items
          const next = [...items]
          next[index] = { id: makeId('rep'), type: 'repeat', format: 'rounds', times: 2, skip_last_recovery: true, items: [items[index]] }
          return next
        }),
      }
    }
    case 'unwrap': {
      // Un paso de una repetición sale detrás de ella; una repetición se deshace en sus pasos.
      const found = locateNode(state.sections, action.id)
      if (!found) return state
      if (found.node.type === 'repeat') {
        return {
          ...state,
          sections: mapLists(state.sections, (_, items) => {
            const index = items.findIndex((item) => item.id === action.id)
            if (index < 0) return items
            return [...items.slice(0, index), ...items[index].items, ...items.slice(index + 1)]
          }),
        }
      }
      if (!found.parentRepeat) return state
      const parentId = found.parentRepeat.id
      return {
        ...state,
        sections: mapLists(state.sections, (_, items) => {
          const index = items.findIndex((item) => item.id === parentId)
          if (index < 0) return items
          const repeat = items[index]
          const rest = repeat.items.filter((item) => item.id !== action.id)
          const after = [...items.slice(0, index), ...(rest.length ? [{ ...repeat, items: rest }] : []), found.node, ...items.slice(index + 1)]
          return after
        }),
      }
    }
    default:
      return state
  }
}

function locateOwnerKind(sections, ownerId) {
  const section = sections.find((item) => item.id === ownerId)
  if (section) return { kind: section.kind, depth: 0, inRepeat: false }
  const found = locateNode(sections, ownerId)
  if (!found || found.node.type !== 'repeat') return null
  return { kind: found.sectionKind, depth: found.depth + 1, inRepeat: true }
}

// Arreglos que el editor hace solo al cambiar de tipo: un descanso parado no
// lleva distancia ni objetivos, y solo una estación va por repeticiones o calorías.
function normalizeEdited(item, before, sport) {
  if (item.type === 'repeat') return item
  if (item.type === 'rest') {
    // Al pasar a descanso parado se quitan la distancia y los objetivos
    const rest = { ...item }
    if (before.type !== 'rest') delete rest.targets
    if (rest.duration?.type === 'distance') rest.duration = { type: 'time', value: sport === 'swim' ? 20 : 60 }
    return rest
  }
  if (item.type !== 'station' && ['reps', 'calories'].includes(item.duration?.type)) return { ...item, duration: { type: 'time', value: 60 } }
  return item
}

// --- Nombre, borrador y preparación ----------------------------------------

function mainItems(sections) {
  return sections.filter((section) => section.kind === 'main').flatMap((section) => section.items)
}

/**
 * Nombre automático: «Rodaje 45 min», «Series 6 × 1 km», «Tempo 20 min». En
 * «Otro» no hay nombre automático: lo escribe el entrenador.
 * @param {CardioEditorState} state
 * @returns {string}
 */
export function suggestedName(state) {
  if (state.sport === 'other') return ''
  const def = cardioSportDef(state.sport)
  const type = cardioSessionTypeDef(state.sport, state.sessionType)
  const hybrid = state.sport === 'hybrid'
  if (hybrid && state.sessionType === 'simulacion') {
    const division = state.hyrox ? HYROX_DIVISIONS.find((item) => item.key === state.hyrox?.division)?.label : null
    const base = state.presetKey === 'hyrox_half' ? 'Media simulación Hyrox' : 'Simulación Hyrox'
    return division ? `${base} (${division})` : base
  }
  const base = hybrid && type?.key === 'tecnica_estaciones' ? 'Técnica de estaciones' : type?.short ?? (hybrid ? 'Híbrido' : def?.label ?? 'Sesión')
  if (state.mode !== 'steps') return base
  const items = mainItems(state.sections)
  const pick = items.find((item) => item.type === 'repeat') ?? (items.length === 1 ? items[0] : null)
  if (!pick) return base
  // EMOM y AMRAP se nombran solos («EMOM 12 min», «AMRAP 20 min»)
  if (hybrid && pick.type === 'repeat' && (pick.format === 'emom' || pick.format === 'amrap')) {
    try {
      return shortItemText(pick, { sport: state.sport, context: editorContext(state) }, { withTarget: false }) ?? base
    } catch {
      return base
    }
  }
  let text = null
  try {
    text = shortItemText(pick, { sport: state.sport, context: editorContext(state) }, { withTarget: false })
  } catch {
    text = null
  }
  // Una estación sin nombre todavía no da nombre a la sesión
  if (!text || (hybrid && /\bestación\b/.test(text))) return base
  text = text.replace(/ \/ \d+:\d{2}$/, '')
  return text.length > 28 ? base : `${base} ${text}`
}

/**
 * Huella de lo que el entrenador puede cambiar, para saber si hay cambios sin
 * guardar al cerrar. El enlace automático con el catálogo no cuenta.
 * @param {CardioEditorState} state
 * @returns {string}
 */
export function editorDirtyKey(state) {
  return JSON.stringify({
    name: state.nameTouched ? state.name : null,
    sport: state.sport,
    sessionType: state.sessionType,
    mode: state.mode,
    sections: state.mode === 'steps' ? state.sections : state.stashedSections,
    poolLength: state.poolLength,
    description: state.description,
    freeText: state.mode === 'text' ? state.freeText : null,
    textDistance: state.mode === 'text' ? state.textDistance : null,
    textDuration: state.mode === 'text' ? state.textDuration : null,
    coachNotes: state.coachNotes,
    declared: state.declared,
  }, (key, value) => (key === 'catalog_id' ? undefined : value))
}

/** Nombre que se guarda: el escrito o el automático. */
export function sessionName(state) {
  return state.nameTouched ? state.name.trim() : suggestedName(state)
}

function draftStructure(state) {
  /** @type {any} */
  const structure = {
    sport: state.sport,
    sessionType: state.sessionType,
    description: state.description.trim(),
    sections: state.sections,
  }
  if (state.sport === 'swim' && state.poolLength) structure.pool_length_m = state.poolLength
  return structure
}

/**
 * Estimación de los pasos tal como están (aunque no sean válidos todavía).
 * @param {CardioEditorState} state
 */
export function editorEstimate(state) {
  try {
    const plan = normalizeCardioPlanV2(coerceCardioDraft({ ...draftStructure(state), mode: 'structured', version: 2 }), { sport: state.sport, sessionType: state.sessionType })
    return computePlanEstimate(plan, editorContext(state))
  } catch {
    return null
  }
}

/**
 * Qué magnitudes admiten total previsto: las que no salen exactas de los pasos.
 * @param {CardioEditorState} state
 * @returns {{ distance: boolean, duration: boolean }}
 */
export function declarableTotals(state) {
  const estimate = editorEstimate(state)
  return {
    distance: estimate?.distance_status !== 'exact',
    duration: estimate?.duration_status !== 'exact',
  }
}

/**
 * Borrador listo para `prepareCardioPlan`. En modo por pasos, el total previsto
 * de una magnitud que sale exacta se descarta (no se ofrece).
 * @param {CardioEditorState} state
 * @returns {CardioPlanDraft}
 */
export function editorDraft(state) {
  const customName = state.sport === 'other' ? sessionName(state) || null : null
  const coachNotes = state.coachNotes.trim()
  if (state.mode === 'text') {
    return {
      structure: { mode: 'free_text', sport: state.sport, sessionType: state.sessionType, description: state.freeText.trim() },
      description: state.freeText.trim(),
      targetDistanceKm: parseDecimal(state.textDistance.trim()) ?? null,
      targetDurationMin: parseDecimal(state.textDuration.trim()) ?? null,
      coachNotes,
      customName,
    }
  }
  const structure = draftStructure(state)
  const open = declarableTotals(state)
  const declared = {
    distance_m: open.distance ? state.declared.distance_m : null,
    duration_s: open.duration ? state.declared.duration_s : null,
  }
  if (declared.distance_m !== null || declared.duration_s !== null) structure.declared = declared
  return { structure, description: structure.description, coachNotes, customName }
}

function issue(where, path, message) {
  return { id: null, where, path, message }
}

// Comprobaciones del editor que no hace `prepareCardioPlan` (nombre y texto libre).
function editorIssues(state) {
  /** @type {CardioPlanIssue[]} */
  const issues = []
  if (state.sport === 'other' && !sessionName(state)) issues.push(issue('Nombre', 'name', 'Escribe el nombre de la sesión (pádel, elíptica…).'))
  if (state.mode === 'text') {
    if (!state.freeText.trim()) issues.push(issue('Entrenamiento', 'description', 'Escribe el entrenamiento.'))
    for (const [field, label] of [['textDistance', 'distancia'], ['textDuration', 'duración']]) {
      const text = state[field].trim()
      if (!text) continue
      const value = parseDecimal(text)
      if (value === null || value <= 0) issues.push(issue(label === 'distancia' ? 'Distancia' : 'Duración', field, `Escribe la ${label} con números mayores que cero (se admite coma).`))
    }
  }
  return issues
}

/**
 * Prepara lo que se guardaría, con la misma función que el servidor. No lanza:
 * devuelve los problemas con el paso que los causa.
 * @param {CardioEditorState} state
 * @param {{ previous?: any }} [options] la fila guardada (fusión por id y claves que se conservan)
 * @returns {{ prepared: PreparedCardioPlan | null, issues: CardioPlanIssue[], draft: CardioPlanDraft }}
 */
export function prepareEditorState(state, { previous = null } = {}) {
  const draft = editorDraft(state)
  const own = editorIssues(state)
  // En texto libre los problemas propios ya lo dicen todo (la ruta v1 repetiría el mismo)
  if (state.mode === 'text' && own.length) return { prepared: null, issues: own, draft }
  try {
    const prepared = prepareCardioPlan(draft, { previous, context: editorContext(state), makeId: state.makeId })
    return { prepared: own.length ? null : prepared, issues: own, draft }
  } catch (error) {
    if (error instanceof CardioPlanError) return { prepared: null, issues: [...own, ...error.issues], draft }
    const message = error instanceof Error ? error.message : 'No se ha podido preparar la sesión.'
    return { prepared: null, issues: [...own, issue('Sesión', 'session', message)], draft }
  }
}

/**
 * Fila que se va a guardar, para la vista previa: la misma entrada que tendrá
 * la ficha del atleta (`cardioPlanInput` de la fila guardada).
 * @param {CardioEditorState} state
 * @param {PreparedCardioPlan} prepared
 * @param {{ id?: string | null, date?: string | null }} [extra]
 * @returns {Record<string, any>}
 */
export function previewRow(state, prepared, { id = null, date = null } = {}) {
  const notes = state.coachNotes.trim() || null
  return {
    id,
    name: sessionName(state) || null,
    scheduled_date: date,
    ...prepared.columns,
    coach_notes: notes,
    notes,
    source_provider: null,
    updated_at: null,
  }
}

/**
 * Fila con los pasos tal como están, para enseñar algo mientras el plan aún no
 * es válido (y para pasar a texto).
 * @param {CardioEditorState} state
 * @returns {Record<string, any>}
 */
export function rawPreviewRow(state) {
  const notes = state.coachNotes.trim() || null
  const storage = state.mode === 'text'
    ? { mode: 'free_text', sport: state.sport, sessionType: state.sessionType, description: state.freeText.trim() }
    : {
        ...coerceCardioDraft(draftStructure(state)),
        mode: 'structured', version: 2,
        ...(editorContext(state) ? { context: editorContext(state) } : {}),
        ...(state.declared.distance_m || state.declared.duration_s ? { declared: state.declared } : {}),
      }
  return {
    name: sessionName(state) || null,
    structure: storage,
    description: state.mode === 'text' ? state.freeText : state.description,
    training_type: null,
    activity_type: state.sport === 'other' ? sessionName(state) || 'Otro' : null,
    target_distance_km: state.mode === 'text' ? parseDecimal(state.textDistance) : null,
    target_duration_min: state.mode === 'text' ? parseDecimal(state.textDuration) : null,
    coach_notes: notes,
    notes,
  }
}

/**
 * Vista del atleta de lo que se guardaría. Con un plan válido es exactamente
 * `buildCardioSessionView` de la fila preparada; si aún no es válido, la de los
 * pasos tal como están.
 * @param {CardioEditorState} state
 * @param {PreparedCardioPlan | null} prepared
 * @param {{ id?: string | null, date?: string | null }} [extra]
 * @returns {CardioSessionView}
 */
export function editorView(state, prepared, extra = {}) {
  if (prepared) return buildCardioSessionView(cardioPlanInput(previewRow(state, prepared, extra), { audience: 'athlete' }))
  try {
    return buildCardioSessionView(rawPreviewRow(state))
  } catch {
    return buildCardioSessionView({ name: sessionName(state) || null, structure: { sport: state.sport, sessionType: state.sessionType } })
  }
}

/**
 * Lo que devuelve el diálogo al guardar.
 * @param {CardioEditorState} state
 * @param {CardioPlanDraft} draft
 * @returns {CardioEditorPayload}
 */
export function editorPayload(state, draft) {
  const declared = state.mode === 'text'
    ? {
        distance_m: draft.targetDistanceKm ? Math.round(draft.targetDistanceKm * 1000) : null,
        duration_s: draft.targetDurationMin ? Math.round(draft.targetDurationMin * 60) : null,
      }
    : {
        distance_m: draft.structure?.declared?.distance_m ?? null,
        duration_s: draft.structure?.declared?.duration_s ?? null,
      }
  return {
    name: sessionName(state),
    structure: draft.structure,
    description: draft.description ?? '',
    coachNotes: draft.coachNotes ?? '',
    declared,
    expectedUpdatedAt: state.expectedUpdatedAt,
    mode: state.mode,
    sport: state.sport,
    sessionType: state.sessionType,
    draft,
  }
}

// --- Totales y «¿Cómo se calcula?» ------------------------------------------

/**
 * Línea corta de totales del editor: la de la vista, con «(previsto)» en lo
 * que es total previsto del entrenador.
 * @param {CardioSessionView} view
 * @returns {string | null}
 */
export function totalsLine(view) {
  const { distance, duration } = view.totals
  const parts = []
  if (view.category.sport === 'hybrid' && view.metricsText && !distance.declared) {
    parts.push(view.metricsText)
  } else {
    if (distance.text) parts.push(`${distance.text}${distance.declared ? ' (previsto)' : ''}`)
    if (duration.text) parts.push(`${duration.text}${duration.declared ? ' (previsto)' : ''}`)
  }
  return parts.length ? parts.join(' · ') : null
}

/**
 * Explicación en lenguaje llano de cómo salen los totales, sin colores de
 * aviso. Añade los avisos de la preparación (piscina, objetivos en texto…).
 * @param {CardioSessionView} view
 * @param {string[]} [warnings]
 * @returns {string[]}
 */
export function explainTotals(view, warnings = []) {
  const lines = []
  const estimate = view.estimate
  const sport = view.category.sport
  const basis = new Set(estimate?.basis ?? [])
  const { distance, duration } = view.totals
  if (estimate) {
    if (distance.declared) {
      const computed = estimate.distance_m
      const calc = computed && estimate.distance_status !== 'none'
        ? `${estimate.distance_status === 'partial' ? 'Solo con los pasos que tienen distancia salen' : basis.has('athlete_easy_pace') ? 'Con su ritmo suave saldrían unos' : 'Con los pasos saldrían unos'} ${formatTotalDistance(computed, { sport, approx: estimate.distance_status !== 'exact' })}; `
        : ''
      lines.push(`${calc}${calc ? 'se' : 'Se'} muestra la distancia que has previsto.`)
    } else if (estimate.distance_status === 'exact') {
      lines.push('La distancia es la suma de los pasos.')
    } else if (estimate.distance_status === 'estimated') {
      const parts = []
      if (basis.has('step_pace') || basis.has('athlete_zones')) parts.push('los tramos por tiempo se calculan con su ritmo')
      if (basis.has('athlete_easy_pace')) parts.push('los suaves, con el ritmo suave del atleta')
      lines.push(`La distancia es aproximada: ${parts.join(' y ') || 'sale de los ritmos de los pasos'}.`)
    } else if (estimate.distance_status === 'partial' && sport !== 'hybrid') {
      lines.push('Algunos tramos van por tiempo y no tienen ritmo, así que no sumamos su distancia. Puedes escribir una distancia prevista.')
    }
    if (duration.declared) {
      lines.push('Se muestra el tiempo que has previsto.')
    } else if (estimate.duration_status === 'exact') {
      lines.push('El tiempo es la suma de los pasos.')
    } else if (estimate.duration_status === 'estimated') {
      lines.push('El tiempo es aproximado: los tramos por distancia se calculan con su ritmo.')
    }
  }
  for (const warning of warnings) if (!lines.includes(warning)) lines.push(warning)
  return lines
}

/**
 * ¿Las indicaciones parecen repetir los pasos? (nota gris, no bloquea)
 * @param {string} text
 * @returns {boolean}
 */
export function descriptionRepeatsSteps(text) {
  const description = String(text ?? '')
  const plain = description.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  return (plain.includes('calentamiento') && /vuelta a la calma|enfriamiento/.test(plain)) || (description.length > 250 && /\d/.test(description))
}

/**
 * Problemas por id de paso, repetición o bloque (los de la sesión van con la clave '').
 * @param {CardioPlanIssue[]} issues
 * @returns {Map<string, string[]>}
 */
export function issuesById(issues) {
  const map = new Map()
  for (const item of issues) {
    const key = item.id ?? ''
    map.set(key, [...(map.get(key) ?? []), item.message])
  }
  return map
}
