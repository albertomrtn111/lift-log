// Catálogo único de categorías de cardio: deporte (primer nivel) y tipo de
// sesión (segundo nivel), con sus etiquetas, iconos, colores, unidades y tipos
// de objetivo. Lee cualquier fila guardada (también las antiguas y las de
// Strava) y da los campos que hay que escribir. Diseño §2.
//
// JS puro y sin alias: lo importan la web, el MCP (Deno) y las pruebas de node.

/**
 * @typedef {'run' | 'bike' | 'swim' | 'hybrid' | 'other'} CardioSport
 *
 * @typedef {object} CardioSessionTypeDef
 * @property {string} key       clave guardada en `structure.sessionType`
 * @property {string} label     etiqueta del selector («Tempo / umbral»)
 * @property {string} short     etiqueta corta de tarjetas («Tempo»)
 * @property {string} icon      nombre del icono de lucide
 * @property {boolean} soft     tipo suave (pinta los pasos sin zona más claros)
 *
 * @typedef {object} CardioSportDef
 * @property {CardioSport} key
 * @property {string} label          etiqueta del selector
 * @property {string} cardLabel      etiqueta en tarjetas
 * @property {string} activityType   valor de la columna `activity_type`
 * @property {string | null} trainingType  valor fijo de `training_type` (null en carrera: va la clave del tipo)
 * @property {string} icon           icono cuando no hay tipo
 * @property {string} tone           clave de color: token `--nt-sport-{tone}`
 * @property {number | null} pacePerMeters  metros del ritmo por defecto (1000, 100) o null si no se usa
 * @property {string[]} distanceUnits
 * @property {string[]} targetTypes  tipos de objetivo que ofrece el editor
 * @property {Array<'hr' | 'pace' | 'power'>} zoneMetrics
 * @property {string | null} cadenceUnit
 * @property {CardioSessionTypeDef[]} sessionTypes
 *
 * @typedef {object} CardioCategory
 * @property {CardioSport} sport
 * @property {string} sportLabel      «Carrera», «Bici», «Natación», «Híbrido» u «Hyrox», «Otro»
 * @property {string | null} sessionType
 * @property {string | null} typeLabel  etiqueta del selector del tipo
 * @property {string} label           etiqueta de la tarjeta en minúsculas normales («Series · Carrera»); el componente la pasa a mayúsculas
 * @property {string} icon            nombre del icono de lucide
 * @property {string} tone            clave de color del deporte
 * @property {boolean} soft           tipo de sesión suave
 */

/** @type {CardioSportDef[]} */
export const CARDIO_SPORTS = [
  {
    key: 'run', label: 'Carrera', cardLabel: 'Carrera', activityType: 'Running', trainingType: null,
    icon: 'Footprints', tone: 'run', pacePerMeters: 1000, distanceUnits: ['m', 'km'],
    targetTypes: ['pace', 'time', 'hr', 'zone', 'rpe', 'cadence', 'text'], zoneMetrics: ['hr', 'pace'], cadenceUnit: 'pasos/min',
    sessionTypes: [
      { key: 'rodaje', label: 'Rodaje', short: 'Rodaje', icon: 'Footprints', soft: true },
      { key: 'tirada_larga', label: 'Tirada larga', short: 'Tirada larga', icon: 'Route', soft: true },
      { key: 'series', label: 'Series', short: 'Series', icon: 'Zap', soft: false },
      { key: 'tempo', label: 'Tempo / umbral', short: 'Tempo', icon: 'Gauge', soft: false },
      { key: 'fartlek', label: 'Fartlek', short: 'Fartlek', icon: 'Shuffle', soft: false },
      { key: 'progressive', label: 'Progresivo', short: 'Progresivo', icon: 'TrendingUp', soft: false },
      { key: 'cuestas', label: 'Cuestas', short: 'Cuestas', icon: 'Mountain', soft: false },
      { key: 'run_walk', label: 'Correr y caminar', short: 'Correr y caminar', icon: 'PersonStanding', soft: true },
      { key: 'competicion', label: 'Competición', short: 'Competición', icon: 'Trophy', soft: false },
    ],
  },
  {
    key: 'bike', label: 'Bici', cardLabel: 'Bici', activityType: 'Bicicleta', trainingType: 'bike',
    icon: 'Bike', tone: 'bike', pacePerMeters: null, distanceUnits: ['km'],
    targetTypes: ['power', 'zone', 'speed', 'cadence', 'hr', 'rpe', 'time', 'text'], zoneMetrics: ['power', 'hr'], cadenceUnit: 'rpm',
    sessionTypes: [
      { key: 'rodaje', label: 'Rodaje / fondo', short: 'Rodaje', icon: 'Bike', soft: true },
      { key: 'series', label: 'Series', short: 'Series', icon: 'Bike', soft: false },
      { key: 'tempo', label: 'Umbral / tempo', short: 'Umbral', icon: 'Bike', soft: false },
      { key: 'cuestas', label: 'Subidas', short: 'Subidas', icon: 'Bike', soft: false },
      { key: 'competicion', label: 'Competición', short: 'Competición', icon: 'Bike', soft: false },
    ],
  },
  {
    key: 'swim', label: 'Natación', cardLabel: 'Natación', activityType: 'Natación', trainingType: 'swim',
    icon: 'Waves', tone: 'swim', pacePerMeters: 100, distanceUnits: ['m'],
    targetTypes: ['pace', 'time', 'rpe', 'hr', 'text'], zoneMetrics: ['hr'], cadenceUnit: null,
    sessionTypes: [
      { key: 'tecnica', label: 'Técnica', short: 'Técnica', icon: 'Waves', soft: true },
      { key: 'series', label: 'Series', short: 'Series', icon: 'Waves', soft: false },
      { key: 'continuo', label: 'Continuo', short: 'Continuo', icon: 'Waves', soft: true },
      { key: 'competicion', label: 'Competición', short: 'Competición', icon: 'Waves', soft: false },
    ],
  },
  {
    key: 'hybrid', label: 'Híbrido / Hyrox', cardLabel: 'Híbrido', activityType: 'Híbrido', trainingType: 'hybrid',
    icon: 'Layers', tone: 'hybrid', pacePerMeters: 1000, distanceUnits: ['m', 'km'],
    targetTypes: ['pace', 'time', 'hr', 'zone', 'rpe', 'text'], zoneMetrics: ['hr', 'pace'], cadenceUnit: null,
    sessionTypes: [
      { key: 'simulacion', label: 'Simulación Hyrox', short: 'Simulación', icon: 'Layers', soft: false },
      { key: 'carrera_estaciones', label: 'Carrera + estaciones', short: 'Carrera + estaciones', icon: 'Layers', soft: false },
      { key: 'circuito', label: 'Circuito (rondas, EMOM, AMRAP)', short: 'Circuito', icon: 'Layers', soft: false },
      { key: 'tecnica_estaciones', label: 'Técnica de estaciones', short: 'Técnica', icon: 'Layers', soft: false },
    ],
  },
  {
    key: 'other', label: 'Otro', cardLabel: 'Otro', activityType: 'Otro', trainingType: 'other',
    icon: 'CircleEllipsis', tone: 'other', pacePerMeters: null, distanceUnits: ['m', 'km'],
    targetTypes: ['hr', 'zone', 'rpe', 'text'], zoneMetrics: ['hr'], cadenceUnit: null,
    sessionTypes: [],
  },
]

/** Fuerza, como referencia de color e icono en los calendarios. */
export const STRENGTH_CATEGORY = Object.freeze({ icon: 'Dumbbell', tone: 'strength', label: 'Fuerza' })

/** Claves de deporte en el orden del selector. */
export const CARDIO_SPORT_KEYS = /** @type {CardioSport[]} */ (CARDIO_SPORTS.map((sport) => sport.key))

const SPORTS_BY_KEY = new Map(CARDIO_SPORTS.map((sport) => [sport.key, sport]))

/**
 * Definición de un deporte.
 * @param {string | null | undefined} sport
 * @returns {CardioSportDef | null}
 */
export function cardioSportDef(sport) {
  return SPORTS_BY_KEY.get(/** @type {CardioSport} */ (String(sport ?? ''))) ?? null
}

/**
 * Tipo de sesión de un deporte, o null si no existe en ese deporte.
 * @param {string | null | undefined} sport
 * @param {string | null | undefined} sessionType
 * @returns {CardioSessionTypeDef | null}
 */
export function cardioSessionTypeDef(sport, sessionType) {
  const def = cardioSportDef(sport)
  if (!def || !sessionType) return null
  return def.sessionTypes.find((type) => type.key === sessionType) ?? null
}

/**
 * @param {string | null | undefined} sport
 * @param {string | null | undefined} sessionType
 * @returns {boolean}
 */
export function isCardioSessionType(sport, sessionType) {
  return cardioSessionTypeDef(sport, sessionType) !== null
}

function normalizeToken(value) {
  return String(value ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().trim().replace(/[\s\-/]+/g, '_')
}

// Tipos de carrera escritos de muchas formas (columnas antiguas, IA, Strava).
const RUN_TYPE_PATTERNS = [
  ['tirada_larga', /^(tirada(_larga)?|long(_run)?|largo)$/],
  ['run_walk', /^(run_walk|correr_y_caminar|correr_caminar|caminar_y_correr)$/],
  ['competicion', /^(competicion|carrera_competicion|race)$/],
  ['series', /^(series|serie|intervals?|intervalos|hiit)(_|$)/],
  ['tempo', /^(tempo|umbral|threshold)(_|$)/],
  ['fartlek', /^fartlek/],
  ['progressive', /^(progressive|progresivos?)$/],
  ['cuestas', /^(cuestas|hills?|subidas)$/],
  ['rodaje', /^(rodaje|rodajes|easy|suave)$/],
]

const RUN_SPORT = /^(running|run|trail_?run|virtual_?run|walk|hike|correr|carrera|carrera_a_pie)$/
const BIKE_SPORT = /bike|bici|cycl|ciclismo|(^|[^t])ride/
const SWIM_SPORT = /swim|natacion/
const HYBRID_SPORT = /hybrid|hibrid|hyrox|mixed/
const OTHER_SPORT = /^(other|otro|otros)$/

/**
 * Qué dice un valor guardado: un deporte, un tipo de carrera o nada.
 * @param {unknown} value
 * @param {{ activity?: boolean }} [options] `activity: true` para la columna activity_type
 * @returns {{ sport: CardioSport, type: string | null } | null}
 */
function classifyToken(value, { activity = false } = {}) {
  const token = normalizeToken(value)
  if (!token) return null
  if (OTHER_SPORT.test(token)) return { sport: 'other', type: null }
  if (BIKE_SPORT.test(token)) return { sport: 'bike', type: null }
  if (SWIM_SPORT.test(token)) return { sport: 'swim', type: null }
  if (HYBRID_SPORT.test(token)) return { sport: 'hybrid', type: null }
  if (RUN_SPORT.test(token)) return { sport: 'run', type: null }
  for (const [type, pattern] of RUN_TYPE_PATTERNS) if (pattern.test(token)) return { sport: 'run', type }
  // Una actividad con nombre propio («Gimnasio», «Pádel»…) es «Otro»; en las
  // columnas de tipo, un valor desconocido no dice nada.
  return activity ? { sport: 'other', type: null } : null
}

/**
 * Deporte y tipo de una fila, en este orden de fuerza: `structure.sport` (con
 * `structure.sessionType`), `structure.trainingType`, la columna `training_type`
 * y por último `activity_type`, que es la más débil porque vale «Running» por
 * defecto. Diseño §2.4.
 *
 * Dos matices de lectura de filas antiguas:
 * - `structure.trainingType = 'rodaje'` era el valor por defecto del editor
 *   antiguo: si la columna `training_type` dice otro tipo de carrera
 *   («Series medias»), manda la columna.
 * - Si el tipo leído es de carrera pero `activity_type` dice bici, natación o
 *   híbrido, el deporte sale de `activity_type` (y el tipo se conserva si
 *   existe en ese deporte).
 *
 * @param {{ structure?: any, training_type?: string | null, activity_type?: string | null }} [row]
 * @returns {{ sport: CardioSport, sessionType: string | null }}
 */
export function resolveCardioSportAndType(row = {}) {
  const structure = row?.structure && typeof row.structure === 'object' && !Array.isArray(row.structure) ? row.structure : {}
  const explicit = cardioSportDef(structure.sport)
  if (explicit) {
    if (explicit.key === 'other') return { sport: 'other', sessionType: null }
    if (isCardioSessionType(explicit.key, structure.sessionType)) return { sport: explicit.key, sessionType: structure.sessionType }
    for (const value of [structure.trainingType, row?.training_type]) {
      const legacy = classifyToken(value)
      if (legacy?.type && isCardioSessionType(explicit.key, legacy.type)) return { sport: explicit.key, sessionType: legacy.type }
    }
    return { sport: explicit.key, sessionType: null }
  }

  const fromStructure = classifyToken(structure.trainingType)
  const fromColumn = classifyToken(row?.training_type)
  const fromActivity = classifyToken(row?.activity_type, { activity: true })
  let decided = fromStructure ?? fromColumn ?? fromActivity
  if (fromStructure?.type === 'rodaje' && fromColumn?.sport === 'run' && fromColumn.type && fromColumn.type !== 'rodaje') {
    decided = fromColumn
  }
  if (!decided) return { sport: 'run', sessionType: null }
  if (decided.sport === 'run' && decided.type && fromActivity && ['bike', 'swim', 'hybrid'].includes(fromActivity.sport)) {
    const sport = fromActivity.sport
    return { sport, sessionType: isCardioSessionType(sport, decided.type) ? decided.type : null }
  }
  return { sport: decided.sport, sessionType: decided.sport === 'other' ? null : decided.type }
}

/**
 * Categoría completa de una fila (deporte, tipo, etiquetas, icono y color).
 * @param {{ name?: string | null, structure?: any, training_type?: string | null, activity_type?: string | null }} [row]
 * @returns {CardioCategory}
 */
export function resolveCardioCategory(row = {}) {
  const { sport, sessionType } = resolveCardioSportAndType(row)
  return cardioCategoryFor(sport, sessionType, { name: row?.name, activityType: row?.activity_type })
}

/**
 * Categoría para un deporte y un tipo ya conocidos.
 * @param {string} sport
 * @param {string | null | undefined} sessionType
 * @param {{ name?: string | null, activityType?: string | null }} [options] nombre de la sesión (etiqueta de «Otro»)
 * @returns {CardioCategory}
 */
export function cardioCategoryFor(sport, sessionType, { name = null, activityType = null } = {}) {
  const def = cardioSportDef(sport) ?? /** @type {CardioSportDef} */ (cardioSportDef('run'))
  const type = cardioSessionTypeDef(def.key, sessionType)
  let sportLabel = def.cardLabel
  let label
  if (def.key === 'other') {
    const activity = String(activityType ?? '').trim()
    label = String(name ?? '').trim() || (activity && !/^(running|otro)$/i.test(activity) ? activity : 'Otro')
  } else if (def.key === 'hybrid' && type?.key === 'simulacion') {
    sportLabel = 'Hyrox'
    label = 'Hyrox · Simulación'
  } else {
    label = type ? `${type.short} · ${def.cardLabel}` : def.cardLabel
  }
  return {
    sport: def.key,
    sportLabel,
    sessionType: type?.key ?? null,
    typeLabel: type?.label ?? null,
    label,
    icon: type?.icon ?? def.icon,
    tone: def.tone,
    soft: type?.soft ?? false,
  }
}

/**
 * Columnas y claves de `structure` que hay que guardar para un deporte y un tipo.
 * La usan el editor, las acciones de servidor, la IA y el MCP. Diseño §2.4.
 *
 * @param {{ sport: string, sessionType?: string | null, customName?: string | null }} input
 * @returns {{ activity_type: string, training_type: string | null, structure: { sport: CardioSport, sessionType: string | null, trainingType: string | null } }}
 */
export function cardioStorageFields({ sport, sessionType = null, customName = null }) {
  const def = cardioSportDef(sport)
  if (!def) throw new Error('Elige un deporte: carrera, bici, natación, híbrido u otro.')
  const type = cardioSessionTypeDef(def.key, sessionType)
  if (sessionType && !type) throw new Error(`«${sessionType}» no es un tipo de sesión de ${def.label.toLowerCase()}.`)
  if (def.key === 'other') {
    const name = String(customName ?? '').trim()
    return { activity_type: name || 'Otro', training_type: 'other', structure: { sport: 'other', sessionType: null, trainingType: 'other' } }
  }
  const trainingType = def.key === 'run' ? type?.key ?? null : def.trainingType
  return {
    activity_type: def.activityType,
    training_type: trainingType,
    structure: { sport: def.key, sessionType: type?.key ?? null, trainingType },
  }
}

/**
 * Lista de deportes y tipos para las instrucciones de la IA, una línea por
 * opción: `run/series: Series (Carrera)`.
 * @returns {string[]}
 */
export function cardioTypeListForAI() {
  const lines = []
  for (const sport of CARDIO_SPORTS) {
    if (!sport.sessionTypes.length) lines.push(`${sport.key}: ${sport.label} (sin tipo; el nombre de la sesión es obligatorio)`)
    for (const type of sport.sessionTypes) lines.push(`${sport.key}/${type.key}: ${type.label} (${sport.label})`)
  }
  return lines
}
