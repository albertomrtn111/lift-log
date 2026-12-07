// «Última vez» y récord de cada ejercicio en la pantalla Fuerza del atleta.
//
// El mismo ejercicio se reconoce entre programas por catalog_exercise_id, no por el
// nombre. Una sesión es un ejercicio de un día en una semana (o un ejercicio hecho en
// sala ese día), y de cada una cuenta su mejor serie: la de más kg y, a igualdad, más
// reps. Una serie cuenta si tiene kg y reps (así la marca el trigger de performed_at).
//
// - Última vez: la sesión más reciente antes de la que se está apuntando, sea del
//   programa que sea. Del programa abierto no cuentan esa misma sesión ni las semanas
//   siguientes (si mira la semana 2 no le salen datos de la 3); si ya la ha apuntado,
//   tampoco lo que hizo después.
// - Récord: la mejor serie de todas esas sesiones. Solo se enseña si supera a la de la
//   última vez.
//
// Puro, para node --test.

/**
 * @typedef {{ kg: number, reps: number }} BestSet
 * @typedef {{
 *   exerciseId: string | null,
 *   programId: string | null,
 *   week: number | null,
 *   date: string,
 *   kg: number,
 *   reps: number,
 * }} ReferenceSession
 * @typedef {{ kg: number, reps: number, date: string }} ReferenceMark
 * @typedef {{ last: ReferenceMark, record: ReferenceMark | null }} ExerciseReference
 * @typedef {{ last: string, lastDay: string, record: string | null }} ExerciseReferenceView
 */

/**
 * true si a es mejor serie que b: más kg y, con los mismos kg, más reps.
 * @param {BestSet} a
 * @param {BestSet} b
 */
export function isBetterSet(a, b) {
    if (a.kg !== b.kg) return a.kg > b.kg
    return a.reps > b.reps
}

/** @param {unknown} value */
function toNumber(value) {
    if (value === null || value === undefined || value === '') return null
    const number = Number(value)
    return Number.isFinite(number) ? number : null
}

/**
 * Agrupa las series en sesiones con su mejor serie, por ejercicio del catálogo y de
 * la más reciente a la más antigua.
 *
 * @param {{
 *   exercises: Array<{ id: string, program_id: string, catalog_exercise_id: string | null }>,
 *   sets: Array<{ exercise_id: string, week_index: number, weight_kg: unknown, reps: unknown, performed_at: string | null }>,
 *   studioSets?: Array<{ catalog_exercise_id: string | null, performed_at: string | null, load_kg: unknown, reps: unknown }>,
 * }} input
 * @returns {Record<string, ReferenceSession[]>}
 */
export function buildExerciseHistory({ exercises, sets, studioSets = [] }) {
    const exerciseById = new Map(exercises.map(exercise => [exercise.id, exercise]))
    /** @type {Map<string, ReferenceSession & { catalogId: string }>} */
    const sessions = new Map()

    /**
     * @param {string} key
     * @param {Omit<ReferenceSession, 'kg' | 'reps' | 'date'> & { catalogId: string }} base
     * @param {string} date
     * @param {number} kg
     * @param {number} reps
     */
    function add(key, base, date, kg, reps) {
        const current = sessions.get(key)
        if (!current) {
            sessions.set(key, { ...base, date, kg, reps })
            return
        }
        // La sesión es del día en que se apuntó la última serie
        if (date > current.date) current.date = date
        if (isBetterSet({ kg, reps }, current)) {
            current.kg = kg
            current.reps = reps
        }
    }

    for (const set of sets) {
        const exercise = exerciseById.get(set.exercise_id)
        const kg = toNumber(set.weight_kg)
        const reps = toNumber(set.reps)
        if (!exercise?.catalog_exercise_id || kg === null || reps === null || reps <= 0 || !set.performed_at) continue
        add(
            `online:${exercise.id}:${set.week_index}`,
            {
                catalogId: exercise.catalog_exercise_id,
                exerciseId: exercise.id,
                programId: exercise.program_id,
                week: set.week_index,
            },
            set.performed_at,
            kg,
            reps,
        )
    }

    for (const set of studioSets) {
        const kg = toNumber(set.load_kg)
        const reps = toNumber(set.reps)
        if (!set.catalog_exercise_id || kg === null || reps === null || reps <= 0 || !set.performed_at) continue
        add(
            `studio:${set.catalog_exercise_id}:${set.performed_at.slice(0, 10)}`,
            { catalogId: set.catalog_exercise_id, exerciseId: null, programId: null, week: null },
            set.performed_at,
            kg,
            reps,
        )
    }

    /** @type {Record<string, ReferenceSession[]>} */
    const byCatalog = {}
    for (const { catalogId, ...session } of sessions.values()) {
        ;(byCatalog[catalogId] ??= []).push(session)
    }
    for (const list of Object.values(byCatalog)) {
        list.sort((a, b) => (a.date === b.date ? (b.week ?? 0) - (a.week ?? 0) : a.date < b.date ? 1 : -1))
    }
    return byCatalog
}

/**
 * Última vez y récord de un ejercicio del programa abierto en la semana elegida.
 * null si no hay ninguna sesión anterior.
 *
 * @param {ReferenceSession[] | undefined} sessions de buildExerciseHistory, de más reciente a más antigua
 * @param {{ programId: string, exerciseId: string, week: number }} current
 * @returns {ExerciseReference | null}
 */
export function pickExerciseReference(sessions, current) {
    if (!sessions?.length) return null
    const isCurrent = (/** @type {ReferenceSession} */ session) =>
        session.programId === current.programId && session.week === current.week && session.exerciseId === current.exerciseId
    // Si ya la ha apuntado, nada de después (al repasar una semana pasada no salen días posteriores)
    const own = sessions.find(isCurrent)
    const before = sessions.filter(session => {
        if (isCurrent(session)) return false
        if (own && session.date >= own.date) return false
        if (session.programId !== current.programId || session.week === null) return true
        return session.week <= current.week
    })
    if (before.length === 0) return null

    const [latest] = before
    let best = latest
    for (const session of before) {
        if (isBetterSet(session, best)) best = session
    }
    return {
        last: { kg: latest.kg, reps: latest.reps, date: latest.date },
        record: best === latest ? null : { kg: best.kg, reps: best.reps, date: best.date },
    }
}

const DAY_MS = 86_400_000
/** Desde aquí el día ya no aporta: «dic 2025» en vez de «10 dic». */
const RECENT_DAYS = 300
const KG_FORMAT = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })

/**
 * «80 kg × 8»; sin peso (dominadas, fondos…), «12 reps».
 * @param {{ kg: number, reps: number }} mark
 */
export function formatReferenceMark(mark) {
    return mark.kg > 0 ? `${KG_FORMAT.format(mark.kg)} kg × ${mark.reps}` : `${mark.reps} reps`
}

/**
 * Día de la sesión, corto: «21 nov»; si es de hace casi un año o más, «dic 2025».
 * Con la zona del espacio, para que el servidor y el móvil pinten lo mismo.
 * @param {string} iso
 * @param {{ timeZone?: string, now?: number }} [options]
 */
export function formatReferenceDay(iso, { timeZone = 'Europe/Madrid', now = Date.now() } = {}) {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return ''
    const parts = now - date.getTime() < RECENT_DAYS * DAY_MS
        ? { day: 'numeric', month: 'short' }
        : { month: 'short', year: 'numeric' }
    let format
    try {
        format = new Intl.DateTimeFormat('es-ES', { ...parts, timeZone })
    } catch {
        format = new Intl.DateTimeFormat('es-ES', { ...parts, timeZone: 'Europe/Madrid' })
    }
    // «sept.» o «nov.» según el navegador: sin el punto queda igual en todos
    return format.format(date).replace(/\./g, '')
}

/**
 * Textos de la línea «Última vez» de un ejercicio, o null si no hay nada que enseñar.
 * @param {ExerciseReference | null | undefined} reference
 * @param {{ timeZone?: string, now?: number }} [options]
 * @returns {ExerciseReferenceView | null}
 */
export function describeExerciseReference(reference, options = {}) {
    if (!reference) return null
    return {
        last: formatReferenceMark(reference.last),
        lastDay: formatReferenceDay(reference.last.date, options),
        record: reference.record ? formatReferenceMark(reference.record) : null,
    }
}
