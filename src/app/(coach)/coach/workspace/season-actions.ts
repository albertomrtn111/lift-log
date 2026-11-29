'use server'

import { z } from 'zod'
import { requireActiveCoachId } from '@/lib/auth/require-coach'
import { getWeeklySchedule } from './planning-actions'
import { cardioSessionMetrics } from '@/lib/cardio/structure'
import { fetchAllPagesIn } from '@/lib/supabase/fetch-all-pages'
import {
    SEASON_DISCIPLINES, addDays, aggregateSeasonVolume, isMonday, measureFor, mondayOf, normalizeTargetValue,
    seasonDiscipline, seasonSessionDiscipline, seasonWeekStarts, strengthTarget, targetColumn, weekTiming,
} from '@/lib/season/volume'
import { MAX_TARGET_SETS, loggedSetsFromRows, strengthWeekWarnings, validRir } from '@/lib/season/strength'
import { SEASON_STRENGTH_ENABLED } from '@/lib/season/strength-flag'
import type {
    SeasonDiscipline, SeasonEventOption, SeasonMeasure, SeasonOverview, SeasonPlan, SeasonPlanningWeeks, SeasonUnit,
    SeasonWeek, SeasonWeekTarget, SeasonWeekType, StrengthFocus,
} from '@/types/season'

type Result<T> = { success: true; data: T } | { success: false; error: string }

const disciplineSchema = z.enum(['run', 'bike', 'swim', 'strength', 'other'])
const weekTypeSchema = z.enum(['carga', 'descarga', 'test', 'competicion', 'transicion'])
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida')

function failure(error: unknown): { success: false; error: string } {
    if (error instanceof z.ZodError) return { success: false, error: error.issues[0]?.message ?? 'Revisa los datos.' }
    return { success: false, error: error instanceof Error ? error.message : 'No se pudo completar la acción.' }
}

function parseLocalDate(value: string) {
    return new Date(`${value}T12:00:00`)
}

type Supabase = Awaited<ReturnType<typeof requireActiveCoachId>>['supabase']

function dayFormatter(timeZone: string) {
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    } catch {
        return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' })
    }
}

/** Hoy y el día local de una fecha en la zona del espacio (como Analítica) */
async function coachClock(supabase: Supabase, coachId: string) {
    const { data } = await supabase.from('coaches').select('timezone').eq('id', coachId).maybeSingle()
    const formatter = dayFormatter(data?.timezone || 'Europe/Madrid')
    return { today: formatter.format(new Date()), toDay: (date: Date) => formatter.format(date) }
}

type Clock = Awaited<ReturnType<typeof coachClock>>

/** Las series de Modo Sala no cuentan en la temporada (por ahora): solo se avisa si el espacio lo usa. */
async function usesStudio(supabase: Supabase, coachId: string) {
    if (!SEASON_STRENGTH_ENABLED) return false
    const { data } = await supabase.rpc('coach_has_feature', { p_coach_id: coachId, p_feature: 'studio_mode' })
    return data === true
}

function isEmptyStructure(value: unknown) {
    return value == null
        || (Array.isArray(value) && value.length === 0)
        || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length === 0)
}

function numberOrNull(value: unknown) {
    const number = Number(value)
    return value === null || value === undefined || !Number.isFinite(number) ? null : number
}

// Con el interruptor apagado no se leen las columnas de la migración de la fase 1 (puede no estar aplicada).
const TARGET_FIELDS = SEASON_STRENGTH_ENABLED
    ? 'discipline, target_minutes, target_km, target_sessions, target_sets, target_rir'
    : 'discipline, target_minutes, target_km, target_sessions'
const PHASE_FIELDS = SEASON_STRENGTH_ENABLED ? 'name, start_date, end_date, sort_order, strength_focus' : 'name, start_date, end_date, sort_order'

const SEASON_SELECT = `
    id, name, start_date, end_date, primary_unit, disciplines, status, notes,
    target_event:client_events ( id, title, event_date ),
    season_weeks ( id, week_start, week_type, notes, season_week_targets ( ${TARGET_FIELDS} ) ),
    season_phases ( ${PHASE_FIELDS} )
`

function toSeasonPlan(row: any): SeasonPlan {
    return {
        id: row.id,
        name: row.name,
        startDate: row.start_date,
        endDate: row.end_date,
        primaryUnit: row.primary_unit,
        disciplines: SEASON_DISCIPLINES.filter((discipline) => (row.disciplines || []).includes(discipline)) as SeasonDiscipline[],
        status: row.status,
        notes: row.notes,
        targetEvent: row.target_event
            ? { id: row.target_event.id, title: row.target_event.title, eventDate: row.target_event.event_date }
            : null,
    }
}

async function loadActiveSeason(supabase: Supabase, coachId: string, clientId: string) {
    const { data, error } = await supabase
        .from('season_plans')
        .select(SEASON_SELECT)
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .eq('status', 'active')
        .maybeSingle()
    if (error) throw new Error(error.message)
    return data as any
}

/**
 * Programado y realizado del atleta entre dos fechas, agregado por semana y
 * disciplina (ver src/lib/season/volume.js y strength.js para las reglas).
 */
async function loadVolume(supabase: Supabase, clientId: string, weekStarts: string[], clock: Clock) {
    const from = weekStarts[0]
    const to = addDays(weekStarts[weekStarts.length - 1], 6)
    // Lo hecho solo existe hasta hoy: las semanas futuras no leen series.
    const setsTo = clock.today < to ? clock.today : to

    const [cardioResult, stravaResult, strengthDoneResult, programsResult, schedule] = await Promise.all([
        supabase
            .from('cardio_sessions')
            .select('id, scheduled_date, activity_type, training_type, structure, planned_structure, target_distance_km, target_duration_min, is_completed, actual_distance_km, actual_duration_min, source_provider, strava_activity_id')
            .eq('client_id', clientId)
            .gte('scheduled_date', from)
            .lte('scheduled_date', to),
        supabase
            .from('strava_activities')
            .select('id, start_date_local, sport_type, activity_type, distance_meters, moving_time_seconds, cardio_session_id, matched_planned_session_id, is_deleted')
            .eq('client_id', clientId)
            .gte('start_date_local', `${from}T00:00:00`)
            .lte('start_date_local', `${to}T23:59:59`),
        supabase
            .from('scheduled_strength_sessions')
            .select('scheduled_date, day_id')
            .eq('client_id', clientId)
            .eq('is_completed', true)
            .gte('scheduled_date', from)
            .lte('scheduled_date', to),
        SEASON_STRENGTH_ENABLED
            ? supabase.from('training_programs').select('id').eq('client_id', clientId)
            : Promise.resolve({ data: [] as any[], error: null }),
        // Fuerza programada: incluye las sesiones que genera el programa activo, sin los días quitados
        getWeeklySchedule(clientId, parseLocalDate(from), parseLocalDate(to)),
    ])

    if (cardioResult.error) throw new Error(cardioResult.error.message)
    if (stravaResult.error) throw new Error(stravaResult.error.message)
    if (strengthDoneResult.error) throw new Error(strengthDoneResult.error.message)
    if (programsResult.error) throw new Error(programsResult.error.message)
    if (!schedule.success) throw new Error(schedule.error || 'No se pudo leer la planificación.')

    const strengthItems = (schedule.data?.items || []).filter((item) => item.type === 'strength')
    // Con el interruptor apagado, la fuerza se cuenta solo en sesiones, como antes de la fase 1
    const dayIds = SEASON_STRENGTH_ENABLED ? [...new Set(strengthItems.map((item) => item.training_day_id).filter(Boolean))] : []
    const programIds = ((programsResult.data || []) as any[]).map((program) => program.id as string)

    const [exercisesResult, setsResult] = await Promise.all([
        // Series y RIR prescritos de los días programados
        fetchAllPagesIn<any>(dayIds, (ids, rangeFrom, rangeTo) => supabase
            .from('training_exercises')
            .select('id, day_id, sets, rir')
            .in('day_id', ids)
            .order('id')
            .range(rangeFrom, rangeTo)),
        // Series registradas en la app (criterio de Analítica: con fecha real). Sin Modo Sala.
        SEASON_STRENGTH_ENABLED && setsTo >= from
            ? fetchAllPagesIn<any>(programIds, (ids, rangeFrom, rangeTo) => supabase
                .from('training_exercise_sets')
                .select('id, rir, performed_at, performed_at_estimated, training_exercises!inner(day_id, program_id)')
                .in('training_exercises.program_id', ids)
                .gte('performed_at', `${addDays(from, -1)}T00:00:00Z`)
                .lt('performed_at', `${addDays(setsTo, 2)}T00:00:00Z`)
                .order('id')
                .range(rangeFrom, rangeTo))
            : Promise.resolve({ data: [] as any[], error: null }),
    ])
    if (exercisesResult.error) throw new Error(exercisesResult.error.message)
    if (setsResult.error) throw new Error(setsResult.error.message)

    const exercisesByDay = new Map<string, any[]>()
    for (const exercise of exercisesResult.data || []) {
        const list = exercisesByDay.get(exercise.day_id) || []
        list.push(exercise)
        exercisesByDay.set(exercise.day_id, list)
    }

    const cardio = (cardioResult.data || []) as any[]
    const disciplineOf = (session: any) => seasonSessionDiscipline(session)

    // Una importación de Strava sin plan no es algo que el coach programara
    const plannedCardio = cardio
        .filter((session) => session.source_provider !== 'strava' || !isEmptyStructure(session.planned_structure))
        .map((session) => {
            const metrics = cardioSessionMetrics(session)
            return { date: session.scheduled_date, discipline: disciplineOf(session), minutes: metrics.durationMin, km: metrics.distanceKm }
        })

    // Hecha: marcada o con datos reales. Cuenta en su día del calendario.
    const doneCardio = cardio
        .filter((session) => session.is_completed || Number(session.actual_duration_min) > 0 || Number(session.actual_distance_km) > 0)
        .map((session) => ({
            id: session.id,
            date: session.scheduled_date,
            discipline: disciplineOf(session),
            minutes: numberOrNull(session.actual_duration_min),
            km: numberOrNull(session.actual_distance_km),
            stravaActivityId: session.strava_activity_id,
        }))

    const stravaActivities = ((stravaResult.data || []) as any[])
        .filter((activity) => !activity.is_deleted)
        .map((activity) => ({
            id: activity.id,
            date: String(activity.start_date_local).slice(0, 10),
            discipline: seasonDiscipline(activity.sport_type, activity.activity_type),
            minutes: Number(activity.moving_time_seconds) > 0 ? Number(activity.moving_time_seconds) / 60 : null,
            km: Number(activity.distance_meters) > 0 ? Number(activity.distance_meters) / 1000 : null,
            cardioSessionId: activity.cardio_session_id,
            matchedSessionId: activity.matched_planned_session_id,
        }))

    const plannedStrength = strengthItems.map((item) => ({
        date: item.date,
        dayId: item.training_day_id,
        programName: item.training_programs?.name ?? null,
        exercises: exercisesByDay.get(item.training_day_id) || [],
    }))

    return aggregateSeasonVolume({
        weekStarts,
        plannedCardio,
        plannedStrength,
        doneCardio,
        stravaActivities,
        doneStrength: ((strengthDoneResult.data || []) as any[]).map((row) => ({ date: row.scheduled_date, dayId: row.day_id })),
        loggedStrengthSets: loggedSetsFromRows(setsResult.data || [], clock.toDay),
    })
}

function phaseForWeek(phases: any[], weekStart: string) {
    const weekEnd = addDays(weekStart, 6)
    return [...(phases || [])]
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
        .find((phase) => phase.start_date <= weekEnd && phase.end_date >= weekStart) ?? null
}

function toTarget(row: any): SeasonWeekTarget {
    return {
        target_minutes: numberOrNull(row?.target_minutes),
        target_km: numberOrNull(row?.target_km),
        target_sessions: numberOrNull(row?.target_sessions),
        target_sets: numberOrNull(row?.target_sets),
        target_rir: numberOrNull(row?.target_rir),
    }
}

const EMPTY_AMOUNT = { minutes: 0, km: 0, sessions: 0 }
const EMPTY_STRENGTH = { minutes: 0, km: 0, sessions: 0, sets: 0, rir: null }

/**
 * Semanas de la temporada con objetivo, programado y realizado. `only` limita
 * el resultado a esas semanas sin cambiar su número.
 */
function buildWeeks(row: any, volume: Record<string, any>, today: string, only?: Set<string>): SeasonWeek[] {
    const weeks = [...(row.season_weeks || [])].sort((a: any, b: any) => a.week_start.localeCompare(b.week_start))
    const includesStrength = (row.disciplines || []).includes('strength')
    return weeks.flatMap((week: any, index: number) => {
        if (only && !only.has(week.week_start)) return []
        const targets = new Map<string, SeasonWeekTarget>(
            (week.season_week_targets || []).map((target: any) => [target.discipline, toTarget(target)])
        )
        const weekVolume = volume[week.week_start]
        const disciplines = Object.fromEntries(SEASON_DISCIPLINES.map((discipline) => {
            const value = weekVolume?.[discipline]
            const empty = discipline === 'strength' ? EMPTY_STRENGTH : EMPTY_AMOUNT
            return [discipline, {
                target: targets.get(discipline) ?? null,
                planned: value?.planned ?? empty,
                done: value?.done ?? empty,
                doneMissingData: value?.doneMissingData ?? 0,
                ...(discipline === 'strength' ? { doneEstimated: value?.doneEstimated ?? 0, programNames: value?.programNames ?? [] } : {}),
            }]
        })) as SeasonWeek['disciplines']
        const phase = phaseForWeek(row.season_phases, week.week_start)
        const strength = disciplines.strength

        return [{
            id: week.id,
            weekStart: week.week_start,
            weekNumber: index + 1,
            weekType: week.week_type,
            notes: week.notes,
            timing: weekTiming(week.week_start, today),
            phaseName: phase?.name ?? null,
            phaseStrengthFocus: (phase?.strength_focus ?? null) as StrengthFocus | null,
            disciplines,
            warnings: SEASON_STRENGTH_ENABLED && includesStrength && weekVolume
                ? strengthWeekWarnings({
                    weekType: week.week_type,
                    target: strength.target ? strengthTarget(strength.target) : null,
                    planned: { sessions: strength.planned.sessions, sets: strength.planned.sets ?? 0, rir: strength.planned.rir ?? null },
                    programNames: strength.programNames,
                })
                : [],
        }]
    })
}

// ----------------------------------------------------------------------
// LECTURA
// ----------------------------------------------------------------------

export async function getSeasonOverview(
    clientId: string,
    coachIdFromClient: string,
): Promise<Result<{ overview: SeasonOverview | null; events: SeasonEventOption[] }>> {
    try {
        const { supabase, coachId } = await requireActiveCoachId(coachIdFromClient)
        const clock = await coachClock(supabase, coachId)
        const today = clock.today
        const row = await loadActiveSeason(supabase, coachId, clientId)

        if (!row) {
            const { data: events, error } = await supabase
                .from('client_events')
                .select('id, title, event_date, event_type')
                .eq('coach_id', coachId)
                .eq('client_id', clientId)
                .eq('status', 'planned')
                .gte('event_date', today)
                .order('event_date', { ascending: true })
                .limit(20)
            if (error) throw new Error(error.message)
            return {
                success: true,
                data: {
                    overview: null,
                    events: (events || []).map((event: any) => ({
                        id: event.id, title: event.title, eventDate: event.event_date, eventType: event.event_type,
                    })),
                },
            }
        }

        const weekStarts = [...(row.season_weeks || [])].map((week: any) => week.week_start).sort()
        const [volume, studio] = await Promise.all([
            weekStarts.length ? loadVolume(supabase, clientId, weekStarts, clock) : Promise.resolve({}),
            usesStudio(supabase, coachId),
        ])
        return {
            success: true,
            data: {
                overview: { season: toSeasonPlan(row), weeks: buildWeeks(row, volume, today), today, studioSetsExcluded: studio },
                events: [],
            },
        }
    } catch (error) {
        console.error('[getSeasonOverview] Error:', error)
        return failure(error)
    }
}

/**
 * Semanas de la temporada para Planificación: objetivo, programado, hecho y
 * avisos. Una semana en la vista de semana; las del mes en la de mes. Solo
 * devuelve las que están dentro de la temporada (null si no hay ninguna).
 */
export async function getSeasonPlanningWeeks(
    clientId: string,
    coachIdFromClient: string,
    weekStartsInput: string[],
): Promise<Result<SeasonPlanningWeeks | null>> {
    try {
        const requested = z.array(dateSchema).min(1).max(8).parse(weekStartsInput).map(mondayOf)
        const { supabase, coachId } = await requireActiveCoachId(coachIdFromClient)
        const row = await loadActiveSeason(supabase, coachId, clientId)
        if (!row) return { success: true, data: null }

        const seasonWeeks = new Set<string>((row.season_weeks || []).map((week: any) => week.week_start))
        const weekStarts = [...new Set(requested)].filter((week) => seasonWeeks.has(week)).sort()
        if (!weekStarts.length) return { success: true, data: null }

        const clock = await coachClock(supabase, coachId)
        const [volume, studio] = await Promise.all([
            loadVolume(supabase, clientId, weekStarts, clock),
            usesStudio(supabase, coachId),
        ])
        return {
            success: true,
            data: {
                season: toSeasonPlan(row),
                totalWeeks: seasonWeeks.size,
                weeks: buildWeeks(row, volume, clock.today, new Set(weekStarts)),
                today: clock.today,
                studioSetsExcluded: studio,
            },
        }
    } catch (error) {
        console.error('[getSeasonPlanningWeeks] Error:', error)
        return failure(error)
    }
}

// ----------------------------------------------------------------------
// ESCRITURA
// ----------------------------------------------------------------------

const rirSchema = z.number().refine((value) => validRir(value) !== null, 'El RIR va de 0 a 10 en medios (1,5).')

const createSeasonSchema = z.object({
    coachId: z.string().uuid(),
    clientId: z.string().uuid(),
    name: z.string().trim().min(1, 'Ponle un nombre a la temporada.').max(120),
    startDate: dateSchema.refine(isMonday, 'La temporada empieza siempre en lunes.'),
    weeks: z.number().int().min(1, 'Mínimo 1 semana.').max(60, 'Máximo 60 semanas.'),
    primaryUnit: z.enum(['time', 'distance']),
    disciplines: z.array(disciplineSchema).min(1, 'Elige al menos una disciplina.'),
    targetEventId: z.string().uuid().nullable().optional(),
    // Volumen igual para todas las semanas, en la magnitud de cada disciplina (fuerza: sesiones)
    baseTargets: z.record(disciplineSchema, z.number().min(0).max(100000)).optional(),
    // Fuerza: series y RIR de partida, también para todas las semanas
    baseStrength: z.object({
        sets: z.number().int().min(0).max(MAX_TARGET_SETS).nullable().optional(),
        rir: rirSchema.nullable().optional(),
    }).optional(),
})

export type CreateSeasonInput = z.infer<typeof createSeasonSchema>

type TargetColumns = Pick<SeasonWeekTarget, 'target_minutes' | 'target_km' | 'target_sessions' | 'target_sets' | 'target_rir'>

const EMPTY_COLUMNS: TargetColumns = { target_minutes: null, target_km: null, target_sessions: null, target_sets: null, target_rir: null }

function hasAnyTarget(columns: TargetColumns) {
    return Object.values(columns).some((value) => value !== null)
}

/** Columnas que se escriben: sin las de la fase 1 mientras el interruptor esté apagado */
function storedColumns(columns: TargetColumns) {
    if (SEASON_STRENGTH_ENABLED) return columns
    const { target_sets: _sets, target_rir: _rir, ...rest } = columns
    return rest
}

export async function createSeasonPlan(input: CreateSeasonInput): Promise<Result<{ id: string }>> {
    try {
        const data = createSeasonSchema.parse(input)
        const { supabase, coachId } = await requireActiveCoachId(data.coachId)
        const weekStarts = seasonWeekStarts(data.startDate, data.weeks)

        // Objetivo de partida de cada disciplina, igual en todas las semanas
        const baseRows = data.disciplines.flatMap((discipline) => {
            const columns: TargetColumns = { ...EMPTY_COLUMNS }
            const value = data.baseTargets?.[discipline] ?? 0
            if (value > 0) {
                const measure = measureFor(discipline, data.primaryUnit)
                columns[targetColumn(measure) as keyof TargetColumns] = normalizeTargetValue(value, measure)
            }
            if (discipline === 'strength' && SEASON_STRENGTH_ENABLED) {
                if ((data.baseStrength?.sets ?? 0) > 0) columns.target_sets = normalizeTargetValue(data.baseStrength!.sets, 'sets')
                if (data.baseStrength?.rir != null) columns.target_rir = normalizeTargetValue(data.baseStrength.rir, 'rir')
            }
            return hasAnyTarget(columns) ? [{ discipline, ...storedColumns(columns) }] : []
        })

        const { data: plan, error } = await supabase
            .from('season_plans')
            .insert({
                coach_id: coachId,
                client_id: data.clientId,
                name: data.name,
                start_date: data.startDate,
                end_date: addDays(weekStarts[weekStarts.length - 1], 6),
                target_event_id: data.targetEventId || null,
                primary_unit: data.primaryUnit,
                disciplines: data.disciplines,
                status: 'active',
            })
            .select('id')
            .single()

        if (error) {
            if (error.code === '23505') throw new Error('Este atleta ya tiene una temporada activa. Archívala antes de crear otra.')
            throw new Error(error.message)
        }

        try {
            const { data: weeks, error: weeksError } = await supabase
                .from('season_weeks')
                .insert(weekStarts.map((weekStart) => ({ season_plan_id: plan.id, week_start: weekStart })))
                .select('id, week_start')
            if (weeksError) throw new Error(weeksError.message)

            const targets = (weeks || []).flatMap((week: any) => baseRows.map((row) => ({ season_week_id: week.id, ...row })))
            if (targets.length) {
                const { error: targetsError } = await supabase.from('season_week_targets').insert(targets)
                if (targetsError) throw new Error(targetsError.message)
            }
        } catch (childError) {
            // Sin transacción desde el cliente: no dejar una temporada a medias
            await supabase.from('season_plans').delete().eq('id', plan.id)
            throw childError
        }

        return { success: true, data: { id: plan.id } }
    } catch (error) {
        console.error('[createSeasonPlan] Error:', error)
        return failure(error)
    }
}

const saveTargetsSchema = z.object({
    coachId: z.string().uuid(),
    changes: z.array(z.object({
        seasonWeekId: z.string().uuid(),
        discipline: disciplineSchema,
        // Magnitud del valor. Sin ella, la de la disciplina (fuerza: sesiones). La fuerza admite también series y RIR.
        measure: z.enum(['minutes', 'km', 'sessions', 'sets', 'rir']).optional(),
        value: z.number().min(0).max(100000).nullable(),
    })).min(1).max(300),
})

export type SeasonTargetChange = z.infer<typeof saveTargetsSchema>['changes'][number]

/** Magnitud de un cambio: la indicada (si vale para la disciplina) o la de la disciplina */
function resolveMeasure(change: Pick<SeasonTargetChange, 'discipline' | 'measure'>, unit: SeasonUnit): SeasonMeasure {
    const base = measureFor(change.discipline, unit) as SeasonMeasure
    if (!change.measure || change.measure === base) return base
    if (SEASON_STRENGTH_ENABLED && change.discipline === 'strength' && (change.measure === 'sets' || change.measure === 'rir')) return change.measure
    throw new Error('Esa medida no vale para esta disciplina.')
}

/**
 * Guarda objetivos de una o varias celdas (edición, copiar semana, reescalar).
 * Cada cambio va en una magnitud; null la borra. Las demás medidas de la fila
 * se conservan (la fuerza tiene sesiones, series y RIR); si no queda ninguna,
 * se borra el objetivo de la disciplina.
 */
export async function saveSeasonWeekTargets(input: z.infer<typeof saveTargetsSchema>): Promise<Result<null>> {
    try {
        const data = saveTargetsSchema.parse(input)
        const { supabase } = await requireActiveCoachId(data.coachId)
        const weekIds = [...new Set(data.changes.map((change) => change.seasonWeekId))]

        const [{ data: weeks, error: weeksError }, { data: existing, error: existingError }] = await Promise.all([
            supabase.from('season_weeks').select('id, season_plans!inner ( primary_unit )').in('id', weekIds),
            supabase
                .from('season_week_targets')
                .select(`season_week_id, ${TARGET_FIELDS}`)
                .in('season_week_id', weekIds),
        ])
        if (weeksError) throw new Error(weeksError.message)
        if (existingError) throw new Error(existingError.message)
        if (!weeks || weeks.length !== weekIds.length) throw new Error('Semana no encontrada.')
        const unitByWeek = new Map((weeks as any[]).map((week) => [week.id, week.season_plans.primary_unit as SeasonUnit]))

        const key = (weekId: string, discipline: string) => `${weekId}:${discipline}`
        const rowsByKey = new Map<string, { season_week_id: string; discipline: SeasonDiscipline } & TargetColumns>()
        for (const row of (existing || []) as any[]) {
            rowsByKey.set(key(row.season_week_id, row.discipline), { season_week_id: row.season_week_id, discipline: row.discipline, ...toTarget(row) })
        }
        const touched = new Set<string>()
        for (const change of data.changes) {
            const measure = resolveMeasure(change, unitByWeek.get(change.seasonWeekId)!)
            const value = change.value === null ? null : normalizeTargetValue(change.value, measure)
            if (change.value !== null && value === null) throw new Error(measure === 'rir' ? 'El RIR va de 0 a 10 en medios (1,5).' : 'Objetivo fuera de rango.')
            const id = key(change.seasonWeekId, change.discipline)
            const row = rowsByKey.get(id) ?? { season_week_id: change.seasonWeekId, discipline: change.discipline, ...EMPTY_COLUMNS }
            row[targetColumn(measure) as keyof TargetColumns] = value
            rowsByKey.set(id, row)
            touched.add(id)
        }

        const changed = [...touched].map((id) => rowsByKey.get(id)!)
        for (const row of changed.filter((item) => !hasAnyTarget(item))) {
            const { error } = await supabase
                .from('season_week_targets')
                .delete()
                .eq('season_week_id', row.season_week_id)
                .eq('discipline', row.discipline)
            if (error) throw new Error(error.message)
        }
        const upserts = changed.filter(hasAnyTarget).map(({ season_week_id, discipline, ...columns }) => ({
            season_week_id, discipline, ...storedColumns(columns),
        }))
        if (upserts.length) {
            const { error } = await supabase
                .from('season_week_targets')
                .upsert(upserts, { onConflict: 'season_week_id,discipline' })
            if (error) throw new Error(error.message)
        }
        return { success: true, data: null }
    } catch (error) {
        console.error('[saveSeasonWeekTargets] Error:', error)
        return failure(error)
    }
}

const saveWeekSchema = z.object({
    coachId: z.string().uuid(),
    seasonWeekId: z.string().uuid(),
    weekType: weekTypeSchema.optional(),
    notes: z.string().max(2000).nullable().optional(),
})

export async function saveSeasonWeek(input: z.infer<typeof saveWeekSchema>): Promise<Result<null>> {
    try {
        const data = saveWeekSchema.parse(input)
        const { supabase } = await requireActiveCoachId(data.coachId)
        const patch: { week_type?: SeasonWeekType; notes?: string | null } = {}
        if (data.weekType) patch.week_type = data.weekType
        if (data.notes !== undefined) patch.notes = data.notes?.trim() || null
        const { error } = await supabase.from('season_weeks').update(patch).eq('id', data.seasonWeekId)
        if (error) throw new Error(error.message)
        return { success: true, data: null }
    } catch (error) {
        console.error('[saveSeasonWeek] Error:', error)
        return failure(error)
    }
}

const archiveSchema = z.object({ coachId: z.string().uuid(), seasonId: z.string().uuid() })

export async function archiveSeasonPlan(input: z.infer<typeof archiveSchema>): Promise<Result<null>> {
    try {
        const data = archiveSchema.parse(input)
        const { supabase, coachId } = await requireActiveCoachId(data.coachId)
        const { error } = await supabase
            .from('season_plans')
            .update({ status: 'archived' })
            .eq('id', data.seasonId)
            .eq('coach_id', coachId)
        if (error) throw new Error(error.message)
        return { success: true, data: null }
    } catch (error) {
        console.error('[archiveSeasonPlan] Error:', error)
        return failure(error)
    }
}
