// Sesiones de fuerza guardadas (scheduled_strength_sessions) que ya no tocan.
//
// Al mover un día de un programa se guarda una sesión con esa fecha. Si después
// el programa se archiva (porque empieza otro), esa sesión sigue en la tabla con
// su fecha futura y aparecía en el calendario junto al programa nuevo: un día
// «extra» o un día duplicado. Las pendientes de un programa archivado no se
// enseñan; las hechas sí, porque son historial del atleta.
//
// JS puro con import relativo: lo usan la web y el MCP (Deno).

/**
 * ¿La sesión es una pendiente de un programa archivado?
 * @param {{ is_completed?: boolean | null }} session
 * @param {string | null | undefined} programStatus estado del programa de la sesión
 */
export function isStalePendingSession(session, programStatus) {
  return !session?.is_completed && programStatus === 'archived'
}

/**
 * Quita las pendientes de programas archivados.
 * @template {{ program_id?: string | null, is_completed?: boolean | null }} T
 * @param {T[]} sessions
 * @param {Map<string, string | null | undefined> | Record<string, string | null | undefined>} statusByProgram
 * @returns {T[]}
 */
export function dropStalePendingSessions(sessions, statusByProgram) {
  const statusOf = (id) => (statusByProgram instanceof Map ? statusByProgram.get(id) : statusByProgram?.[id])
  return (sessions ?? []).filter((session) => !isStalePendingSession(session, session?.program_id ? statusOf(session.program_id) : null))
}
