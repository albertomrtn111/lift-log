import 'server-only'

import { createClient } from '@/lib/supabase/server'
import { fetchAllPagesIn } from '@/lib/supabase/fetch-all-pages'
import { buildExerciseHistory, type ReferenceSession } from '@/lib/training/exercise-reference'

export type ExerciseHistory = Record<string, ReferenceSession[]>

/** Si tarda más, la rutina sale sin la línea «Última vez»: no se hace esperar al atleta. */
const HISTORY_TIMEOUT_MS = 2500

/**
 * Sesiones anteriores de los ejercicios del catálogo que tiene hoy el atleta, de todos
 * sus programas y de sala, para la línea «Última vez» de la pantalla Fuerza.
 * Se lee en el servidor junto con la rutina, así la tarjeta no crece después de pintarse.
 * La RLS solo deja leer lo del propio atleta. Si algo falla o tarda, devuelve vacío:
 * es una ayuda y no debe romper ni retrasar la rutina.
 */
export async function getExerciseHistory(clientId: string, catalogIds: string[]): Promise<ExerciseHistory> {
    const ids = [...new Set(catalogIds.filter(Boolean))]
    if (!clientId || ids.length === 0) return {}

    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<ExerciseHistory>(resolve => {
        timer = setTimeout(() => {
            console.warn('[getExerciseHistory] Tarda demasiado: la rutina sale sin «Última vez»')
            resolve({})
        }, HISTORY_TIMEOUT_MS)
    })
    try {
        return await Promise.race([loadExerciseHistory(clientId, ids), timeout])
    } catch (error: any) {
        console.error('[getExerciseHistory]', error?.message ?? error)
        return {}
    } finally {
        clearTimeout(timer)
    }
}

async function loadExerciseHistory(clientId: string, ids: string[]): Promise<ExerciseHistory> {
    const supabase = await createClient()

    // Series con kg y reps de esos ejercicios en cualquier programa del atleta, en una
    // sola consulta (con su programa y su ejercicio del catálogo), y lo hecho en sala.
    const [online, studio] = await Promise.all([
        fetchAllPagesIn(ids, (chunk, from, to) =>
            supabase
                .from('training_exercise_sets')
                .select('exercise_id, week_index, weight_kg, reps, performed_at, training_exercises!inner(program_id, catalog_exercise_id, training_programs!inner(client_id))')
                .eq('training_exercises.training_programs.client_id', clientId)
                .in('training_exercises.catalog_exercise_id', chunk)
                .not('weight_kg', 'is', null)
                .not('reps', 'is', null)
                .order('id', { ascending: true })
                .range(from, to)
        ),
        fetchAllPagesIn(ids, (chunk, from, to) =>
            supabase
                .from('v_strength_set_facts')
                .select('catalog_exercise_id, performed_at, load_kg, reps')
                .eq('source', 'studio')
                .eq('client_id', clientId)
                .in('catalog_exercise_id', chunk)
                .order('set_id', { ascending: true })
                .range(from, to)
        ),
    ])
    if (online.error) throw new Error(online.error.message)
    if (studio.error) console.error('[getExerciseHistory] sala:', studio.error.message)

    const exercises = new Map<string, { id: string; program_id: string; catalog_exercise_id: string | null }>()
    const sets = (online.data ?? []).map((row: any) => {
        const exercise = row.training_exercises
        if (exercise && !exercises.has(row.exercise_id)) {
            exercises.set(row.exercise_id, {
                id: row.exercise_id,
                program_id: exercise.program_id,
                catalog_exercise_id: exercise.catalog_exercise_id,
            })
        }
        return row
    })

    return buildExerciseHistory({ exercises: [...exercises.values()], sets, studioSets: studio.data ?? [] })
}
