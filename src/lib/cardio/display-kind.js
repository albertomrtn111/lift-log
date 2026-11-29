import { resolveCardioCategory } from './taxonomy.js'

/**
 * @typedef {'running' | 'series' | 'tempo' | 'progressive' | 'fartlek' | 'bike' | 'swim' | 'hybrid' | 'other'} CardioDisplayKind
 */

const RUN_KINDS = { series: 'series', tempo: 'tempo', progressive: 'progressive', fartlek: 'fartlek' }

/**
 * Clase visual de una sesión de cardio. Envuelve `resolveCardioCategory`
 * (catálogo único de `taxonomy.js`): bici, natación, híbrido y otro tienen la
 * suya; en carrera se distinguen series, tempo, progresivo y fartlek.
 *
 * @param {string | null | undefined} activityType columna `activity_type`
 * @param {string | null | undefined} trainingType tipo guardado (`structure.trainingType` o la columna `training_type`)
 * @param {{ structure?: any, name?: string | null }} [extra] la fila completa, si se tiene (manda `structure.sport`)
 * @returns {CardioDisplayKind}
 */
export function resolveCardioDisplayKind(activityType, trainingType, extra = {}) {
  const category = resolveCardioCategory({
    activity_type: activityType ?? null,
    training_type: trainingType ?? null,
    structure: extra.structure ?? null,
    name: extra.name ?? null,
  })
  if (category.sport !== 'run') return category.sport
  return /** @type {CardioDisplayKind} */ (RUN_KINDS[category.sessionType ?? ''] ?? 'running')
}
