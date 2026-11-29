// Claves de deporte y tipo de sesión para los generadores de IA de la web
// (planificación semanal, bloque y plantillas). Salen del catálogo único
// (taxonomy.js), así que la IA usa los mismos tipos que el editor y el MCP.
// Diseño §2.5 y §7.

import { CARDIO_SPORTS, cardioCategoryFor, cardioStorageFields, resolveCardioSportAndType } from './taxonomy.js'

/**
 * Claves que se le dan a la IA: «run/series», «bike/rodaje», «hybrid/simulacion», «other».
 * @param {{ hybrid?: boolean }} [options] `hybrid: false` deja fuera los híbridos (van aparte)
 * @returns {string[]}
 */
export function cardioAITypeKeys({ hybrid = true } = {}) {
  const keys = []
  for (const sport of CARDIO_SPORTS) {
    if (!hybrid && sport.key === 'hybrid') continue
    if (!sport.sessionTypes.length) keys.push(sport.key)
    for (const type of sport.sessionTypes) keys.push(`${sport.key}/${type.key}`)
  }
  return keys
}

/**
 * Lista para el texto de las instrucciones: «run/series: Series (Carrera)».
 * @param {{ hybrid?: boolean }} [options]
 * @returns {string[]}
 */
export function cardioAITypeLines({ hybrid = true } = {}) {
  const lines = []
  for (const sport of CARDIO_SPORTS) {
    if (!hybrid && sport.key === 'hybrid') continue
    if (!sport.sessionTypes.length) lines.push(`${sport.key}: ${sport.label} (escribe en el título qué es: pádel, elíptica…)`)
    for (const type of sport.sessionTypes) lines.push(`${sport.key}/${type.key}: ${type.label} (${sport.label})`)
  }
  return lines
}

/**
 * Deporte y tipo de una clave de la IA. Acepta también las claves antiguas
 * («rodaje», «series», «bike», «swim», «hybrid») y cualquier texto que
 * entienda la taxonomía; lo desconocido queda como carrera sin tipo.
 * @param {string | null | undefined} value
 * @returns {{ sport: import('./taxonomy.js').CardioSport, sessionType: string | null }}
 */
export function parseCardioAIType(value) {
  const text = String(value ?? '').trim()
  const [sportKey, typeKey] = text.split('/')
  if (typeKey !== undefined) {
    return resolveCardioSportAndType({ structure: { sport: sportKey.trim(), sessionType: typeKey.trim() } })
  }
  if (CARDIO_SPORTS.some((sport) => sport.key === text)) return resolveCardioSportAndType({ structure: { sport: text } })
  return resolveCardioSportAndType({ training_type: text })
}

/**
 * Clave canónica («run/series», «bike», «other») de lo que devuelva la IA.
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function cardioAITypeKey(value) {
  const { sport, sessionType } = parseCardioAIType(value)
  return sessionType ? `${sport}/${sessionType}` : sport
}

/**
 * Etiqueta de la tarjeta para una clave de la IA («Series · Carrera»).
 * @param {string | null | undefined} value
 * @param {{ name?: string | null }} [options] nombre de la sesión (etiqueta de «Otro»)
 */
export function cardioAITypeLabel(value, { name = null } = {}) {
  const { sport, sessionType } = parseCardioAIType(value)
  return cardioCategoryFor(sport, sessionType, { name }).label
}

/**
 * Columnas de deporte y tipo para guardar una sesión de la IA.
 * @param {string | null | undefined} value
 * @param {{ customName?: string | null }} [options]
 */
export function cardioAIStorage(value, { customName = null } = {}) {
  const { sport, sessionType } = parseCardioAIType(value)
  return cardioStorageFields({ sport, sessionType, customName })
}
