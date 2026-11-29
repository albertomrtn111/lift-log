import type { SupabaseClient } from '@supabase/supabase-js'

export type ProgramWeekPlanData = {
    adjustments: any[]
    notes: any[]
    overrides: any[]
}

/**
 * Planificación por semanas de unos programas, para el equipo del entrenador
 * (NXT-196): ajuste de la semana (descarga), notas y cambios por ejercicio. Si
 * falla la lectura, devuelve listas vacías y se usa la plantilla, como siempre.
 */
export async function loadProgramWeekPlans(supabase: SupabaseClient, programIds: string[]): Promise<Map<string, ProgramWeekPlanData>> {
    const plans = new Map<string, ProgramWeekPlanData>()
    const ids = [...new Set(programIds.filter(Boolean))]
    for (const id of ids) plans.set(id, { adjustments: [], notes: [], overrides: [] })
    if (ids.length === 0) return plans

    const [adjustments, notes, overrides] = await Promise.all([
        supabase.from('strength_week_adjustments').select('program_id, week_index, sets_mode, sets_value, rir_delta, is_deload').in('program_id', ids),
        supabase.from('strength_week_notes').select('program_id, week_index, day_id, note').in('program_id', ids),
        supabase.from('strength_exercise_week_overrides').select('program_id, exercise_id, week_index, sets, reps, rir, note').in('program_id', ids),
    ])
    const lists = [['adjustments', adjustments], ['notes', notes], ['overrides', overrides]] as const
    for (const [key, result] of lists) {
        if (result.error) {
            if (result.error.code !== '42P01') console.warn(`[week-planning] No se pudo leer ${key}:`, result.error.message)
            continue
        }
        for (const row of (result.data ?? []) as any[]) plans.get(row.program_id)?.[key].push(row)
    }
    return plans
}
