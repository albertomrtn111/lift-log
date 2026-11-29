'use server'

import { z } from 'zod'
import { requireActiveCoachId } from '@/lib/auth/require-coach'
import { sendPlanUpdatedNotification } from '@/lib/notifications/client'
import { programWeekRange } from '@/lib/training/strength-week-skips'
import { SEASON_STRENGTH_ENABLED } from '@/lib/season/strength-flag'
import { addDays, mondayOf, strengthTarget } from '@/lib/season/volume'
import { adjustmentError, adjustmentFromRow, adjustmentToRow, shouldNotifyAdjustment, type WeekAdjustment } from '@/lib/training/week-adjustments'
import { getWeeklySchedule } from './planning-actions'

/**
 * Ajuste de una semana del programa de fuerza (NXT-192, fase 3): series al X %
 * o ±N por ejercicio y RIR +N, con una nota. Lo hace siempre el entrenador; la
 * app nunca lo aplica sola. Se guarda en strength_week_adjustments: el programa,
 * las demás semanas y lo ya registrado por el atleta no cambian.
 */

type Result<T> = { success: true; data: T } | { success: false; error: string }

export interface AdjustableProgramWeek {
    programId: string
    programName: string
    weekIndex: number
    totalWeeks: number
    /** Ejercicios de los días de esta semana (sin los quitados), lo prescrito sin ajustar */
    exercises: Array<{ id: string; name: string; sets: number | null; rir: number | null; supersetKey: string | null; dayName: string }>
    adjustment: WeekAdjustment | null
}

export interface StrengthWeekAdjustContext {
    weekStart: string
    weekType: string | null
    target: { sessions: number | null; sets: number | null; rir: number | null } | null
    programs: AdjustableProgramWeek[]
}

function failure(error: unknown): { success: false; error: string } {
    if (error instanceof z.ZodError) return { success: false, error: error.issues[0]?.message ?? 'Revisa los datos.' }
    return { success: false, error: error instanceof Error ? error.message : 'No se pudo completar la acción.' }
}

function parseLocalDate(value: string) {
    return new Date(`${value}T12:00:00`)
}

/** Hoy en la zona del espacio (como el resto de la temporada) */
async function coachToday(supabase: Awaited<ReturnType<typeof requireActiveCoachId>>['supabase'], coachId: string) {
    const { data } = await supabase.from('coaches').select('timezone').eq('id', coachId).maybeSingle()
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: data?.timezone || 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    } catch {
        return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    }
}

/**
 * Avisa al atleta como al quitar un día (como mucho uno cada 12 h), pero solo si
 * el ajuste es de la semana en curso o de una futura (decisión de Alberto, 2026-11-29).
 */
async function notifyAthlete(
    supabase: Awaited<ReturnType<typeof requireActiveCoachId>>['supabase'],
    coachId: string,
    clientId: string,
    effectiveFrom: string | null,
    weekIndex: number,
) {
    if (!effectiveFrom) return
    const { end } = programWeekRange(effectiveFrom, weekIndex)
    if (!shouldNotifyAdjustment(end, await coachToday(supabase, coachId))) return
    void sendPlanUpdatedNotification(clientId, 'training').catch((error) => {
        console.warn('[strength-adjustments] Aviso al atleta no enviado:', error)
    })
}

function numberOrNull(value: unknown) {
    const number = Number(value)
    return value === null || value === undefined || value === '' || !Number.isFinite(number) ? null : number
}

/** Programas de fuerza de una semana del calendario, con su semana de programa, lo prescrito y el ajuste. */
export async function getStrengthWeekAdjustContext(
    clientId: string,
    coachIdFromClient: string,
    weekStartInput: string,
): Promise<Result<StrengthWeekAdjustContext>> {
    try {
        if (!SEASON_STRENGTH_ENABLED) throw new Error('El ajuste de semana aún no está disponible.')
        const weekStart = mondayOf(z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(weekStartInput))
        const { supabase, coachId } = await requireActiveCoachId(coachIdFromClient)

        const [schedule, seasonResult] = await Promise.all([
            getWeeklySchedule(clientId, parseLocalDate(weekStart), parseLocalDate(addDays(weekStart, 6))),
            supabase
                .from('season_plans')
                .select('id, season_weeks ( week_start, week_type, season_week_targets ( discipline, target_sessions, target_sets, target_rir ) )')
                .eq('coach_id', coachId)
                .eq('client_id', clientId)
                .eq('status', 'active')
                .maybeSingle(),
        ])
        if (!schedule.success) throw new Error(schedule.error || 'No se pudo leer la planificación.')
        if (seasonResult.error) throw new Error(seasonResult.error.message)

        // Una entrada por programa y semana de programa, con los días que tocan esta semana
        const items = (schedule.data?.items || []).filter((item) => item.type === 'strength' && item.week_index)
        const byProgram = new Map<string, { programId: string; programName: string; weekIndex: number; dayIds: Set<string> }>()
        for (const item of items as any[]) {
            const key = `${item.training_program_id}:${item.week_index}`
            const entry = byProgram.get(key) ?? { programId: item.training_program_id, programName: item.training_programs?.name ?? 'Programa', weekIndex: item.week_index, dayIds: new Set<string>() }
            entry.dayIds.add(item.training_day_id)
            byProgram.set(key, entry)
        }
        const programIds = [...new Set([...byProgram.values()].map((entry) => entry.programId))]
        const dayIds = [...new Set([...byProgram.values()].flatMap((entry) => [...entry.dayIds]))]

        const [programsResult, exercisesResult, adjustmentsResult] = await Promise.all([
            programIds.length ? supabase.from('training_programs').select('id, weeks').in('id', programIds) : Promise.resolve({ data: [] as any[], error: null }),
            dayIds.length
                ? supabase.from('training_exercises').select('id, day_id, exercise_name, sets, rir, superset_key, order_index, training_days ( name, order_index )').in('day_id', dayIds)
                : Promise.resolve({ data: [] as any[], error: null }),
            programIds.length
                ? supabase.from('strength_week_adjustments').select('program_id, week_index, sets_mode, sets_value, rir_delta, note').eq('client_id', clientId).in('program_id', programIds)
                : Promise.resolve({ data: [] as any[], error: null }),
        ])
        for (const result of [programsResult, exercisesResult, adjustmentsResult]) if (result.error) throw new Error(result.error.message)
        const weeksByProgram = new Map(((programsResult.data || []) as any[]).map((program) => [program.id, Number(program.weeks) || 4]))

        const programs: AdjustableProgramWeek[] = [...byProgram.values()].map((entry) => ({
            programId: entry.programId,
            programName: entry.programName,
            weekIndex: entry.weekIndex,
            totalWeeks: weeksByProgram.get(entry.programId) ?? 4,
            exercises: ((exercisesResult.data || []) as any[])
                .filter((exercise) => entry.dayIds.has(exercise.day_id))
                .sort((a, b) => (a.training_days?.order_index ?? 0) - (b.training_days?.order_index ?? 0) || (a.order_index ?? 0) - (b.order_index ?? 0))
                .map((exercise) => ({
                    id: exercise.id,
                    name: exercise.exercise_name,
                    sets: numberOrNull(exercise.sets),
                    rir: numberOrNull(exercise.rir),
                    supersetKey: exercise.superset_key ?? null,
                    dayName: exercise.training_days?.name ?? 'Día',
                })),
            adjustment: adjustmentFromRow(((adjustmentsResult.data || []) as any[])
                .find((row) => row.program_id === entry.programId && row.week_index === entry.weekIndex)),
        }))

        const seasonWeek = ((seasonResult.data as any)?.season_weeks || []).find((week: any) => week.week_start === weekStart)
        const strengthRow = (seasonWeek?.season_week_targets || []).find((target: any) => target.discipline === 'strength')
        return {
            success: true,
            data: {
                weekStart,
                weekType: seasonWeek?.week_type ?? null,
                target: strengthRow ? strengthTarget(strengthRow) : null,
                programs,
            },
        }
    } catch (error) {
        console.error('[getStrengthWeekAdjustContext] Error:', error)
        return failure(error)
    }
}

const adjustmentSchema = z.object({
    coachId: z.string().uuid(),
    clientId: z.string().uuid(),
    programId: z.string().uuid(),
    weekIndex: z.number().int().min(1).max(52),
    setsMode: z.enum(['same', 'percent', 'delta']),
    setsValue: z.number().nullable(),
    rirDelta: z.number(),
    note: z.string().max(300).nullable().optional(),
})

/** Guarda (o cambia) el ajuste de una semana del programa. */
export async function saveStrengthWeekAdjustment(input: z.infer<typeof adjustmentSchema>): Promise<Result<null>> {
    try {
        if (!SEASON_STRENGTH_ENABLED) throw new Error('El ajuste de semana aún no está disponible.')
        const data = adjustmentSchema.parse(input)
        const adjustment: WeekAdjustment = { setsMode: data.setsMode, setsValue: data.setsValue, rirDelta: data.rirDelta, note: data.note ?? null }
        const problem = adjustmentError(adjustment)
        if (problem) throw new Error(problem)
        const { supabase, coachId } = await requireActiveCoachId(data.coachId)

        const { data: program, error: programError } = await supabase
            .from('training_programs')
            .select('id, weeks, effective_from')
            .eq('id', data.programId)
            .eq('client_id', data.clientId)
            .eq('coach_id', coachId)
            .maybeSingle()
        if (programError) throw new Error(programError.message)
        if (!program) throw new Error('No se ha encontrado el programa de este atleta.')
        if (data.weekIndex > (Number(program.weeks) || 4)) throw new Error(`El programa solo tiene ${Number(program.weeks) || 4} semanas.`)

        const { data: { user } } = await supabase.auth.getUser()
        const { error } = await supabase
            .from('strength_week_adjustments')
            .upsert({
                coach_id: coachId,
                client_id: data.clientId,
                program_id: data.programId,
                week_index: data.weekIndex,
                ...adjustmentToRow(adjustment),
                created_by: user?.id ?? null,
            }, { onConflict: 'program_id,week_index' })
        if (error) throw new Error(error.message)
        await notifyAthlete(supabase, coachId, data.clientId, program.effective_from, data.weekIndex)
        return { success: true, data: null }
    } catch (error) {
        console.error('[saveStrengthWeekAdjustment] Error:', error)
        return failure(error)
    }
}

const removeSchema = z.object({
    coachId: z.string().uuid(),
    clientId: z.string().uuid(),
    programId: z.string().uuid(),
    weekIndex: z.number().int().min(1).max(52),
})

/** Quita el ajuste: la semana vuelve a lo que prescribe el programa. */
export async function removeStrengthWeekAdjustment(input: z.infer<typeof removeSchema>): Promise<Result<null>> {
    try {
        if (!SEASON_STRENGTH_ENABLED) throw new Error('El ajuste de semana aún no está disponible.')
        const data = removeSchema.parse(input)
        const { supabase, coachId } = await requireActiveCoachId(data.coachId)
        const { data: removed, error } = await supabase
            .from('strength_week_adjustments')
            .delete()
            .eq('client_id', data.clientId)
            .eq('program_id', data.programId)
            .eq('week_index', data.weekIndex)
            .select('id')
        if (error) throw new Error(error.message)
        // Como al restaurar un día: si la semana vuelve a lo del programa, el atleta lo sabe
        if ((removed ?? []).length > 0) {
            const { data: program } = await supabase.from('training_programs').select('effective_from').eq('id', data.programId).maybeSingle()
            await notifyAthlete(supabase, coachId, data.clientId, program?.effective_from ?? null, data.weekIndex)
        }
        return { success: true, data: null }
    } catch (error) {
        console.error('[removeStrengthWeekAdjustment] Error:', error)
        return failure(error)
    }
}
