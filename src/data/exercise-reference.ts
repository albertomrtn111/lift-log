'use server'

import { createClient } from '@/lib/supabase/server'
import { fetchAllPagesIn } from '@/lib/supabase/fetch-all-pages'
import { buildExerciseHistory, type ReferenceSession } from '@/lib/training/exercise-reference'

export type ExerciseHistory = Record<string, ReferenceSession[]>

/**
 * Sesiones anteriores de los ejercicios del catálogo que tiene hoy el atleta, de todos
 * sus programas y de sala, para la línea «Última vez» de la pantalla Fuerza.
 * La RLS solo deja leer lo del propio atleta (o lo del equipo del coach).
 * Si algo falla devuelve vacío: es una ayuda y no debe romper la rutina.
 */
export async function getExerciseHistory(clientId: string, catalogIds: string[]): Promise<ExerciseHistory> {
    const ids = [...new Set(catalogIds.filter(Boolean))]
    if (!clientId || ids.length === 0) return {}

    try {
        const supabase = await createClient()

        const [programs, studio] = await Promise.all([
            supabase.from('training_programs').select('id').eq('client_id', clientId),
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
        if (programs.error) throw programs.error
        if (studio.error) console.error('[getExerciseHistory] sala:', studio.error.message)

        const programIds = (programs.data ?? []).map(program => program.id as string)
        let exercises: any[] = []
        if (programIds.length > 0) {
            const result = await fetchAllPagesIn(programIds, (chunk, from, to) =>
                supabase
                    .from('training_exercises')
                    .select('id, program_id, catalog_exercise_id')
                    .in('program_id', chunk)
                    .in('catalog_exercise_id', ids)
                    .order('id', { ascending: true })
                    .range(from, to)
            )
            if (result.error) throw result.error
            exercises = result.data ?? []
        }

        let sets: any[] = []
        if (exercises.length > 0) {
            const result = await fetchAllPagesIn(exercises.map(exercise => exercise.id as string), (chunk, from, to) =>
                supabase
                    .from('training_exercise_sets')
                    .select('exercise_id, week_index, weight_kg, reps, performed_at')
                    .in('exercise_id', chunk)
                    .not('weight_kg', 'is', null)
                    .not('reps', 'is', null)
                    .order('id', { ascending: true })
                    .range(from, to)
            )
            if (result.error) throw result.error
            sets = result.data ?? []
        }

        return buildExerciseHistory({ exercises, sets, studioSets: studio.data ?? [] })
    } catch (error: any) {
        console.error('[getExerciseHistory]', error?.message ?? error)
        return {}
    }
}
