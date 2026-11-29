'use server'

import { z } from 'zod'
import { requireActiveCoachId } from '@/lib/auth/require-coach'
import { adjustmentError, adjustmentToRow, type WeekAdjustment } from '@/lib/training/week-adjustments'
import { isEmptyOverride, MAX_WEEK_NOTE, parseOverrideInput } from '@/lib/training/week-planning'

/**
 * Planificar el programa de fuerza por semanas (NXT-196), desde el editor del
 * programa: la descarga de la semana (strength_week_adjustments, NXT-192), las
 * notas de la semana o de un día (strength_week_notes) y las series, reps, RIR
 * y nota de un ejercicio solo esa semana (strength_exercise_week_overrides).
 * La plantilla, las demás semanas y lo ya registrado por el atleta no cambian.
 */

type Result<T> = { success: true; data: T } | { success: false; error: string }

export interface ProgramWeekPlanRows {
    adjustments: Array<{ week_index: number; sets_mode: string; sets_value: number | null; rir_delta: number; is_deload: boolean; note: string | null }>
    notes: Array<{ week_index: number; day_id: string | null; note: string }>
    overrides: Array<{ exercise_id: string; week_index: number; sets: number | null; reps: string | null; rir: number | null; note: string | null }>
}

function failure(error: unknown): { success: false; error: string } {
    if (error instanceof z.ZodError) return { success: false, error: error.issues[0]?.message ?? 'Revisa los datos.' }
    return { success: false, error: error instanceof Error ? error.message : 'No se pudo completar la acción.' }
}

const uuid = z.string().uuid()
const week = z.number().int().min(1).max(52)

/** Programa del equipo del entrenador conectado, con su semana comprobada. */
async function loadProgram(programId: string, weekIndex?: number) {
    const { supabase } = await requireActiveCoachId()
    const { data: program, error } = await supabase
        .from('training_programs')
        .select('id, coach_id, client_id, weeks')
        .eq('id', uuid.parse(programId))
        .maybeSingle()
    if (error) throw new Error(error.message)
    if (!program) throw new Error('No se ha encontrado el programa.')
    // Comprueba que el usuario es del espacio de ese programa
    const auth = await requireActiveCoachId(program.coach_id)
    const totalWeeks = Number(program.weeks) || 4
    if (weekIndex !== undefined && weekIndex > totalWeeks) throw new Error(`El programa solo tiene ${totalWeeks} semanas.`)
    const { data: { user } } = await auth.supabase.auth.getUser()
    return { supabase: auth.supabase, program, totalWeeks, userId: user?.id ?? null }
}

/** Todo lo de las semanas de un programa, para el editor y el resumen. */
export async function getProgramWeekPlan(programId: string): Promise<Result<ProgramWeekPlanRows>> {
    try {
        const { supabase, program } = await loadProgram(programId)
        const [adjustments, notes, overrides] = await Promise.all([
            supabase.from('strength_week_adjustments').select('week_index, sets_mode, sets_value, rir_delta, is_deload, note').eq('program_id', program.id),
            supabase.from('strength_week_notes').select('week_index, day_id, note').eq('program_id', program.id),
            supabase.from('strength_exercise_week_overrides').select('exercise_id, week_index, sets, reps, rir, note').eq('program_id', program.id),
        ])
        for (const result of [adjustments, notes, overrides]) if (result.error) throw new Error(result.error.message)
        return {
            success: true,
            data: {
                adjustments: (adjustments.data || []) as ProgramWeekPlanRows['adjustments'],
                notes: (notes.data || []) as ProgramWeekPlanRows['notes'],
                overrides: (overrides.data || []) as ProgramWeekPlanRows['overrides'],
            },
        }
    } catch (error) {
        console.error('[getProgramWeekPlan] Error:', error)
        return failure(error)
    }
}

const noteSchema = z.object({
    programId: uuid,
    weekIndex: week,
    dayId: uuid.nullable(),
    note: z.string().max(MAX_WEEK_NOTE, `La nota tiene como mucho ${MAX_WEEK_NOTE} caracteres.`).nullable(),
})

/** Nota para el atleta de la semana (sin día) o de un día de esa semana. Vacía = se quita. */
export async function saveStrengthWeekNote(input: z.infer<typeof noteSchema>): Promise<Result<null>> {
    try {
        const data = noteSchema.parse(input)
        const { supabase, program, userId } = await loadProgram(data.programId, data.weekIndex)
        const note = data.note?.trim() || null

        if (data.dayId) {
            const { data: day } = await supabase.from('training_days').select('id').eq('id', data.dayId).eq('program_id', program.id).maybeSingle()
            if (!day) throw new Error('Ese día no pertenece a este programa.')
        }

        let remove = supabase.from('strength_week_notes').delete().eq('program_id', program.id).eq('week_index', data.weekIndex)
        remove = data.dayId ? remove.eq('day_id', data.dayId) : remove.is('day_id', null)
        if (!note) {
            const { error } = await remove
            if (error) throw new Error(error.message)
            return { success: true, data: null }
        }

        // El índice único lleva day_id vacío como un valor más (nulls not distinct):
        // se cambia la fila si ya existe y si no se crea.
        let existing = supabase.from('strength_week_notes').select('id').eq('program_id', program.id).eq('week_index', data.weekIndex)
        existing = data.dayId ? existing.eq('day_id', data.dayId) : existing.is('day_id', null)
        const { data: current, error: currentError } = await existing.maybeSingle()
        if (currentError) throw new Error(currentError.message)
        const { error } = current
            ? await supabase.from('strength_week_notes').update({ note }).eq('id', current.id)
            : await supabase.from('strength_week_notes').insert({
                coach_id: program.coach_id,
                client_id: program.client_id,
                program_id: program.id,
                day_id: data.dayId,
                week_index: data.weekIndex,
                note,
                created_by: userId,
            })
        if (error) throw new Error(error.message)
        return { success: true, data: null }
    } catch (error) {
        console.error('[saveStrengthWeekNote] Error:', error)
        return failure(error)
    }
}

const overrideSchema = z.object({
    programId: uuid,
    exerciseId: uuid,
    weekIndex: week,
    sets: z.union([z.number(), z.string()]).nullable(),
    reps: z.string().nullable(),
    rir: z.union([z.number(), z.string()]).nullable(),
    note: z.string().nullable(),
})

/**
 * Series, reps, RIR y nota de un ejercicio solo en una semana. Lo vacío sale de
 * la plantilla; si todo queda vacío, el ejercicio vuelve a la plantilla.
 */
export async function saveExerciseWeekOverride(input: z.infer<typeof overrideSchema>): Promise<Result<null>> {
    try {
        const data = overrideSchema.parse(input)
        const parsed = parseOverrideInput(data)
        if (parsed.error) throw new Error(parsed.error)
        const { supabase, program, userId } = await loadProgram(data.programId, data.weekIndex)

        const { data: exercise } = await supabase.from('training_exercises').select('id').eq('id', data.exerciseId).eq('program_id', program.id).maybeSingle()
        if (!exercise) throw new Error('Ese ejercicio no pertenece a este programa.')

        if (isEmptyOverride(parsed.value)) {
            const { error } = await supabase.from('strength_exercise_week_overrides').delete().eq('exercise_id', data.exerciseId).eq('week_index', data.weekIndex)
            if (error) throw new Error(error.message)
            return { success: true, data: null }
        }

        const { error } = await supabase
            .from('strength_exercise_week_overrides')
            .upsert({
                coach_id: program.coach_id,
                client_id: program.client_id,
                program_id: program.id,
                exercise_id: data.exerciseId,
                week_index: data.weekIndex,
                ...parsed.value,
                created_by: userId,
            }, { onConflict: 'exercise_id,week_index' })
        if (error) throw new Error(error.message)
        return { success: true, data: null }
    } catch (error) {
        console.error('[saveExerciseWeekOverride] Error:', error)
        return failure(error)
    }
}

const adjustmentSchema = z.object({
    programId: uuid,
    weekIndex: week,
    setsMode: z.enum(['same', 'percent', 'delta']),
    setsValue: z.number().nullable(),
    rirDelta: z.number(),
    isDeload: z.boolean(),
})

/**
 * Descarga (o progresión) de toda la semana: el ajuste de NXT-192 por programa y
 * semana. La nota del ajuste es del entrenador y se conserva si ya había una.
 */
export async function saveProgramWeekAdjustment(input: z.infer<typeof adjustmentSchema>): Promise<Result<null>> {
    try {
        const data = adjustmentSchema.parse(input)
        const adjustment: WeekAdjustment = { setsMode: data.setsMode, setsValue: data.setsValue, rirDelta: data.rirDelta, isDeload: data.isDeload }
        const problem = adjustmentError(adjustment)
        if (problem) throw new Error(problem)
        const { supabase, program, userId } = await loadProgram(data.programId, data.weekIndex)
        const { note: _note, ...row } = adjustmentToRow(adjustment)
        const { error } = await supabase
            .from('strength_week_adjustments')
            .upsert({
                coach_id: program.coach_id,
                client_id: program.client_id,
                program_id: program.id,
                week_index: data.weekIndex,
                ...row,
                created_by: userId,
            }, { onConflict: 'program_id,week_index' })
        if (error) throw new Error(error.message)
        return { success: true, data: null }
    } catch (error) {
        console.error('[saveProgramWeekAdjustment] Error:', error)
        return failure(error)
    }
}

/** Quita la descarga de la semana: vuelve a lo de la plantilla (lo concreto de cada ejercicio sigue). */
export async function removeProgramWeekAdjustment(input: { programId: string; weekIndex: number }): Promise<Result<null>> {
    try {
        const data = z.object({ programId: uuid, weekIndex: week }).parse(input)
        const { supabase, program } = await loadProgram(data.programId)
        const { error } = await supabase.from('strength_week_adjustments').delete().eq('program_id', program.id).eq('week_index', data.weekIndex)
        if (error) throw new Error(error.message)
        return { success: true, data: null }
    } catch (error) {
        console.error('[removeProgramWeekAdjustment] Error:', error)
        return failure(error)
    }
}

/** Devuelve la semana entera a la plantilla: descarga, notas y cambios por ejercicio. */
export async function resetProgramWeek(input: { programId: string; weekIndex: number }): Promise<Result<null>> {
    try {
        const data = z.object({ programId: uuid, weekIndex: week }).parse(input)
        const { supabase, program } = await loadProgram(data.programId)
        const results = await Promise.all([
            supabase.from('strength_week_adjustments').delete().eq('program_id', program.id).eq('week_index', data.weekIndex),
            supabase.from('strength_week_notes').delete().eq('program_id', program.id).eq('week_index', data.weekIndex),
            supabase.from('strength_exercise_week_overrides').delete().eq('program_id', program.id).eq('week_index', data.weekIndex),
        ])
        for (const result of results) if (result.error) throw new Error(result.error.message)
        return { success: true, data: null }
    } catch (error) {
        console.error('[resetProgramWeek] Error:', error)
        return failure(error)
    }
}
