// Series por grupo muscular en la temporada (NXT-191, fase 2).
//
// El grupo de un ejercicio es el de Analítica: el grupo principal de su
// ejercicio del catálogo y, si no tiene, el de su clave interna (muscle_groups).
// Un ejercicio cuenta solo para su grupo principal (el press de banca, para
// pecho). Los grupos que no cuentan para el volumen (Piernas, Cuerpo completo,
// Cardio, No aplica) y los ejercicios sin grupo cuentan en las series totales,
// pero no en ningún grupo: salen aparte para que el entrenador los vea.
//
// Puro, para node --test. Lo usan la web y el MCP.

/** Clave de los ejercicios sin grupo */
export const NO_GROUP = 'Sin grupo'
/** Clave de los grupos que no cuentan para el volumen por grupo */
export const OTHER_GROUPS = 'Otros grupos'

/** Tope del objetivo de series de un grupo en una semana (igual que la base de datos) */
export const MAX_GROUP_SETS = 300

/**
 * Grupos que admiten objetivo: los que cuentan para el volumen, en el orden
 * de muscle_groups. El MCP los usa para validar sin leer la tabla; la base de
 * datos vuelve a comprobarlo.
 */
export const VOLUME_MUSCLE_GROUPS = [
  'Pecho', 'Espalda', 'Hombros', 'Bíceps', 'Tríceps', 'Cuádriceps', 'Isquiotibiales', 'Glúteos',
  'Aductores', 'Gemelos', 'Tibial anterior', 'Abdomen',
]

/**
 * Función que da la clave de grupo de un ejercicio a partir de muscle_groups.
 * @param {Array<{ name: string, legacy_key?: string | null, counts_for_volume?: boolean | null }>} muscleGroups
 * @returns {(exercise: { catalog_group?: string | null, muscle_group?: string | null } | null | undefined) => string}
 */
export function groupResolver(muscleGroups) {
  const byLegacy = new Map()
  const counts = new Map()
  for (const group of muscleGroups ?? []) {
    if (group.legacy_key) byLegacy.set(group.legacy_key, group.name)
    counts.set(group.name, group.counts_for_volume !== false)
  }
  return (exercise) => {
    const group = exercise?.catalog_group || byLegacy.get(exercise?.muscle_group) || null
    if (!group) return NO_GROUP
    // Como en Analítica: un grupo que no está en la tabla cuenta
    return counts.get(group) === false ? OTHER_GROUPS : group
  }
}

/** Grupo principal del catálogo de una fila de training_exercises con exercise_catalog(primary_group) */
export function catalogGroupOf(row) {
  const catalog = Array.isArray(row?.exercise_catalog) ? row.exercise_catalog[0] : row?.exercise_catalog
  return catalog?.primary_group ?? null
}

/**
 * Orden para enseñar grupos: los de muscle_groups en su orden, después los
 * desconocidos por nombre y al final «Otros grupos» y «Sin grupo».
 * @param {string[]} keys
 * @param {string[]} [order]
 */
export function sortGroups(keys, order = VOLUME_MUSCLE_GROUPS) {
  const rank = (key) => {
    if (key === NO_GROUP) return 10_001
    if (key === OTHER_GROUPS) return 10_000
    const index = order.indexOf(key)
    return index === -1 ? 5_000 : index
  }
  return [...keys].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'es'))
}

/** ¿La clave es un grupo con objetivo posible (no «Sin grupo» ni «Otros grupos»)? */
export function isTargetGroup(key) {
  return key !== NO_GROUP && key !== OTHER_GROUPS
}
