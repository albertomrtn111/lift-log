// Esqueletos de sesión por tipo y plantillas de Hyrox (simulación completa,
// media simulación, carrera + estaciones, EMOM y AMRAP), con las mismas
// cantidades y cargas en la web y en el MCP. Diseño §2.5 y §1.1.
//
// Los ejercicios van por nombre y con `catalog_id: null`: al cargar el
// esqueleto se buscan en el catálogo común por nombre o alias
// (`linkCatalogExercises`), sin escribir nada.
//
// JS puro y sin alias: lo importan la web, el MCP (Deno) y las pruebas de node.

/**
 * @typedef {import('./plan-model.js').CardioSection} CardioSection
 * @typedef {import('./plan-targets.js').CardioPlanContext} CardioPlanContext
 * @typedef {import('./plan-targets.js').CardioTarget} CardioTarget
 *
 * @typedef {'open' | 'pro' | 'doubles'} HyroxDivision
 * @typedef {'women' | 'men' | 'mixed'} HyroxCategory
 *
 * @typedef {object} CardioPresetDef
 * @property {string} key
 * @property {string} label           nombre en «Empezar desde…»
 * @property {string} sport
 * @property {string} sessionType
 * @property {boolean} hyrox          pide división y categoría
 *
 * @typedef {object} CardioPreset
 * @property {string} key
 * @property {string} sport
 * @property {string} sessionType
 * @property {string} name            nombre sugerido de la sesión
 * @property {string} description     indicaciones (vacías: las escribe el entrenador)
 * @property {25 | 50} [pool_length_m]
 * @property {CardioSection[]} sections
 * @property {string[]} notices       avisos para el entrenador (cargas, dobles)
 * @property {{ division: HyroxDivision, category: HyroxCategory } | null} hyrox
 */

/** Divisiones de Hyrox que ofrece el constructor. */
export const HYROX_DIVISIONS = Object.freeze([
  { key: 'open', label: 'Open' },
  { key: 'pro', label: 'Pro' },
  { key: 'doubles', label: 'Dobles' },
])

/** Categorías; «Mixto» solo en Dobles. */
export const HYROX_CATEGORIES = Object.freeze([
  { key: 'women', label: 'Mujer' },
  { key: 'men', label: 'Hombre' },
  { key: 'mixed', label: 'Mixto', doublesOnly: true },
])

/** Aviso que acompaña a las cargas de Hyrox. */
export const HYROX_LOADS_NOTICE = 'Cargas estándar de Hyrox (temporada 2025/26). Son editables: revísalas si el reglamento ha cambiado.'
/** Línea que se añade en Dobles. */
export const HYROX_DOUBLES_NOTICE = 'En dobles, la carrera la hacéis los dos y el trabajo de cada estación se reparte entre la pareja.'
/** Aviso de Mixto: las cargas son las de Open hombre; el wall ball hay que confirmarlo. */
export const HYROX_MIXED_NOTICE = 'En mixto van las cargas de Open hombre. Revisa el peso y la altura del wall ball de cada uno con el reglamento vigente.'

// Cargas por estación (kg, con el trineo incluido). Open hombre = Pro mujer.
const HYROX_LOADS = {
  open: {
    women: { sledPush: 102, sledPull: 78, farmers: 16, sandbag: 10, wallBall: 4, wallBallHeight: 2.7 },
    men: { sledPush: 152, sledPull: 103, farmers: 24, sandbag: 20, wallBall: 6, wallBallHeight: 3 },
  },
  pro: {
    women: { sledPush: 152, sledPull: 103, farmers: 24, sandbag: 20, wallBall: 6, wallBallHeight: 2.7 },
    men: { sledPush: 202, sledPull: 153, farmers: 32, sandbag: 30, wallBall: 9, wallBallHeight: 3 },
  },
}

/**
 * Cargas de Hyrox para una división y categoría. En Dobles se usan las de
 * Open de la categoría; en Mixto, las de Open hombre.
 * @param {HyroxDivision} division
 * @param {HyroxCategory} category
 * @returns {{ sledPush: number, sledPull: number, farmers: number, sandbag: number, wallBall: number, wallBallHeight: number }}
 */
export function hyroxLoads(division, category) {
  const { division: d, category: c } = normalizeHyrox(division, category)
  if (d === 'doubles') return { ...HYROX_LOADS.open[c === 'mixed' ? 'men' : c] }
  return { ...HYROX_LOADS[d][c === 'mixed' ? 'men' : c] }
}

/**
 * División y categoría válidas («Mixto» solo en Dobles). Por defecto, Open mujer.
 * @param {unknown} division
 * @param {unknown} category
 * @returns {{ division: HyroxDivision, category: HyroxCategory }}
 */
export function normalizeHyrox(division = 'open', category = 'women') {
  const d = /** @type {HyroxDivision} */ (HYROX_DIVISIONS.some((item) => item.key === division) ? division : null)
  const c = /** @type {HyroxCategory} */ (HYROX_CATEGORIES.some((item) => item.key === category) ? category : null)
  if (!d) throw new Error('Elige la división de Hyrox: open, pro o doubles.')
  if (!c) throw new Error('Elige la categoría de Hyrox: women, men o mixed.')
  if (c === 'mixed' && d !== 'doubles') throw new Error('La categoría mixta solo existe en Dobles.')
  return { division: d, category: c }
}

/**
 * Las 8 estaciones de Hyrox, en orden, con sus cantidades y las cargas de la
 * división y categoría.
 * @param {HyroxDivision} division
 * @param {HyroxCategory} category
 */
export function hyroxStations(division, category) {
  const loads = hyroxLoads(division, category)
  return [
    { name: 'SkiErg', duration: { type: 'distance', value: 1000 } },
    { name: 'Empuje de trineo', duration: { type: 'distance', value: 50 }, load: { kg: loads.sledPush } },
    { name: 'Arrastre de trineo', duration: { type: 'distance', value: 50 }, load: { kg: loads.sledPull } },
    { name: 'Burpees con salto largo', duration: { type: 'distance', value: 80 } },
    { name: 'Remoergómetro', duration: { type: 'distance', value: 1000 } },
    { name: 'Paseo del granjero', duration: { type: 'distance', value: 200 }, load: { kg: loads.farmers, count: 2 } },
    { name: 'Zancadas con saco', duration: { type: 'distance', value: 100 }, load: { kg: loads.sandbag } },
    { name: 'Wall balls', duration: { type: 'reps', value: 100 }, load: { kg: loads.wallBall }, height_m: loads.wallBallHeight },
  ]
}

/** Esqueletos que se ofrecen en «Empezar desde…» y en el MCP. */
export const CARDIO_PRESETS = Object.freeze([
  { key: 'run_rodaje', label: 'Rodaje 45 min', sport: 'run', sessionType: 'rodaje', hyrox: false },
  { key: 'run_tirada_larga', label: 'Tirada larga 90 min', sport: 'run', sessionType: 'tirada_larga', hyrox: false },
  { key: 'run_series', label: 'Series 6 × 1 km', sport: 'run', sessionType: 'series', hyrox: false },
  { key: 'run_tempo', label: 'Tempo 20 min', sport: 'run', sessionType: 'tempo', hyrox: false },
  { key: 'run_fartlek', label: 'Fartlek 8 × (1 min + 1 min)', sport: 'run', sessionType: 'fartlek', hyrox: false },
  { key: 'run_progressive', label: 'Progresivo 40 min', sport: 'run', sessionType: 'progressive', hyrox: false },
  { key: 'run_cuestas', label: 'Cuestas 8 × 200 m', sport: 'run', sessionType: 'cuestas', hyrox: false },
  { key: 'run_run_walk', label: 'Correr y caminar 8 × (1 + 2 min)', sport: 'run', sessionType: 'run_walk', hyrox: false },
  { key: 'bike_series', label: 'Series 5 × 5 min', sport: 'bike', sessionType: 'series', hyrox: false },
  { key: 'swim_tecnica', label: 'Técnica 8 × 50 m', sport: 'swim', sessionType: 'tecnica', hyrox: false },
  { key: 'swim_series', label: 'Series 10 × 100 m', sport: 'swim', sessionType: 'series', hyrox: false },
  { key: 'hyrox_simulation', label: 'Simulación Hyrox completa', sport: 'hybrid', sessionType: 'simulacion', hyrox: true },
  { key: 'hyrox_half', label: 'Media simulación Hyrox', sport: 'hybrid', sessionType: 'simulacion', hyrox: true },
  { key: 'hyrox_run_stations', label: 'Carrera + estaciones 4 × (1 km + 50 wall balls)', sport: 'hybrid', sessionType: 'carrera_estaciones', hyrox: true },
  { key: 'hybrid_emom', label: 'EMOM 12 min', sport: 'hybrid', sessionType: 'circuito', hyrox: true },
  { key: 'hybrid_amrap', label: 'AMRAP 20 min', sport: 'hybrid', sessionType: 'circuito', hyrox: true },
])

/** Claves de esqueleto. */
export const CARDIO_PRESET_KEYS = Object.freeze(CARDIO_PRESETS.map((preset) => preset.key))

// Esqueleto que se carga al elegir un tipo con el plan vacío.
const DEFAULT_BY_TYPE = {
  'run/rodaje': 'run_rodaje', 'run/tirada_larga': 'run_tirada_larga', 'run/series': 'run_series', 'run/tempo': 'run_tempo',
  'run/fartlek': 'run_fartlek', 'run/progressive': 'run_progressive', 'run/cuestas': 'run_cuestas', 'run/run_walk': 'run_run_walk',
  'bike/series': 'bike_series', 'swim/tecnica': 'swim_tecnica', 'swim/series': 'swim_series',
  'hybrid/simulacion': 'hyrox_simulation', 'hybrid/carrera_estaciones': 'hyrox_run_stations', 'hybrid/circuito': 'hybrid_emom',
}

/**
 * Esqueletos de un deporte (o todos).
 * @param {string | null} [sport]
 * @returns {CardioPresetDef[]}
 */
export function listCardioPresets(sport = null) {
  return CARDIO_PRESETS.filter((preset) => !sport || preset.sport === sport)
}

/**
 * Clave del esqueleto que se carga al elegir un tipo, o null si ese tipo no tiene.
 * @param {string} sport
 * @param {string | null | undefined} sessionType
 * @returns {string | null}
 */
export function defaultPresetFor(sport, sessionType) {
  return DEFAULT_BY_TYPE[`${sport}/${sessionType ?? ''}`] ?? null
}

// --- Piezas ----------------------------------------------------------------

const easy = () => /** @type {CardioTarget} */ ({ type: 'text', text: 'suave' })
const zoneHr = (min, max = min) => /** @type {CardioTarget} */ ({ type: 'zone', metric: 'hr', min, max })
const rpe = (min, max = min) => /** @type {CardioTarget} */ ({ type: 'rpe', min, max })
const text = (value) => /** @type {CardioTarget} */ ({ type: 'text', text: value })

function counterIds(prefix = '') {
  const counts = {}
  return (kind) => {
    counts[kind] = (counts[kind] ?? 0) + 1
    return `${kind}-${prefix}${counts[kind]}`
  }
}

function step(id, type, duration, extra = {}) {
  return { id: id('st'), type, duration, ...extra }
}

function time(seconds) {
  return { type: 'time', value: seconds }
}

function distance(meters) {
  return { type: 'distance', value: meters }
}

function repeat(id, times, items, extra = {}) {
  return { id: id('rep'), type: 'repeat', format: 'rounds', times, skip_last_recovery: true, ...extra, items }
}

function section(id, kind, items, extra = {}) {
  return { id: id('sec'), kind, ...extra, items }
}

function station(id, def, extra = {}) {
  /** @type {any} */
  const item = step(id, 'station', def.duration, { exercise: { name: def.name, catalog_id: null }, ...extra })
  if (def.load) item.load = { ...def.load }
  if (def.height_m) item.height_m = def.height_m
  return item
}

function warmup(id, seconds, targets = [easy()], notes) {
  return section(id, 'warmup', [step(id, 'active', time(seconds), { targets, ...(notes ? { notes } : {}) })])
}

function cooldown(id, seconds) {
  return section(id, 'cooldown', [step(id, 'active', time(seconds), { targets: [easy()] })])
}

function raceRun(id, meters = 1000) {
  return step(id, 'active', distance(meters), { targets: [text('ritmo de competición')] })
}

/** Objetivo de «fuerte» en bici según lo que se sepa del atleta. */
function bikeHardTarget(context) {
  if (Array.isArray(context?.zones?.power) && context.zones.power.length === 5) return { type: 'zone', metric: 'power', min: 4, max: 4 }
  if (Array.isArray(context?.zones?.hr) && context.zones.hr.length === 4) return zoneHr(4)
  return rpe(7, 8)
}

// --- Construcción ----------------------------------------------------------

function build(key, { division, category, context, half, id }) {
  switch (key) {
    case 'run_rodaje':
      return { name: 'Rodaje 45 min', sections: [section(id, 'main', [step(id, 'active', time(2700), { targets: [zoneHr(2)] })])] }
    case 'run_tirada_larga':
      return { name: 'Tirada larga 90 min', sections: [section(id, 'main', [step(id, 'active', time(5400), { targets: [zoneHr(2)] })])] }
    case 'run_series':
      return {
        name: 'Series 6 × 1 km',
        sections: [warmup(id, 900), section(id, 'main', [repeat(id, 6, [
          step(id, 'active', distance(1000), { targets: [rpe(8)] }),
          step(id, 'recovery', time(120), { targets: [text('trote suave')] }),
        ])]), cooldown(id, 600)],
      }
    case 'run_tempo':
      return { name: 'Tempo 20 min', sections: [warmup(id, 900), section(id, 'main', [step(id, 'active', time(1200), { targets: [zoneHr(4)] })]), cooldown(id, 600)] }
    case 'run_fartlek':
      return {
        name: 'Fartlek 8 × 1 min',
        sections: [warmup(id, 600), section(id, 'main', [repeat(id, 8, [
          step(id, 'active', time(60), { label: 'Fuerte', targets: [rpe(8)] }),
          step(id, 'recovery', time(60), { targets: [easy()] }),
        ], { skip_last_recovery: false })]), cooldown(id, 600)],
      }
    case 'run_progressive':
      return {
        name: 'Progresivo 40 min',
        sections: [section(id, 'main', [
          step(id, 'active', time(900), { targets: [zoneHr(2)] }),
          step(id, 'active', time(900), { targets: [zoneHr(3)] }),
          step(id, 'active', time(600), { targets: [zoneHr(4)] }),
        ])],
      }
    case 'run_cuestas':
      return {
        name: 'Cuestas 8 × 200 m',
        sections: [warmup(id, 900), section(id, 'main', [repeat(id, 8, [
          step(id, 'active', distance(200), { label: 'En cuesta', targets: [rpe(8)] }),
          step(id, 'recovery', distance(200), { label: 'Bajar', targets: [text('trote suave')] }),
        ])]), cooldown(id, 600)],
      }
    case 'run_run_walk':
      return {
        name: 'Correr y caminar 8 × (1 + 2 min)',
        sections: [section(id, 'main', [repeat(id, 8, [
          step(id, 'active', time(60), { targets: [text('trote suave')] }),
          step(id, 'recovery', time(120), { label: 'Caminar' }),
        ], { skip_last_recovery: false })])],
      }
    case 'bike_series':
      return {
        name: 'Series 5 × 5 min',
        sections: [warmup(id, 900), section(id, 'main', [repeat(id, 5, [
          step(id, 'active', time(300), { targets: [bikeHardTarget(context)] }),
          step(id, 'recovery', time(180), { targets: [easy()] }),
        ])]), cooldown(id, 600)],
      }
    case 'swim_tecnica':
      return {
        name: 'Técnica 8 × 50 m',
        pool_length_m: 25,
        sections: [
          section(id, 'warmup', [step(id, 'active', distance(200), { targets: [easy()] })]),
          section(id, 'main', [repeat(id, 8, [
            step(id, 'active', distance(50), { label: 'Técnica', targets: [rpe(4, 5)] }),
            step(id, 'rest', time(20)),
          ])]),
          section(id, 'cooldown', [step(id, 'active', distance(100), { targets: [easy()] })]),
        ],
      }
    case 'swim_series':
      return {
        name: 'Series 10 × 100 m',
        pool_length_m: 25,
        sections: [
          section(id, 'warmup', [step(id, 'active', distance(300), { targets: [easy()] })]),
          section(id, 'main', [repeat(id, 10, [step(id, 'active', distance(100), { targets: [rpe(7)] })], { interval_s: 120, skip_last_recovery: false })]),
          section(id, 'cooldown', [step(id, 'active', distance(200), { targets: [easy()] })]),
        ],
      }
    case 'hyrox_simulation': {
      const stations = hyroxStations(division, category)
      const items = stations.flatMap((def) => [raceRun(id), station(id, def)])
      return {
        name: `Simulación Hyrox (${divisionLabel(division)})`,
        sections: [
          warmup(id, 600, [rpe(3, 4)], 'Carrera suave + movilidad'),
          section(id, 'main', items, division === 'doubles' ? { notes: HYROX_DOUBLES_NOTICE } : {}),
          cooldown(id, 300),
        ],
      }
    }
    case 'hyrox_half': {
      const all = hyroxStations(division, category)
      const stations = half === 'second' ? all.slice(4) : all.slice(0, 4)
      return {
        name: `Media simulación Hyrox (${divisionLabel(division)})`,
        sections: [
          warmup(id, 600, [rpe(3, 4)], 'Carrera suave + movilidad'),
          section(id, 'main', stations.flatMap((def) => [raceRun(id), station(id, def)]), division === 'doubles' ? { notes: HYROX_DOUBLES_NOTICE } : {}),
          cooldown(id, 300),
        ],
      }
    }
    case 'hyrox_run_stations': {
      const wallBalls = { ...hyroxStations(division, category)[7], duration: { type: 'reps', value: 50 } }
      return {
        name: 'Carrera + estaciones 4 × (1 km + 50 wall balls)',
        sections: [
          warmup(id, 600, [rpe(3, 4)], 'Carrera suave + movilidad'),
          section(id, 'main', [repeat(id, 4, [raceRun(id), station(id, wallBalls)], { skip_last_recovery: false })]),
          cooldown(id, 300),
        ],
      }
    }
    case 'hybrid_emom': {
      const wallBalls = { ...hyroxStations(division, category)[7], duration: { type: 'reps', value: 12 } }
      return {
        name: 'EMOM 12 min',
        sections: [
          section(id, 'warmup', [station(id, { name: 'Remoergómetro', duration: time(480) }, { targets: [rpe(3)] })]),
          section(id, 'main', [repeat(id, 6, [
            station(id, { name: 'Remoergómetro', duration: { type: 'calories', value: 15 } }),
            station(id, wallBalls),
          ], { format: 'emom', interval_s: 60, interval_scope: 'step', skip_last_recovery: false })]),
          cooldown(id, 300),
        ],
      }
    }
    case 'hybrid_amrap': {
      const sledPush = { ...hyroxStations(division, category)[1], duration: distance(25) }
      return {
        name: 'AMRAP 20 min',
        sections: [
          warmup(id, 600, [rpe(3, 4)], 'Carrera suave + movilidad'),
          section(id, 'main', [{
            id: id('rep'), type: 'repeat', format: 'amrap', time_cap_s: 1200, skip_last_recovery: false,
            items: [station(id, sledPush), raceRun(id, 400), station(id, { name: 'Burpees', duration: { type: 'reps', value: 10 } })],
          }]),
          cooldown(id, 300),
        ],
      }
    }
    default:
      throw new Error(`No hay ningún esqueleto «${key}». Usa uno de estos: ${CARDIO_PRESET_KEYS.join(', ')}.`)
  }
}

function divisionLabel(division) {
  return HYROX_DIVISIONS.find((item) => item.key === division)?.label ?? 'Open'
}

/**
 * Esqueleto listo para el editor o el MCP. Las estaciones llevan
 * `catalog_id: null`; enlázalas con `linkCatalogExercises`.
 *
 * @param {string} key clave de `CARDIO_PRESETS`
 * @param {{ division?: HyroxDivision, category?: HyroxCategory, half?: 'first' | 'second', context?: CardioPlanContext | null, idPrefix?: string }} [options]
 *   `division` y `category` solo en Hyrox (por defecto Open mujer); `half` en la media simulación
 *   (primeras o últimas 4 estaciones); `context` elige el objetivo de las series de bici.
 * @returns {CardioPreset}
 */
export function buildCardioPreset(key, { division = 'open', category = 'women', half = 'first', context = null, idPrefix = '' } = {}) {
  const def = CARDIO_PRESETS.find((preset) => preset.key === key)
  if (!def) throw new Error(`No hay ningún esqueleto «${key}». Usa uno de estos: ${CARDIO_PRESET_KEYS.join(', ')}.`)
  const hyrox = def.hyrox ? normalizeHyrox(division, category) : null
  const built = build(key, { division: hyrox?.division ?? 'open', category: hyrox?.category ?? 'women', half, context, id: counterIds(idPrefix) })
  const notices = []
  if (hyrox) notices.push(HYROX_LOADS_NOTICE)
  if (hyrox?.division === 'doubles' && (key === 'hyrox_simulation' || key === 'hyrox_half')) notices.push(HYROX_DOUBLES_NOTICE)
  if (hyrox?.category === 'mixed') notices.push(HYROX_MIXED_NOTICE)
  return {
    key,
    sport: def.sport,
    sessionType: def.sessionType,
    name: built.name,
    description: '',
    ...(built.pool_length_m ? { pool_length_m: built.pool_length_m } : {}),
    sections: built.sections,
    notices,
    hyrox,
  }
}

// --- Catálogo de ejercicios ----------------------------------------------

/**
 * Clave para comparar nombres de ejercicio: sin tildes, en minúsculas y con
 * los espacios normalizados (la misma que `exercise_catalog_aliases.alias_key`).
 * @param {string} name
 * @returns {string}
 */
export function exerciseNameKey(name) {
  return String(name ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/**
 * Enlaza cada estación sin `catalog_id` con el ejercicio del catálogo común
 * que se llama igual (por nombre o alias exactos, sin tildes ni mayúsculas).
 * Si no hay ninguno, `catalog_id` queda null. No escribe nada.
 *
 * @param {CardioSection[]} sections
 * @param {{ exercises?: Array<{ id: string, name: string }>, aliases?: Array<{ alias_key: string, catalog_exercise_id: string }> }} catalog
 * @returns {CardioSection[]} copia con los ids rellenos
 */
export function linkCatalogExercises(sections, { exercises = [], aliases = [] } = {}) {
  const byKey = new Map()
  for (const exercise of exercises) if (exercise?.id && exercise?.name) byKey.set(exerciseNameKey(exercise.name), exercise.id)
  for (const alias of aliases) {
    const key = exerciseNameKey(alias?.alias_key)
    if (key && alias?.catalog_exercise_id && !byKey.has(key)) byKey.set(key, alias.catalog_exercise_id)
  }
  const items = (list) => (list ?? []).map((item) => {
    if (item?.type === 'repeat') return { ...item, items: items(item.items) }
    if (item?.type !== 'station' || !item.exercise?.name || item.exercise.catalog_id) return item
    return { ...item, exercise: { ...item.exercise, catalog_id: byKey.get(exerciseNameKey(item.exercise.name)) ?? null } }
  })
  return (sections ?? []).map((section) => ({ ...section, items: items(section.items) }))
}

/**
 * ¿Hay estaciones con nombre y sin enlazar? (para no consultar el catálogo si no hace falta)
 * @param {CardioSection[]} sections
 * @returns {boolean}
 */
export function hasUnlinkedStations(sections) {
  const visit = (list) => (list ?? []).some((item) => (item?.type === 'repeat' ? visit(item.items) : item?.type === 'station' && item.exercise?.name && !item.exercise.catalog_id))
  return (sections ?? []).some((section) => visit(section.items))
}
