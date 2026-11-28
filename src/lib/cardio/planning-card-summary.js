import { buildCardioSessionView } from './session-view.js'

/**
 * Línea de totales de la tarjeta del calendario: la misma `metricsText` que ve
 * el atleta («≈ 13 km · ≈ 1 h 10 min», «9,6 km + 28 min por tiempo»). Cadena
 * vacía si no hay nada que mostrar.
 * @param {Record<string, any> | null | undefined} session fila de cardio_sessions (o el elemento del calendario)
 * @returns {string}
 */
export function buildPlanningCardioSummary(session) {
  if (!session || typeof session !== 'object') return ''
  return buildCardioSessionView(session).metricsText ?? ''
}
