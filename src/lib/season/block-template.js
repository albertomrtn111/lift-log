// Plantilla para rellenar las semanas de un bloque de fuerza (NXT-191, §4.6 de
// docs/season-strength/propuesta.md).
//
// Ejemplo de la propuesta, 6 semanas: series 50 y +4 por semana, RIR de 3 a 1,
// descarga cada 4 semanas al 60 % de las series y RIR +2:
//   S1 50 · 3   S2 54 · 2,5   S3 58 · 2   S4 descarga 35 · 4   S5 62 · 1,5   S6 66 · 1
// - La progresión solo avanza en las semanas de carga: la descarga no cuenta.
// - La descarga parte de la última semana de carga (58 × 60 % = 35) y suma el RIR.
// - El RIR va en línea recta por las semanas de carga y se redondea a medios.
// - Las series por grupo suben y bajan en la misma proporción que el total.
// - Las semanas de descarga pasan a tipo «descarga»; una semana marcada como
//   descarga que ya no lo es vuelve a «carga»; los demás tipos no se tocan.
//
// Puro, para node --test.

import { MAX_TARGET_RIR, MAX_TARGET_SETS } from './strength.js'
import { MAX_GROUP_SETS } from './muscle-groups.js'

function toHalf(value) {
  return Math.round(value * 2) / 2
}

/**
 * Comprueba los datos de la plantilla. Devuelve el error para el entrenador o null.
 * @param {{ weekCount: number, startSets: number, stepSets: number, rirFrom: number | null, rirTo: number | null, deloadEvery: number | null, deloadPercent: number, deloadRirPlus: number }} input
 */
export function blockTemplateError(input) {
  if (!(input.weekCount >= 1)) return 'El bloque no tiene semanas.'
  if (!Number.isInteger(input.startSets) || input.startSets < 1 || input.startSets > MAX_TARGET_SETS) return 'Las series de partida van de 1 a 1000.'
  if (!Number.isInteger(input.stepSets) || Math.abs(input.stepSets) > 100) return 'La subida por semana es un número entero (puede ser negativo).'
  for (const rir of [input.rirFrom, input.rirTo]) {
    if (rir !== null && (rir < 0 || rir > MAX_TARGET_RIR || !Number.isInteger(rir * 2))) return 'El RIR va de 0 a 10 en medios (1,5).'
  }
  if (input.deloadEvery !== null) {
    if (!Number.isInteger(input.deloadEvery) || input.deloadEvery < 2 || input.deloadEvery > 12) return 'La descarga va cada 2 a 12 semanas.'
    if (!(input.deloadPercent > 0 && input.deloadPercent <= 100)) return 'El porcentaje de la descarga va de 1 a 100.'
    if (!(input.deloadRirPlus >= 0 && input.deloadRirPlus <= 5 && Number.isInteger(input.deloadRirPlus * 2))) return 'El RIR de la descarga sube de 0 a 5, en medios.'
  }
  return null
}

/**
 * Objetivos de cada semana del bloque.
 *
 * @param {{
 *   weeks: Array<{ weekStart: string, weekType: string, hasTargets: boolean }>,
 *   startSets: number, stepSets: number,
 *   rirFrom: number | null, rirTo: number | null,
 *   deloadEvery: number | null, deloadPercent: number, deloadRirPlus: number,
 *   groups?: Record<string, number>,
 * }} input
 * @returns {Array<{ weekStart: string, deload: boolean, sets: number, rir: number | null, groups: Record<string, number>, weekType: string, overwrites: boolean, typeChanges: boolean }>}
 */
export function fillBlock({ weeks, startSets, stepSets, rirFrom, rirTo, deloadEvery, deloadPercent, deloadRirPlus, groups = {} }) {
  const isDeload = (position) => deloadEvery !== null && deloadEvery >= 2 && (position + 1) % deloadEvery === 0
  const loadingCount = weeks.filter((_, position) => !isDeload(position)).length
  const rirAt = (index) => {
    if (rirFrom === null) return null
    const to = rirTo ?? rirFrom
    return toHalf(loadingCount > 1 ? rirFrom + ((to - rirFrom) * index) / (loadingCount - 1) : rirFrom)
  }
  const groupSets = (sets) => Object.fromEntries(Object.entries(groups)
    .filter(([, start]) => Number(start) > 0)
    .map(([group, start]) => [group, Math.min(MAX_GROUP_SETS, Math.max(0, Math.round((Number(start) * sets) / startSets)))]))

  let loadingIndex = 0
  let last = { sets: startSets, rir: rirAt(0) }
  return weeks.map((week, position) => {
    let sets
    let rir
    const deload = isDeload(position)
    if (deload) {
      sets = Math.max(0, Math.round((last.sets * deloadPercent) / 100))
      rir = last.rir === null ? null : Math.min(MAX_TARGET_RIR, toHalf(last.rir + deloadRirPlus))
    } else {
      sets = Math.min(MAX_TARGET_SETS, Math.max(0, startSets + stepSets * loadingIndex))
      rir = rirAt(loadingIndex)
      last = { sets, rir }
      loadingIndex += 1
    }
    const weekType = deload ? 'descarga' : week.weekType === 'descarga' ? 'carga' : week.weekType
    return {
      weekStart: week.weekStart,
      deload,
      sets,
      rir,
      groups: groupSets(sets),
      weekType,
      overwrites: week.hasTargets,
      typeChanges: weekType !== week.weekType,
    }
  })
}
