// Fuerza en la temporada: sesiones, series y RIR por semana (NXT-190).
//
// - Objetivo: lo que escribe el coach (season_week_targets: target_sessions,
//   target_sets y target_rir).
// - Programado: días de fuerza del calendario esa semana (sin los quitados por el
//   coach). Series = suma de las series prescritas de sus ejercicios; en una
//   superserie cuenta cada ejercicio. RIR = media de lo prescrito pesada por
//   series; los ejercicios sin RIR no cuentan.
// - Hecho: series registradas en la app por su fecha real, con el criterio de
//   Analítica (una fila de training_exercise_sets con performed_at). Las de Modo
//   Sala no cuentan por ahora. Una sesión cuenta como hecha si está marcada o si
//   hay series de ese día del programa esa semana, sin contarla dos veces.
//
// Lo usan la web (season-actions.ts) y el MCP (season.ts), para que las cifras
// cuadren en Temporada, Planificación y la IA. Puro, para node --test.

/** @typedef {'sessions' | 'sets' | 'rir'} StrengthMeasure */
/** @typedef {{ sessions: number | null, sets: number | null, rir: number | null }} StrengthTarget */
/** @typedef {{ sessions: number, sets: number, rir: number | null }} StrengthAmount */
/** @typedef {{ date: string, dayId?: string | null, programName?: string | null, exercises?: Array<{ sets?: number | null, rir?: number | string | null, group?: string }>, adjustment?: string | null }} PlannedStrengthDay */
/** @typedef {{ date: string, dayId?: string | null }} CompletedStrengthSession */
/** @typedef {{ date: string, dayId?: string | null, rir?: number | null, estimated?: boolean, group?: string }} LoggedStrengthSet */
/** Series por grupo de una semana (fase 2): clave de muscle-groups.js → programado, hecho y días con el grupo programado */
/** @typedef {Record<string, { planned: number, done: number, days: number, doneDays: number }>} StrengthGroupVolume */

/** @type {StrengthMeasure[]} */
export const STRENGTH_MEASURES = ['sessions', 'sets', 'rir']

/** Enfoques de fuerza de una fase (season_phases.strength_focus) */
export const STRENGTH_FOCUSES = ['hipertrofia', 'fuerza', 'potencia', 'pico', 'mantenimiento', 'recuperacion']

/** Límites del objetivo (iguales que en la base de datos) */
export const MAX_TARGET_SETS = 1000
export const MAX_TARGET_RIR = 10

/** Distancia al objetivo de RIR que todavía cuenta como dentro */
export const RIR_TOLERANCE = 0.5

function finite(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function roundRir(value) {
  return value === null ? null : Math.round(value * 10) / 10
}

/**
 * Series prescritas de los ejercicios de un día y su RIR pesado por series.
 * @param {PlannedStrengthDay['exercises']} exercises
 */
export function prescribedLoad(exercises) {
  let sets = 0
  let rirWeighted = 0
  let rirSets = 0
  for (const exercise of exercises ?? []) {
    const count = Math.round(finite(exercise?.sets) ?? 0)
    if (count <= 0) continue
    sets += count
    const rir = finite(exercise?.rir)
    if (rir !== null) {
      rirWeighted += rir * count
      rirSets += count
    }
  }
  return { sets, rirWeighted, rirSets }
}

/** @returns {{ planned: StrengthAmount, done: StrengthAmount, doneEstimated: number, programNames: string[], groups: StrengthGroupVolume, adjustments: string[] }} */
function emptyWeek() {
  return {
    planned: { sessions: 0, sets: 0, rir: null },
    done: { sessions: 0, sets: 0, rir: null },
    doneEstimated: 0,
    programNames: [],
    groups: {},
    // Fase 3: ajustes de la semana del programa (««Fuerza 5x5»: Series al 60 % · RIR +1»)
    adjustments: [],
  }
}

/** Suma series a un grupo (solo si la entrada trae grupo: sin él, la fase 1 no reparte por grupos) */
function addToGroup(acc, group, field, count, date) {
  if (!group) return
  const entry = acc.get(group) ?? { planned: 0, done: 0, days: new Set(), doneDays: new Set() }
  entry[field] += count
  if (count > 0) (field === 'planned' ? entry.days : entry.doneDays).add(String(date).slice(0, 10))
  acc.set(group, entry)
}

/**
 * Programado y hecho de fuerza por semana (lunes "YYYY-MM-DD").
 *
 * @param {{
 *   weekStarts: string[],
 *   mondayOf: (day: string) => string,
 *   planned?: PlannedStrengthDay[],
 *   completed?: CompletedStrengthSession[],
 *   loggedSets?: LoggedStrengthSet[],
 * }} input
 */
export function aggregateStrengthWeeks({ weekStarts, mondayOf, planned = [], completed = [], loggedSets = [] }) {
  /** @type {Record<string, ReturnType<typeof emptyWeek>>} */
  const result = {}
  const work = new Map()
  for (const weekStart of weekStarts) {
    result[weekStart] = emptyWeek()
    work.set(weekStart, {
      plannedRir: { weighted: 0, sets: 0 },
      doneRir: { sum: 0, count: 0 },
      completedDayIds: new Set(),
      completedDates: new Set(),
      loggedGroups: new Map(),
      muscle: new Map(),
    })
  }

  for (const day of planned) {
    const weekStart = mondayOf(day.date)
    const week = result[weekStart]
    if (!week) continue
    const load = prescribedLoad(day.exercises)
    week.planned.sessions += 1
    week.planned.sets += load.sets
    const acc = work.get(weekStart).plannedRir
    acc.weighted += load.rirWeighted
    acc.sets += load.rirSets
    for (const exercise of day.exercises ?? []) {
      addToGroup(work.get(weekStart).muscle, exercise?.group, 'planned', Math.max(0, Math.round(finite(exercise?.sets) ?? 0)), day.date)
    }
    const name = day.programName ? String(day.programName) : null
    if (name && !week.programNames.includes(name)) week.programNames.push(name)
    // Las series del día ya llegan ajustadas; aquí solo se anota qué ajuste lleva la semana
    if (day.adjustment) {
      const label = name ? `«${name}»: ${day.adjustment}` : day.adjustment
      if (!week.adjustments.includes(label)) week.adjustments.push(label)
    }
  }

  for (const session of completed) {
    const weekStart = mondayOf(session.date)
    const week = result[weekStart]
    if (!week) continue
    week.done.sessions += 1
    const acc = work.get(weekStart)
    if (session.dayId) acc.completedDayIds.add(session.dayId)
    acc.completedDates.add(String(session.date).slice(0, 10))
  }

  for (const set of loggedSets) {
    const weekStart = mondayOf(set.date)
    const week = result[weekStart]
    if (!week) continue
    week.done.sets += 1
    if (set.estimated) week.doneEstimated += 1
    const acc = work.get(weekStart)
    const rir = finite(set.rir)
    if (rir !== null) {
      acc.doneRir.sum += rir
      acc.doneRir.count += 1
    }
    addToGroup(acc.muscle, set.group, 'done', 1, set.date)
    // Las series de un mismo día del programa en una semana son una sola sesión.
    const key = set.dayId ? `day:${set.dayId}` : `date:${String(set.date).slice(0, 10)}`
    if (!acc.loggedGroups.has(key)) acc.loggedGroups.set(key, set)
  }

  for (const [weekStart, acc] of work) {
    const week = result[weekStart]
    for (const set of acc.loggedGroups.values()) {
      const alreadyDone = set.dayId ? acc.completedDayIds.has(set.dayId) : acc.completedDates.has(String(set.date).slice(0, 10))
      if (!alreadyDone) week.done.sessions += 1
    }
    week.planned.rir = acc.plannedRir.sets > 0 ? roundRir(acc.plannedRir.weighted / acc.plannedRir.sets) : null
    week.done.rir = acc.doneRir.count > 0 ? roundRir(acc.doneRir.sum / acc.doneRir.count) : null
    for (const [group, entry] of acc.muscle) {
      week.groups[group] = { planned: entry.planned, done: entry.done, days: entry.days.size, doneDays: entry.doneDays.size }
    }
  }
  return result
}

/**
 * Series registradas de las filas de training_exercise_sets, con el criterio de
 * Analítica: solo las que tienen fecha real (performed_at), en el día local del
 * espacio de trabajo. Sin Modo Sala. Con `groupOf`, cada serie lleva la clave de
 * grupo de su ejercicio (fase 2).
 *
 * @param {Array<{ performed_at?: string | null, performed_at_estimated?: boolean | null, rir?: number | null, training_exercises?: any }>} rows
 * @param {(date: Date) => string} toDay fecha local "YYYY-MM-DD" de un instante
 * @param {(exercise: any) => string} [groupOf]
 * @returns {LoggedStrengthSet[]}
 */
export function loggedSetsFromRows(rows, toDay, groupOf) {
  /** @type {LoggedStrengthSet[]} */
  const sets = []
  for (const row of rows ?? []) {
    if (!row?.performed_at) continue
    const performed = new Date(row.performed_at)
    if (Number.isNaN(performed.getTime())) continue
    const exercise = Array.isArray(row.training_exercises) ? row.training_exercises[0] : row.training_exercises
    sets.push({
      date: toDay(performed),
      dayId: exercise?.day_id ?? null,
      rir: finite(row.rir),
      estimated: row.performed_at_estimated === true,
      ...(groupOf ? { group: groupOf(exercise) } : {}),
    })
  }
  return sets
}

/**
 * Lectura del RIR frente al objetivo, con los mismos colores que el resto:
 * ok a 0,5 o menos; low (ámbar) si queda más lejos del fallo de lo previsto,
 * más suave; high (violeta) si queda más cerca, más duro.
 * @returns {'none' | 'empty' | 'low' | 'ok' | 'high'}
 */
export function rirStatus(target, value) {
  const reference = finite(target)
  if (reference === null) return 'none'
  const actual = finite(value)
  if (actual === null) return 'empty'
  const diff = actual - reference
  if (Math.abs(diff) <= RIR_TOLERANCE + 1e-9) return 'ok'
  return diff > 0 ? 'low' : 'high'
}

/** «1,5» */
export function formatRir(value) {
  const number = finite(value)
  return number === null ? '—' : number.toLocaleString('es-ES', { maximumFractionDigits: 1 })
}

function setsText(value) {
  return `${value} ${value === 1 ? 'serie' : 'series'}`
}

function sessionsText(value) {
  return `${value} ${value === 1 ? 'sesión' : 'sesiones'}`
}

function programLabel(programNames) {
  if (programNames?.length === 1) return `«${programNames[0]}»`
  return programNames?.length > 1 ? 'Los programas de fuerza' : 'El programa de fuerza'
}

/**
 * Avisos de fuerza de una semana, por orden de importancia y como mucho `limit`:
 * descarga con el programa igual, series fuera del 90-110 %, RIR a más de 0,5 y
 * semana sin programa.
 *
 * @param {{ weekType: string, target: StrengthTarget | null, planned: StrengthAmount, programNames?: string[] }} week
 * @returns {Array<{ kind: 'deload' | 'sets' | 'rir' | 'no_program', message: string }>}
 */
export function strengthWeekWarnings({ weekType, target, planned, programNames = [] }, limit = 2) {
  const targetSessions = finite(target?.sessions)
  const targetSets = finite(target?.sets)
  const targetRir = finite(target?.rir)
  const program = programLabel(programNames)
  /** @type {Array<{ kind: 'deload' | 'sets' | 'rir' | 'no_program', message: string }>} */
  const warnings = []

  const hasStrength = planned.sessions > 0
  const setsStatus = targetSets !== null && targetSets > 0 && hasStrength ? setsDeviation(targetSets, planned.sets) : 'none'

  if (weekType === 'descarga' && hasStrength) {
    if (targetSets !== null && planned.sets > targetSets * 1.1) {
      warnings.push({ kind: 'deload', message: `Semana de descarga: ${program} tiene ${setsText(planned.sets)} y la temporada pide ${targetSets}.` })
    } else if (targetSets === null && targetSessions !== null && planned.sessions > targetSessions) {
      warnings.push({ kind: 'deload', message: `Semana de descarga: hay ${sessionsText(planned.sessions)} de fuerza y la temporada pide ${targetSessions}.` })
    }
  }
  if (!warnings.some((warning) => warning.kind === 'deload') && (setsStatus === 'low' || setsStatus === 'high' || setsStatus === 'empty')) {
    warnings.push({ kind: 'sets', message: `${program} tiene ${setsText(planned.sets)} esta semana y la temporada pide ${targetSets}.` })
  }
  if (targetRir !== null && hasStrength && planned.rir !== null && Math.abs(planned.rir - targetRir) > RIR_TOLERANCE + 1e-9) {
    warnings.push({ kind: 'rir', message: `El RIR programado es ${formatRir(planned.rir)} y la temporada pide ${formatRir(targetRir)}.` })
  }
  if (!hasStrength && ((targetSessions ?? 0) > 0 || (targetSets ?? 0) > 0)) {
    const asked = (targetSets ?? 0) > 0 ? setsText(targetSets) : sessionsText(targetSessions)
    warnings.push({ kind: 'no_program', message: `Sin programa de fuerza esta semana: la temporada pide ${asked}.` })
  }
  return warnings.slice(0, limit)
}

// Igual que deviationStatus (volume.js), sin importarlo para no crear un ciclo.
function setsDeviation(reference, value) {
  if (!(value > 0)) return 'empty'
  const ratio = value / reference
  if (ratio < 0.9) return 'low'
  if (ratio > 1.1) return 'high'
  return 'ok'
}

/**
 * Valida un objetivo de RIR: de 0 a 10 en medios (1,5). null si no es válido.
 * @param {unknown} value
 */
export function validRir(value) {
  const number = finite(value)
  if (number === null || number < 0 || number > MAX_TARGET_RIR) return null
  return Number.isInteger(number * 2) ? number : null
}
