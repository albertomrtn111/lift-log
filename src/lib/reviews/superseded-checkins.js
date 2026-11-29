// Qué revisiones pendientes quedan sustituidas al enviar una nueva.
//
// Al enviar una revisión de una programación se archivan las pendientes de esa
// misma programación y también:
// - las sueltas, sin programación: las creó el sistema antiguo de envíos o un
//   envío a mano cuando el atleta aún no tenía programación;
// - las de programaciones pausadas del atleta (p. ej. el coach cambió la
//   plantilla: pausó la vieja y creó otra), que ya no mandarán nada más.
// Si no, se quedaban «Esperando respuesta» para siempre encima de la lista del
// coach (y abiertas para el atleta) aunque ya hubiera otras nuevas. Las
// pendientes de otra programación activa del mismo atleta no se tocan.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** @param {unknown} id */
function assertScheduleId(id) {
  if (typeof id !== 'string' || !UUID.test(id)) {
    throw new Error('Programación de revisión no válida')
  }
  return id
}

/**
 * Filtro `or` de PostgREST para las pendientes que sustituye una revisión nueva
 * de la programación `scheduleId`. `pausedScheduleIds`: programaciones pausadas
 * del mismo atleta.
 *
 * @param {string} scheduleId
 * @param {readonly string[]} [pausedScheduleIds]
 * @returns {string}
 */
export function supersededPendingFilter(scheduleId, pausedScheduleIds = []) {
  const ids = [...new Set([scheduleId, ...pausedScheduleIds].map(assertScheduleId))]
  return `review_schedule_id.in.(${ids.join(',')}),review_schedule_id.is.null`
}

/**
 * La misma regla sobre una fila: ¿la sustituye una revisión nueva de `scheduleId`?
 *
 * @param {{ status: string | null, review_schedule_id: string | null }} checkin
 * @param {string} scheduleId
 * @param {readonly string[]} [pausedScheduleIds]
 * @returns {boolean}
 */
export function isSupersededBy(checkin, scheduleId, pausedScheduleIds = []) {
  if (checkin.status !== 'pending') return false
  const own = checkin.review_schedule_id
  return own === null || own === scheduleId || pausedScheduleIds.includes(own)
}
