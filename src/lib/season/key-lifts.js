// Levantamientos clave de la temporada (NXT-193, fase 4): e1RM objetivo de 1 a
// 3 ejercicios de la biblioteca en una semana (final de un bloque o test).
//
// Lo conseguido usa la regla de Analítica: e1RM de Epley con series de 1 a 12
// repeticiones y algo de carga, solo series registradas en la app (sin Modo
// Sala), por su fecha real. Para cada objetivo se dan:
// - inWeek: la mejor serie de la semana objetivo (la de la semana de test).
// - untilWeek: la mejor desde el inicio de la temporada hasta esa semana
//   (llegar antes también cuenta).
// - baseline: la mejor de las 12 semanas antes de la temporada (punto de partida).
//
// Puro, para node --test. Lo usan la web y el MCP.

import { epley1RM } from '../training/progress-summary.js'
import { addDays, mondayOf, weekTiming } from './volume.js'

/** Como Analítica: con más de 12 repeticiones la estimación no es fiable */
export const E1RM_MAX_REPS = 12
/** Semanas antes de la temporada para el punto de partida */
export const BASELINE_WEEKS = 12
/** Ejercicios distintos con objetivo por temporada */
export const MAX_KEY_LIFTS = 3

function round1(value) {
  return Math.round(value * 10) / 10
}

/** e1RM de una serie con la regla de Analítica, o null si no cuenta */
export function setE1rm(set) {
  const weightKg = Number(set?.weightKg)
  const reps = Number(set?.reps)
  if (!(weightKg > 0) || !Number.isInteger(reps) || reps < 1 || reps > E1RM_MAX_REPS) return null
  return epley1RM({ weightKg, reps })
}

/**
 * Mejor serie (por e1RM) entre dos fechas incluidas.
 * @param {Array<{ exerciseId: string, date: string, weightKg: number, reps: number }>} sets
 */
export function bestE1rm(sets, exerciseId, from, to) {
  let best = null
  for (const set of sets ?? []) {
    if (set.exerciseId !== exerciseId) continue
    const date = String(set.date).slice(0, 10)
    if ((from && date < from) || (to && date > to)) continue
    const e1rm = setE1rm(set)
    if (e1rm === null) continue
    if (!best || e1rm > best.e1rm) best = { e1rm: round1(e1rm), date, weightKg: Number(set.weightKg), reps: Number(set.reps) }
  }
  return best
}

/**
 * Progreso de cada levantamiento clave.
 *
 * @param {{
 *   keyLifts: Array<{ id: string, exerciseId: string, exerciseName?: string | null, weekStart: string, target: number, note?: string | null }>,
 *   sets: Array<{ exerciseId: string, date: string, weightKg: number, reps: number }>,
 *   seasonStart: string,
 *   today: string,
 * }} input
 */
export function keyLiftProgress({ keyLifts, sets, seasonStart, today }) {
  return (keyLifts ?? []).map((lift) => {
    const weekStart = mondayOf(lift.weekStart)
    const weekEnd = addDays(weekStart, 6)
    const timing = weekTiming(weekStart, today)
    const inWeek = timing === 'future' ? null : bestE1rm(sets, lift.exerciseId, weekStart, weekEnd)
    const untilWeek = bestE1rm(sets, lift.exerciseId, seasonStart, weekEnd < today ? weekEnd : today)
    const baseline = bestE1rm(sets, lift.exerciseId, addDays(seasonStart, -7 * BASELINE_WEEKS), addDays(seasonStart, -1))
    const target = Number(lift.target)
    const reached = untilWeek !== null && untilWeek.e1rm >= target
    return {
      ...lift,
      weekStart,
      timing,
      inWeek,
      untilWeek,
      baseline,
      percent: untilWeek ? Math.round((untilWeek.e1rm / target) * 100) : null,
      // reached: ya llegó; pending: aún hay tiempo; missed: la semana pasó sin llegar
      status: reached ? 'reached' : timing === 'past' ? 'missed' : 'pending',
    }
  })
}

/**
 * Comprueba una lista de levantamientos clave antes de guardarla.
 * @param {Array<{ exerciseId: string, weekStart: string, target: number }>} keyLifts
 * @param {string[]} seasonWeeks lunes de las semanas de la temporada
 */
export function keyLiftsError(keyLifts, seasonWeeks) {
  const exercises = new Set((keyLifts ?? []).map((lift) => lift.exerciseId))
  if (exercises.size > MAX_KEY_LIFTS) return `Una temporada tiene como mucho ${MAX_KEY_LIFTS} levantamientos clave.`
  const seen = new Set()
  for (const lift of keyLifts ?? []) {
    if (!(Number(lift.target) > 0 && Number(lift.target) <= 1000)) return 'El e1RM objetivo va de 1 a 1000 kg.'
    const valid = /^\d{4}-\d{2}-\d{2}/.test(String(lift.weekStart ?? ''))
    if (!valid) return `La semana no es de la temporada (tiene ${seasonWeeks.length} semanas).`
    if (!seasonWeeks.includes(mondayOf(lift.weekStart))) return `La semana del ${lift.weekStart} no es de la temporada.`
    const key = `${lift.exerciseId}:${mondayOf(lift.weekStart)}`
    if (seen.has(key)) return 'Ese ejercicio ya tiene objetivo en esa semana.'
    seen.add(key)
  }
  return null
}
