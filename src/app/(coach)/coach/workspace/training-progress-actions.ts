'use server'

import { createClient } from '@/lib/supabase/server'
import { requireActiveCoachId } from '@/lib/auth/require-coach'
import { assertCoachHasAI } from '@/lib/ai/access'
import { loadStrengthSkips } from '@/lib/training/strength-week-skips-data'
import { loadProgramWeekPlans } from '@/lib/training/week-planning-data'
import { buildWeekPlan, exerciseForWeek } from '@/lib/training/week-planning'
import {
    analyzeTrainingProgress,
    type TrainingProgressAIAnalysis,
} from '@/lib/ai/analyze-training-progress'
import { supersetInfoById } from '@/lib/training/supersets'

// ============================================================================
// Types
// ============================================================================

export interface ProgramSummary {
    id: string
    name: string
    status: string
    totalWeeks: number
    effectiveFrom: string
    effectiveTo: string | null
    /** Series registradas por el atleta en el programa (null si no se pudieron contar). */
    loggedSets?: number | null
}

export interface ProgressExerciseSet {
    weekIndex: number
    setIndex: number
    weightKg: number | null
    reps: number | null
    rir: number | null
    completed: boolean
    notes: string | null
}

export interface ProgressExercise {
    id: string
    name: string
    order: number
    prescribedSets: number | null
    prescribedReps: string | null
    prescribedRir: number | null
    /** Semanas en que el coach cambió lo prescrito (descarga o cambio del ejercicio, NXT-196) */
    prescribedByWeek?: Record<number, { sets: number | null; reps: string | null; rir: number | null }>
    /** Letra en el día: A, B, C1, C2… */
    blockLabel?: string
    /** Nombres de los otros ejercicios de su superserie (vacío si va suelto) */
    supersetWith?: string[]
    /** Sets grouped by week_index */
    setsByWeek: Record<number, ProgressExerciseSet[]>
}

export interface ProgressDay {
    id: string
    name: string
    order: number
    defaultWeekday: number | null
    /** Semanas del programa en las que el coach quitó este día (strength_day_week_skips) */
    skippedWeeks: number[]
    exercises: ProgressExercise[]
}

export interface TrainingProgressData {
    program: ProgramSummary
    days: ProgressDay[]
    maxWeek: number
}

export interface AnalyzeTrainingProgressInput {
    coachId: string
    clientId: string
    programId: string
    coachInstruction?: string
}

export interface AnalyzeTrainingProgressResponse {
    success: boolean
    analysis?: TrainingProgressAIAnalysis
    error?: string
}

// ============================================================================
// Helpers
// ============================================================================

// PostgREST corta cada respuesta en 1000 filas: se pide por páginas para no
// perder semanas en programas largos.
const PAGE_SIZE = 1000

async function fetchAllPages<T>(
    fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
    const rows: T[] = []
    for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await fetchPage(from, from + PAGE_SIZE - 1)
        if (error) throw new Error(error.message)
        const page = data || []
        rows.push(...page)
        if (page.length < PAGE_SIZE) return rows
    }
}

/** Cuenta las series registradas de cada programa (para el selector). */
async function countLoggedSetsByProgram(
    supabase: Awaited<ReturnType<typeof createClient>>,
    programIds: string[]
): Promise<Map<string, number>> {
    const counts = new Map<string, number>()
    if (programIds.length === 0) return counts

    const rows = await fetchAllPages<any>((from, to) =>
        supabase
            .from('training_exercises')
            .select('program_id, training_exercise_sets(count)')
            .in('program_id', programIds)
            .order('id', { ascending: true })
            .range(from, to)
    )

    for (const row of rows) {
        const n = Number(row.training_exercise_sets?.[0]?.count ?? 0)
        counts.set(row.program_id, (counts.get(row.program_id) || 0) + n)
    }
    return counts
}

// ============================================================================
// Get programs for selector
// ============================================================================

export async function getClientProgramsForSelector(
    clientId: string
): Promise<{ success: boolean; programs?: ProgramSummary[]; error?: string }> {
    const supabase = await createClient()

    try {
        const { data, error } = await supabase
            .from('training_programs')
            .select('id, name, status, total_weeks, effective_from, effective_to')
            .eq('client_id', clientId)
            .order('effective_from', { ascending: false })
            .order('created_at', { ascending: false })

        if (error) throw new Error(error.message)

        // Si el recuento falla, el selector sigue funcionando sin él.
        let loggedSets: Map<string, number> | null = null
        try {
            loggedSets = await countLoggedSetsByProgram(supabase, (data || []).map((p: any) => p.id))
        } catch (countError: any) {
            console.error('[getClientProgramsForSelector] Recuento de series:', countError?.message)
        }

        const programs: ProgramSummary[] = (data || []).map((p: any) => ({
            id: p.id,
            name: p.name,
            status: p.status,
            totalWeeks: p.total_weeks,
            effectiveFrom: p.effective_from,
            effectiveTo: p.effective_to,
            loggedSets: loggedSets ? loggedSets.get(p.id) ?? 0 : null,
        }))

        return { success: true, programs }
    } catch (error: any) {
        console.error('[getClientProgramsForSelector] Error:', error.message)
        return { success: false, error: error.message }
    }
}

// ============================================================================
// Get full progression data for a program
// ============================================================================

export async function getTrainingProgressData(
    programId: string
): Promise<{ success: boolean; data?: TrainingProgressData; error?: string }> {
    const supabase = await createClient()

    try {
        // 1. Get program info
        const { data: programRow, error: progErr } = await supabase
            .from('training_programs')
            .select('id, client_id, name, status, total_weeks, effective_from, effective_to')
            .eq('id', programId)
            .single()

        if (progErr || !programRow) throw new Error(progErr?.message || 'Programa no encontrado')

        const program: ProgramSummary = {
            id: programRow.id,
            name: programRow.name,
            status: programRow.status,
            totalWeeks: programRow.total_weeks,
            effectiveFrom: programRow.effective_from,
            effectiveTo: programRow.effective_to,
        }

        // 2. Get days
        const { data: daysRaw, error: daysErr } = await supabase
            .from('training_days')
            .select('id, name, order_index, default_weekday')
            .eq('program_id', programId)
            .order('order_index', { ascending: true })

        if (daysErr) throw new Error(daysErr.message)

        // Días quitados por el coach en una semana: se marcan en el cuadrante y no cuentan como fallo.
        const skipRows = await loadStrengthSkips(supabase, programRow.client_id, [programId])
        const skippedWeeksByDay = new Map<string, number[]>()
        for (const row of skipRows) {
            const list = skippedWeeksByDay.get(row.day_id) || []
            list.push(row.week_index)
            skippedWeeksByDay.set(row.day_id, list)
        }

        // 3. Get exercises for all days
        const dayIds = (daysRaw || []).map((d: any) => d.id)
        const { data: exercisesRaw, error: exErr } = await supabase
            .from('training_exercises')
            .select('id, day_id, exercise_name, order_index, sets, reps, rir, superset_key')
            .in('day_id', dayIds.length > 0 ? dayIds : ['__none__'])
            .order('order_index', { ascending: true })

        if (exErr) throw new Error(exErr.message)

        // 4. Get all sets for all exercises
        const exerciseIds = (exercisesRaw || []).map((e: any) => e.id)
        let setsRaw: any[] = []
        if (exerciseIds.length > 0) {
            setsRaw = await fetchAllPages<any>((from, to) =>
                supabase
                    .from('training_exercise_sets')
                    .select('exercise_id, week_index, set_index, weight_kg, reps, rir, completed, notes')
                    .in('exercise_id', exerciseIds)
                    .order('exercise_id', { ascending: true })
                    .order('week_index', { ascending: true })
                    .order('set_index', { ascending: true })
                    .order('id', { ascending: true })
                    .range(from, to)
            )
        }

        // 5. Group sets by exercise_id → week_index
        const setsMap = new Map<string, Record<number, ProgressExerciseSet[]>>()
        let maxWeek = 0

        for (const s of setsRaw) {
            const exId = s.exercise_id as string
            const week = s.week_index as number

            if (week > maxWeek) maxWeek = week

            if (!setsMap.has(exId)) setsMap.set(exId, {})
            const byWeek = setsMap.get(exId)!
            if (!byWeek[week]) byWeek[week] = []

            byWeek[week].push({
                weekIndex: week,
                setIndex: s.set_index,
                weightKg: s.weight_kg != null ? Number(s.weight_kg) : null,
                reps: s.reps != null ? Number(s.reps) : null,
                rir: s.rir != null ? Number(s.rir) : null,
                completed: s.completed ?? false,
                notes: s.notes,
            })
        }

        // Use program totalWeeks if no sets exist
        if (maxWeek === 0) maxWeek = program.totalWeeks || 1

        // Lo prescrito de cada semana con la planificación por semanas del coach (NXT-196)
        const weekPlan = buildWeekPlan((await loadProgramWeekPlans(supabase, [programId])).get(programId))
        const prescribedByWeekOf = (exercise: any) => {
            const byWeek: NonNullable<ProgressExercise['prescribedByWeek']> = {}
            for (let week = 1; week <= Math.max(program.totalWeeks || 1, maxWeek); week++) {
                const values = exerciseForWeek(exercise, week, weekPlan)
                if (values.changed.sets || values.changed.reps || values.changed.rir) {
                    byWeek[week] = { sets: values.sets, reps: values.reps, rir: values.rir }
                }
            }
            return Object.keys(byWeek).length > 0 ? byWeek : undefined
        }

        // 6. Build day → exercise tree
        const exercisesByDay = new Map<string, ProgressExercise[]>()
        for (const e of (exercisesRaw || [])) {
            const dayId = e.day_id as string
            if (!exercisesByDay.has(dayId)) exercisesByDay.set(dayId, [])

            exercisesByDay.get(dayId)!.push({
                id: e.id,
                name: e.exercise_name || 'Ejercicio',
                order: e.order_index,
                prescribedSets: e.sets,
                prescribedReps: e.reps,
                prescribedRir: e.rir != null ? Number(e.rir) : null,
                prescribedByWeek: prescribedByWeekOf(e),
                setsByWeek: setsMap.get(e.id) || {},
            })
        }
        // Superseries: letra y compañeros de bloque (src/lib/training/supersets.js).
        const rawByDay = new Map<string, any[]>()
        for (const e of (exercisesRaw || [])) {
            const list = rawByDay.get(e.day_id) || []
            list.push(e)
            rawByDay.set(e.day_id, list)
        }
        for (const [dayId, list] of rawByDay) {
            const info = supersetInfoById(list)
            for (const exercise of exercisesByDay.get(dayId) || []) {
                const entry = info.get(exercise.id)
                exercise.blockLabel = entry?.label
                exercise.supersetWith = entry?.isSuperset ? entry.with : []
            }
        }

        const days: ProgressDay[] = (daysRaw || []).map((d: any) => ({
            id: d.id,
            name: d.name || 'Día',
            order: d.order_index,
            defaultWeekday: d.default_weekday ?? null,
            skippedWeeks: (skippedWeeksByDay.get(d.id) || []).sort((a, b) => a - b),
            exercises: exercisesByDay.get(d.id) || [],
        }))

        return { success: true, data: { program, days, maxWeek } }
    } catch (error: any) {
        console.error('[getTrainingProgressData] Error:', error.message)
        return { success: false, error: error.message }
    }
}

// ============================================================================
// Analyze progression with AI
// ============================================================================

export async function analyzeTrainingProgressAction(
    input: AnalyzeTrainingProgressInput
): Promise<AnalyzeTrainingProgressResponse> {
    try {
        const { supabase, coachId } = await requireActiveCoachId(input.coachId)
        await assertCoachHasAI(coachId)

        const { data: programRow, error: programError } = await supabase
            .from('training_programs')
            .select('id')
            .eq('id', input.programId)
            .eq('client_id', input.clientId)
            .single()

        if (programError || !programRow) {
            return { success: false, error: 'No se encontró el programa seleccionado.' }
        }

        const progressResult = await getTrainingProgressData(input.programId)
        if (!progressResult.success || !progressResult.data) {
            return { success: false, error: progressResult.error || 'No se pudo cargar el progreso del programa.' }
        }

        const hasTrackedSets = progressResult.data.days.some((day) =>
            day.exercises.some((exercise) =>
                Object.values(exercise.setsByWeek).some((sets) => sets.length > 0)
            )
        )

        if (!hasTrackedSets) {
            return {
                success: false,
                error: 'Aún no hay datos de entrenamiento suficientes para generar un análisis útil.'
            }
        }

        return await analyzeTrainingProgress({
            coachId,
            clientId: input.clientId,
            program: progressResult.data.program,
            days: progressResult.data.days,
            maxWeek: progressResult.data.maxWeek,
            coachInstruction: input.coachInstruction,
        })
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Error desconocido'
        console.error('[analyzeTrainingProgressAction] Error:', message)
        return { success: false, error: message }
    }
}
