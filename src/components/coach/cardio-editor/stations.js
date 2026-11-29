// Estaciones del editor de cardio (híbrido y Hyrox): búsqueda del ejercicio en
// el catálogo común (solo lectura, por nombre o alias), enlace del catalog_id
// cuando el nombre coincide y cambio de cargas al cambiar la división o la
// categoría de Hyrox. JS puro; lo prueban scripts/cardio-editor-state.test.mjs
// y el banco de pruebas del navegador. Diseño §1.1 («Constructor Hyrox») y §2.5.

import { exerciseNameKey, hyroxStations, HYROX_DOUBLES_NOTICE } from '../../../lib/cardio/plan-presets.js'

/**
 * @typedef {import('../../../lib/cardio/plan-model.js').CardioSection} CardioSection
 *
 * Catálogo listo para buscar y enlazar.
 * @typedef {object} StationCatalog
 * @property {Array<{ id: string, name: string }>} exercises
 * @property {Array<{ alias_key: string, catalog_exercise_id: string }>} aliases
 * @property {Array<{ id: string, name: string, key: string, aliasKeys: string[] }>} entries
 * @property {Map<string, { id: string, name: string }>} byKey   nombre o alias normalizado → ejercicio
 *
 * Sugerencia del buscador.
 * @typedef {object} StationSuggestion
 * @property {string} name
 * @property {string | null} catalog_id
 */

/** Nombres que se ofrecen antes de escribir: las 8 estaciones de Hyrox y otras habituales. */
export const STATION_SUGGESTIONS = Object.freeze([
  ...hyroxStations('open', 'women').map((station) => station.name),
  'Burpees',
  'Swings con kettlebell',
  'Bici de aire',
  'Saltos al cajón',
  'Comba',
  'Thrusters',
])

const EMPTY_CATALOG = buildStationCatalog([])

/**
 * Prepara el catálogo común para buscar y enlazar. Acepta la forma de
 * `useExerciseCatalog` (`{ id, name, aliases?: string[] }`, alias ya normalizados).
 * @param {Array<{ id: string, name: string, aliases?: string[] | null }> | null | undefined} exercises
 * @returns {StationCatalog}
 */
export function buildStationCatalog(exercises) {
  const entries = []
  const byKey = new Map()
  const aliases = []
  for (const exercise of exercises ?? []) {
    if (!exercise?.id || !exercise?.name) continue
    const key = exerciseNameKey(exercise.name)
    const aliasKeys = (exercise.aliases ?? []).map((alias) => exerciseNameKey(alias)).filter(Boolean)
    entries.push({ id: exercise.id, name: exercise.name, key, aliasKeys })
    if (!byKey.has(key)) byKey.set(key, { id: exercise.id, name: exercise.name })
    for (const alias of aliasKeys) aliases.push({ alias_key: alias, catalog_exercise_id: exercise.id })
  }
  // Los alias, después de los nombres: un nombre exacto manda sobre el alias de otro ejercicio
  for (const entry of entries) {
    for (const alias of entry.aliasKeys) if (!byKey.has(alias)) byKey.set(alias, { id: entry.id, name: entry.name })
  }
  return { exercises: entries.map(({ id, name }) => ({ id, name })), aliases, entries, byKey }
}

/** Catálogo vacío (mientras carga o si no se ha podido leer). */
export function emptyStationCatalog() {
  return EMPTY_CATALOG
}

/**
 * Ejercicio del catálogo que se llama igual (nombre o alias, sin tildes ni mayúsculas).
 * @param {StationCatalog | null | undefined} catalog
 * @param {string | null | undefined} name
 * @returns {{ id: string, name: string } | null}
 */
export function matchCatalogExercise(catalog, name) {
  const key = exerciseNameKey(name ?? '')
  if (!key || !catalog) return null
  return catalog.byKey.get(key) ?? null
}

/**
 * Sugerencias del buscador de la estación: primero lo del catálogo que empieza
 * por lo escrito, después lo que lo contiene (también por alias) y las
 * estaciones habituales que coinciden. Sin texto, las habituales.
 * @param {StationCatalog | null | undefined} catalog
 * @param {string} query
 * @param {number} [limit]
 * @returns {StationSuggestion[]}
 */
export function searchStationExercises(catalog, query, limit = 6) {
  const index = catalog ?? EMPTY_CATALOG
  const q = exerciseNameKey(query ?? '')
  const seen = new Set()
  /** @type {StationSuggestion[]} */
  const out = []
  const push = (name, catalogId) => {
    const key = exerciseNameKey(name)
    if (seen.has(key) || out.length >= limit) return
    seen.add(key)
    out.push({ name, catalog_id: catalogId })
  }
  const fromCommon = (name) => push(index.byKey.get(exerciseNameKey(name))?.name ?? name, index.byKey.get(exerciseNameKey(name))?.id ?? null)
  if (!q) {
    for (const name of STATION_SUGGESTIONS) fromCommon(name)
    return out
  }
  const starts = []
  const contains = []
  for (const entry of index.entries) {
    const keys = [entry.key, ...entry.aliasKeys]
    if (keys.some((key) => key.startsWith(q) || key.split(' ').some((word) => word.startsWith(q)))) starts.push(entry)
    else if (keys.some((key) => key.includes(q))) contains.push(entry)
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'es')
  for (const entry of [...starts.sort(byName), ...contains.sort(byName)]) push(entry.name, entry.id)
  for (const name of STATION_SUGGESTIONS) if (exerciseNameKey(name).includes(q)) fromCommon(name)
  return out
}

/** ¿Es un wall ball? (la altura solo se pide ahí) */
export function isWallBall(name) {
  return /wall ?balls?/.test(exerciseNameKey(name ?? ''))
}

function mapStations(items, fn) {
  let changed = false
  const next = items.map((item) => {
    if (item?.type === 'repeat') {
      const inner = mapStations(item.items ?? [], fn)
      if (inner === item.items) return item
      changed = true
      return { ...item, items: inner }
    }
    if (item?.type !== 'station') return item
    const mapped = fn(item)
    if (mapped !== item) changed = true
    return mapped
  })
  return changed ? next : items
}

/**
 * Enlaza con el catálogo las estaciones sin catalog_id cuyo nombre coincide.
 * Lo que no cambia conserva su identidad (las filas memorizadas no se repintan).
 * @param {CardioSection[]} sections
 * @param {StationCatalog | null | undefined} catalog
 * @returns {CardioSection[]}
 */
export function linkStations(sections, catalog) {
  if (!catalog || !catalog.entries.length) return sections
  let changed = false
  const next = sections.map((section) => {
    const items = mapStations(section.items ?? [], (item) => {
      if (!item.exercise?.name || item.exercise.catalog_id) return item
      const found = matchCatalogExercise(catalog, item.exercise.name)
      return found ? { ...item, exercise: { ...item.exercise, catalog_id: found.id } } : item
    })
    if (items === section.items) return section
    changed = true
    return { ...section, items }
  })
  return changed ? next : sections
}

/**
 * Cambia las cargas de las estaciones de Hyrox (por su nombre) a las de la
 * división y categoría elegidas, sin tocar cantidades, notas ni el resto de
 * pasos. En la simulación y la media simulación, la nota de dobles del bloque
 * principal se pone o se quita.
 * @param {CardioSection[]} sections
 * @param {{ division: string, category: string, presetKey?: string | null }} options
 * @returns {CardioSection[]}
 */
export function applyHyroxLoads(sections, { division, category, presetKey = null }) {
  const standard = new Map(hyroxStations(/** @type {any} */ (division), /** @type {any} */ (category)).map((station) => [exerciseNameKey(station.name), station]))
  const simulation = presetKey === 'hyrox_simulation' || presetKey === 'hyrox_half'
  return sections.map((section) => {
    let next = section
    const items = mapStations(section.items ?? [], (item) => {
      const std = standard.get(exerciseNameKey(item.exercise?.name ?? ''))
      if (!std?.load) return item
      const count = item.load?.count ?? std.load.count
      const load = { kg: std.load.kg, ...(count && count > 1 ? { count } : {}) }
      const sameLoad = item.load?.kg === load.kg && (item.load?.count ?? null) === (load.count ?? null)
      const height = std.height_m ?? item.height_m
      if (sameLoad && item.height_m === height) return item
      return { ...item, load, ...(height ? { height_m: height } : {}) }
    })
    if (items !== section.items) next = { ...next, items }
    if (simulation && section.kind === 'main') {
      const notes = next.notes ?? ''
      if (division === 'doubles' && !notes.trim()) next = { ...next, notes: HYROX_DOUBLES_NOTICE }
      if (division !== 'doubles' && notes === HYROX_DOUBLES_NOTICE) {
        const rest = { ...next }
        delete rest.notes
        next = rest
      }
    }
    return next
  })
}
