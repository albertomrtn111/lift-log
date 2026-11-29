// Totales de un plan de cardio: distancia y tiempo calculados (exactos,
// estimados, parciales o desconocidos), el total previsto del entrenador y la
// cifra que cuenta como total para la temporada, el resumen, Strava, el MCP y
// los avisos. Un total parcial nunca pasa por total. Diseño §4.
//
// JS puro y sin alias: lo importan la web, el MCP (Deno) y las pruebas de node.

import { analyzeCardioStructure } from './structure.js'
import { positiveOrNull } from './plan-format.js'
import { findV1Blocks, readCardioPlan, withoutTrailingRecovery } from './plan-model.js'
import { hasTargetFigures, softTextLevel, targetPaceSecondsPerKm } from './plan-targets.js'

/**
 * @typedef {import('./plan-model.js').CardioPlanV2} CardioPlanV2
 * @typedef {import('./plan-model.js').CardioStep} CardioStep
 * @typedef {import('./plan-model.js').CardioRepeat} CardioRepeat
 * @typedef {import('./plan-model.js').CardioPlanInput} CardioPlanInput
 * @typedef {import('./plan-model.js').CardioPlanRead} CardioPlanRead
 * @typedef {import('./plan-targets.js').CardioPlanContext} CardioPlanContext
 *
 * @typedef {'exact' | 'estimated' | 'partial' | 'none'} CardioTotalStatus
 * @typedef {'step_pace' | 'athlete_zones' | 'athlete_easy_pace' | 'declared'} CardioEstimateBasis
 *
 * Totales calculados de un plan (diseño §3.2, `estimate`).
 * @typedef {object} CardioPlanEstimate
 * @property {number | null} distance_m           parte conocida si es parcial; null si no se conoce nada
 * @property {CardioTotalStatus} distance_status
 * @property {number} distance_missing_s           segundos de pasos por tiempo de los que no se sabe la distancia
 * @property {number} distance_missing_open        pasos sin tiempo ni distancia (libres, repeticiones, calorías)
 * @property {number | null} duration_s
 * @property {CardioTotalStatus} duration_status
 * @property {{ steps: number, stations: number, open: number }} duration_missing
 * @property {number} station_count                estaciones (por vuelta en rondas; una vez en EMOM y AMRAP)
 * @property {number} station_distance_m           metros de estaciones: no suman a la distancia de la sesión
 * @property {number} [run_distance_m]             solo híbrido: metros de carrera con distancia
 * @property {CardioEstimateBasis[]} basis
 *
 * Cifra que cuenta como total de una magnitud (diseño §4.3).
 * @typedef {object} CardioTotalChoice
 * @property {number | null} value      m o s; null si el cálculo es parcial o no hay nada
 * @property {'exact' | 'declared' | 'estimated' | 'partial' | 'none'} status  de dónde sale la cifra
 * @property {CardioTotalStatus} computed  estado del cálculo de los pasos
 *
 * @typedef {object} CardioTotals
 * @property {CardioPlanEstimate | null} estimate
 * @property {{ distance_m: number | null, duration_s: number | null }} declared
 * @property {CardioTotalChoice} distance
 * @property {CardioTotalChoice} duration
 *
 * @typedef {object} CardioSessionMetrics
 * @property {number | null} distanceKm
 * @property {number | null} durationMin
 * @property {CardioTotalChoice['status']} distanceStatus
 * @property {CardioTotalChoice['status']} durationStatus
 */

const BASIS_ORDER = /** @type {CardioEstimateBasis[]} */ (['step_pace', 'athlete_zones', 'athlete_easy_pace', 'declared'])
const UNTIMED_DURATIONS = new Set(['open', 'hr_below', 'reps', 'calories'])

/**
 * ¿Es un paso suave, de los que se estiman con el ritmo suave del atleta?
 * Pasos de calentamiento o vuelta a la calma, recuperaciones, y pasos activos
 * con zona 1-2 de pulso o ritmo, con techo de pulso dentro de su zona 2 o con
 * un texto suave reconocido. Un trabajo sin dato no es suave. Diseño §4.1.
 *
 * @param {CardioStep} step
 * @param {{ sectionKind?: string, context?: CardioPlanContext | null }} [env]
 * @returns {boolean}
 */
export function isEasyStep(step, { sectionKind = 'main', context = null } = {}) {
  if (step.type !== 'active' && step.type !== 'recovery') return false
  if (sectionKind === 'warmup' || sectionKind === 'cooldown' || step.type === 'recovery') return true
  const hrBounds = Array.isArray(context?.zones?.hr) && context.zones.hr.length === 4 ? context.zones.hr.map(Number) : null
  for (const target of step.targets ?? []) {
    if (target.type === 'zone' && (target.metric === 'hr' || target.metric === 'pace') && hasTargetFigures(target) && (target.max ?? target.min) <= 2) return true
    if (target.type === 'hr' && target.max !== undefined && hrBounds) {
      const ceiling = target.min === undefined ? target.max - 1 : target.max
      if (ceiling <= hrBounds[1] - 1) return true
    }
    if (!hasTargetFigures(target) && softTextLevel(target.text) !== null) return true
  }
  return softTextLevel(step.label) !== null
}

/**
 * Tiempo de un paso: exacto (duración por tiempo u objetivo «en …» sin rango),
 * estimado (rango de tiempo, ritmo o velocidad, zona de ritmo con contexto o,
 * en pasos suaves, el ritmo suave del atleta) o desconocido.
 *
 * @param {CardioStep} step
 * @param {{ sport?: string, sectionKind?: string, context?: CardioPlanContext | null }} [env]
 * @returns {{ seconds: number | null, kind: 'exact' | 'estimated' | null, basis: CardioEstimateBasis | null }}
 */
export function estimateStepTime(step, env = {}) {
  const duration = step.duration ?? { type: 'open' }
  if (duration.type === 'time' && positiveOrNull(duration.value) !== null) return { seconds: Number(duration.value), kind: 'exact', basis: null }
  const timeTarget = (step.targets ?? []).find((target) => target.type === 'time' && hasTargetFigures(target))
  if (timeTarget) {
    const min = timeTarget.min ?? timeTarget.max
    const max = timeTarget.max ?? timeTarget.min
    return { seconds: (min + max) / 2, kind: min === max ? 'exact' : 'estimated', basis: min === max ? null : 'step_pace' }
  }
  if (duration.type !== 'distance' || step.type === 'rest' || positiveOrNull(duration.value) === null) return { seconds: null, kind: null, basis: null }
  const pace = stepPace(step, env)
  if (pace) return { seconds: Number(duration.value) / 1000 * pace.secondsPerKm, kind: 'estimated', basis: pace.basis }
  return { seconds: null, kind: null, basis: null }
}

function stepPace(step, { sport = 'run', sectionKind = 'main', context = null } = {}) {
  for (const target of step.targets ?? []) {
    const pace = targetPaceSecondsPerKm(target, { context })
    if (pace) return pace
  }
  if (step.type === 'station' || step.type === 'other' || sport === 'bike') return null
  const easy = positiveOrNull(context?.easy_pace_s_per_km)
  if (easy !== null && isEasyStep(step, { sectionKind, context })) return { secondsPerKm: easy, basis: /** @type {CardioEstimateBasis} */ ('athlete_easy_pace') }
  return null
}

function emptyAccumulator() {
  return {
    distance: 0, distanceEstimated: false, distanceMissingS: 0, distanceMissingOpen: 0,
    time: 0, timeEstimated: false, missingSteps: 0, missingStations: 0, missingOpen: 0,
    stations: 0, stationDistance: 0, runDistance: 0, basis: new Set(),
  }
}

function addInto(target, source, factor = 1, { stations = true } = {}) {
  if (!(factor > 0)) return target
  for (const key of ['distance', 'distanceMissingS', 'distanceMissingOpen', 'time', 'missingSteps', 'missingStations', 'missingOpen', 'stationDistance', 'runDistance']) {
    target[key] += source[key] * factor
  }
  if (stations) target.stations += source.stations * factor
  target.distanceEstimated ||= source.distanceEstimated
  target.timeEstimated ||= source.timeEstimated
  for (const basis of source.basis) target.basis.add(basis)
  return target
}

function measureStep(step, env) {
  const acc = emptyAccumulator()
  const duration = step.duration ?? { type: 'open' }
  const time = estimateStepTime(step, env)
  if (time.seconds !== null) {
    acc.time += time.seconds
    acc.timeEstimated = time.kind === 'estimated'
    if (time.basis) acc.basis.add(time.basis)
  } else if (step.type === 'station') acc.missingStations += 1
  else if (UNTIMED_DURATIONS.has(duration.type)) acc.missingOpen += 1
  else acc.missingSteps += 1

  if (step.type === 'station') {
    acc.stations += 1
    if (duration.type === 'distance') acc.stationDistance += Number(duration.value) || 0
    return acc
  }
  if (step.type === 'rest') return acc
  if (duration.type === 'distance' && positiveOrNull(duration.value) !== null) {
    acc.distance += Number(duration.value)
    if (env.sport === 'hybrid' && (step.type === 'active' || step.type === 'recovery')) acc.runDistance += Number(duration.value)
    return acc
  }
  const pace = time.seconds !== null ? stepPace(step, env) : null
  if (pace) {
    acc.distance += time.seconds / pace.secondsPerKm * 1000
    acc.distanceEstimated = true
    acc.basis.add(pace.basis)
  } else if (time.seconds !== null) acc.distanceMissingS += time.seconds
  else acc.distanceMissingOpen += 1
  return acc
}

function measureRepeat(repeat, env) {
  const inner = { ...env, inRepeat: true }
  const format = repeat.format ?? 'rounds'
  const once = measureItems(repeat.items, inner)
  if (format === 'amrap') {
    // Tiempo fijo; no se sabe cuántas rondas salen, así que la distancia no se conoce.
    const acc = emptyAccumulator()
    const cap = positiveOrNull(repeat.time_cap_s)
    if (cap !== null) acc.time = cap
    else acc.missingOpen += 1
    acc.stations = once.stations
    if (once.distance > 0 || once.distanceMissingS > 0 || once.distanceMissingOpen > 0) {
      if (cap !== null) acc.distanceMissingS += cap
      else acc.distanceMissingOpen += 1
    }
    return acc
  }
  const times = repeat.times ?? 1
  const lastItems = repeat.skip_last_recovery && format !== 'emom' ? withoutTrailingRecovery(repeat.items) : repeat.items
  const last = lastItems.length === repeat.items.length ? once : measureItems(lastItems, inner)
  const acc = emptyAccumulator()
  const fixedStations = format === 'emom'
  addInto(acc, once, times - 1, { stations: !fixedStations })
  addInto(acc, last, 1, { stations: !fixedStations })
  if (fixedStations) acc.stations = once.stations
  const interval = positiveOrNull(repeat.interval_s)
  if (interval !== null && (format === 'emom' || format === 'rounds')) {
    const windows = format === 'emom' && repeat.interval_scope !== 'round' ? times * repeat.items.length : times
    acc.time = windows * interval
    acc.timeEstimated = false
    acc.missingSteps = 0
    acc.missingStations = 0
    acc.missingOpen = 0
  }
  return acc
}

function measureItems(items, env) {
  const acc = emptyAccumulator()
  for (const item of items ?? []) addInto(acc, item.type === 'repeat' ? measureRepeat(item, env) : measureStep(item, env))
  return acc
}

function statusOf(known, unknown, estimated) {
  if (!(known > 0)) return 'none'
  if (unknown) return 'partial'
  return estimated ? 'estimated' : 'exact'
}

/**
 * Totales calculados de un plan v2. Pura. Diseño §4.1.
 * 1. Despliega las repeticiones (sin los pasos finales de recuperación de la
 *    última vuelta si `skip_last_recovery`). Con «salida cada» el tiempo es
 *    vueltas × salida; en EMOM, vueltas × pasos × ventana (o vueltas × ventana
 *    si todo va en la misma); en AMRAP, el tiempo límite y distancia desconocida.
 * 2. Tiempo y distancia de cada paso (ver `estimateStepTime`); los metros de
 *    estación van aparte y no suman a la distancia de la sesión; el descanso
 *    parado suma 0 m.
 * 3. Estado: exacto, estimado, parcial (una parte conocida y otra no) o nada.
 *
 * @param {CardioPlanV2} plan
 * @param {CardioPlanContext | null} [context] por defecto `plan.context`
 * @returns {CardioPlanEstimate}
 */
export function computePlanEstimate(plan, context = plan?.context ?? null) {
  const acc = emptyAccumulator()
  for (const section of plan?.sections ?? []) {
    addInto(acc, measureItems(section.items, { sport: plan.sport, context, sectionKind: section.kind, inRepeat: false }))
  }
  const distanceStatus = statusOf(acc.distance, acc.distanceMissingS > 0 || acc.distanceMissingOpen > 0, acc.distanceEstimated)
  const durationStatus = statusOf(acc.time, acc.missingSteps + acc.missingStations + acc.missingOpen > 0, acc.timeEstimated)
  const declared = plan?.declared
  if (positiveOrNull(declared?.distance_m) !== null || positiveOrNull(declared?.duration_s) !== null) acc.basis.add('declared')
  /** @type {CardioPlanEstimate} */
  const estimate = {
    distance_m: distanceStatus === 'none' ? null : Math.round(acc.distance),
    distance_status: distanceStatus,
    distance_missing_s: Math.round(acc.distanceMissingS),
    distance_missing_open: acc.distanceMissingOpen,
    duration_s: durationStatus === 'none' ? null : Math.round(acc.time),
    duration_status: durationStatus,
    duration_missing: { steps: acc.missingSteps, stations: acc.missingStations, open: acc.missingOpen },
    station_count: acc.stations,
    station_distance_m: Math.round(acc.stationDistance),
    basis: BASIS_ORDER.filter((basis) => acc.basis.has(basis)),
  }
  if (plan?.sport === 'hybrid') estimate.run_distance_m = Math.round(acc.runDistance)
  return estimate
}

/**
 * ¿Una sesión hace aproximada la suma de la semana en esa magnitud? Sí si su
 * total es previsto, estimado o se conoce solo en parte; no si es exacto o si
 * la sesión no tiene esa magnitud. La misma regla en el entrenador y el atleta.
 * @param {string | null | undefined} status estado de `cardioSessionMetrics`
 * @returns {boolean}
 */
export function makesWeekApprox(status) {
  return status === 'declared' || status === 'estimated' || status === 'partial'
}

/**
 * Cifra que cuenta como total de una magnitud (diseño §4.3): el cálculo
 * exacto; si no, el previsto del entrenador; si no, el estimado; si no
 * (parcial o nada), ninguna.
 * @param {number | null} computedValue
 * @param {CardioTotalStatus} computedStatus
 * @param {number | null | undefined} declaredValue
 * @returns {CardioTotalChoice}
 */
export function chooseTotal(computedValue, computedStatus, declaredValue) {
  if (computedStatus === 'exact' && computedValue !== null) return { value: computedValue, status: 'exact', computed: computedStatus }
  const declared = positiveOrNull(declaredValue)
  if (declared !== null) return { value: declared, status: 'declared', computed: computedStatus }
  if (computedStatus === 'estimated' && computedValue !== null) return { value: computedValue, status: 'estimated', computed: computedStatus }
  return { value: null, status: computedStatus === 'partial' ? 'partial' : 'none', computed: computedStatus }
}

/**
 * ¿Los totales guardados de una fila v1 son una suma parcial automática del
 * editor antiguo? Pasa cuando una de las dos cifras coincide con la parte
 * conocida de los bloques (con el cálculo de entonces, `analyzeCardioStructure`)
 * y ese cálculo no estaba completo. Entonces ninguna de las dos se toma como
 * total previsto.
 * @param {CardioPlanInput} input
 * @returns {boolean}
 */
export function legacyTotalsLookAutomatic(input) {
  const found = findV1Blocks(input)
  if (!found) return false
  const old = analyzeCardioStructure(found.holders[0])
  const distance = positiveOrNull(input?.target_distance_km)
  const duration = positiveOrNull(input?.target_duration_min)
  return (!old.distanceComplete && distance !== null && old.knownDistanceKm !== null && Math.abs(distance - old.knownDistanceKm) < 0.002)
    || (!old.durationComplete && duration !== null && old.knownDurationMin !== null && Math.abs(duration - old.knownDurationMin) < 0.1)
}

function declaredFromColumns(input) {
  const distance = positiveOrNull(input?.target_distance_km)
  const duration = positiveOrNull(input?.target_duration_min)
  return { distance_m: distance === null ? null : Math.round(distance * 1000), duration_s: duration === null ? null : Math.round(duration * 60) }
}

/**
 * Totales de una fila ya leída:
 * - pasos v2: cálculo con el contexto guardado y `structure.declared`;
 * - bloques v1: cálculo sin contexto, y `target_*` como previsto (salvo que
 *   sean una suma parcial automática del editor antiguo);
 * - texto libre o vacía: las cifras escritas a mano en `target_*`, tal cual.
 *
 * @param {CardioPlanRead} read
 * @param {CardioPlanInput} input
 * @returns {CardioTotals}
 */
export function resolveCardioTotals(read, input) {
  if (read.plan) {
    const estimate = computePlanEstimate(read.plan, read.source === 'steps' ? read.plan.context ?? null : null)
    const declared = read.source === 'steps'
      ? { distance_m: positiveOrNull(read.plan.declared?.distance_m), duration_s: positiveOrNull(read.plan.declared?.duration_s) }
      : legacyTotalsLookAutomatic(input) ? { distance_m: null, duration_s: null } : declaredFromColumns(input)
    return {
      estimate, declared,
      distance: chooseTotal(estimate.distance_m, estimate.distance_status, declared.distance_m),
      duration: chooseTotal(estimate.duration_s, estimate.duration_status, declared.duration_s),
    }
  }
  const written = declaredFromColumns(input)
  const choice = (value) => (value === null ? { value: null, status: 'none', computed: 'none' } : { value, status: 'exact', computed: 'exact' })
  return {
    estimate: null,
    declared: { distance_m: null, duration_s: null },
    distance: /** @type {CardioTotalChoice} */ (choice(written.distance_m)),
    duration: /** @type {CardioTotalChoice} */ (choice(written.duration_s)),
  }
}

/**
 * Distancia (km) y tiempo (min) que cuentan como total de una sesión, con su
 * estado. Nunca devuelve una suma parcial como total. La usan la temporada, el
 * planificador por bloques, Strava, `/summary`, el MCP y los avisos a través de
 * `cardioSessionMetrics`.
 * @param {CardioPlanInput} input
 * @returns {CardioSessionMetrics}
 */
export function cardioPlanMetrics(input) {
  const totals = resolveCardioTotals(readCardioPlan(input), input)
  return {
    distanceKm: totals.distance.value === null ? null : Math.round(totals.distance.value) / 1000,
    durationMin: totals.duration.value === null ? null : Math.round(totals.duration.value / 6) / 10,
    distanceStatus: totals.distance.status,
    durationStatus: totals.duration.status,
  }
}
