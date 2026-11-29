// Emparejamiento de una actividad de Strava con una sesión planificada (diseño
// §7). Puro, para probarlo con node --test:
// - el deporte de la sesión sale de la taxonomía (resolveCardioCategory), así
//   que un Hyrox, un híbrido o un pádel nunca se emparejan con una carrera;
// - los totales salen de cardioSessionMetrics: una sesión sin total (un Hyrox,
//   un rodaje con tramos por tiempo) no se descarta por distancia ni por tiempo.

import { mapStravaSportToDiscipline } from './sport-mapping.js'
import { resolveCardioCategory } from '../cardio/taxonomy.js'
import { cardioSessionMetrics } from '../cardio/structure.js'

/** Deporte de la taxonomía para cada disciplina de Strava. */
const DISCIPLINE_SPORT = { Running: 'run', Bicicleta: 'bike', 'Natación': 'swim' }

/**
 * Deporte de la actividad de Strava («run», «bike», «swim») o null si no se importa.
 * @param {{ sport_type?: string | null, type?: string | null }} activity
 * @returns {'run' | 'bike' | 'swim' | null}
 */
export function stravaActivitySport(activity) {
  const discipline = mapStravaSportToDiscipline(activity)
  return discipline ? /** @type {'run' | 'bike' | 'swim'} */ (DISCIPLINE_SPORT[discipline] ?? null) : null
}

/**
 * ¿La sesión planificada es del mismo deporte que la actividad?
 * @param {Record<string, any>} session fila de `cardio_sessions` (CARDIO_PLAN_COLUMNS)
 * @param {{ sport_type?: string | null, type?: string | null }} activity
 */
export function planMatchesActivity(session, activity) {
  const sport = stravaActivitySport(activity)
  if (!sport) return false
  return resolveCardioCategory(session).sport === sport
}

/** @param {number} actual @param {number} planned */
function ratioScore(actual, planned) {
  const ratio = Math.abs(actual - planned) / planned
  if (ratio <= 0.2) return 3
  if (ratio <= 0.35) return 1
  return -2
}

/**
 * Puntuación de una sesión para una actividad: el mismo día suma más, y la
 * distancia y el tiempo totales (si la sesión los tiene) suman o restan.
 * @param {Record<string, any>} session
 * @param {{ distance?: number | null, moving_time?: number | null }} activity
 * @param {string} localDate fecha local de la actividad (AAAA-MM-DD)
 */
export function scorePlanMatch(session, activity, localDate) {
  let score = session.scheduled_date === localDate ? 4 : 2
  const { distanceKm, durationMin } = cardioSessionMetrics(session)
  const actualKm = Number(activity.distance ?? 0) / 1000
  const actualMin = Number(activity.moving_time ?? 0) / 60
  if (distanceKm && actualKm > 0) score += ratioScore(actualKm, distanceKm)
  if (durationMin && actualMin > 0) score += ratioScore(actualMin, durationMin)
  return score
}

/**
 * Sesión planificada que corresponde a la actividad, o null si no hay una
 * clara (sin la misma disciplina, o con dos candidatas casi empatadas).
 * @param {Array<Record<string, any>>} sessions sesiones sin hacer de ±1 día, sin las importadas de Strava
 * @param {{ sport_type?: string | null, type?: string | null, distance?: number | null, moving_time?: number | null }} activity
 * @param {string} localDate
 * @returns {string | null} id de la sesión
 */
export function pickPlannedSessionMatch(sessions, activity, localDate) {
  const scored = sessions
    .filter((session) => !session.source_provider && planMatchesActivity(session, activity))
    .map((session) => ({ session, score: scorePlanMatch(session, activity, localDate) }))
    .sort((a, b) => b.score - a.score)
  if (scored[0]?.score >= 4 && (!scored[1] || scored[0].score - scored[1].score >= 2)) return String(scored[0].session.id)
  return null
}
