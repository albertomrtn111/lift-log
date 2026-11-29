// Qué revisiones pendientes quedan sustituidas al enviar una nueva.
//
// Al enviar una revisión de una programación se archivan las pendientes de esa
// misma programación y también las sueltas, sin programación: las creó el
// sistema antiguo de envíos o un envío a mano cuando el atleta aún no tenía
// programación. Si no, se quedaban «Esperando respuesta» para siempre encima de
// la lista del coach (y abiertas para el atleta) aunque ya hubiera otras nuevas.
// Las pendientes de otra programación del mismo atleta no se tocan.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Filtro `or` de PostgREST para las pendientes que sustituye una revisión nueva
 * de la programación `scheduleId`.
 *
 * @param {string} scheduleId
 * @returns {string}
 */
export function supersededPendingFilter(scheduleId) {
  if (typeof scheduleId !== 'string' || !UUID.test(scheduleId)) {
    throw new Error('Programación de revisión no válida')
  }
  return `review_schedule_id.eq.${scheduleId},review_schedule_id.is.null`
}

/**
 * La misma regla sobre una fila: ¿la sustituye una revisión nueva de `scheduleId`?
 *
 * @param {{ status: string | null, review_schedule_id: string | null }} checkin
 * @param {string} scheduleId
 * @returns {boolean}
 */
export function isSupersededBy(checkin, scheduleId) {
  if (checkin.status !== 'pending') return false
  return checkin.review_schedule_id === null || checkin.review_schedule_id === scheduleId
}
