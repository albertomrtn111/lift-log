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
import { MAX_GROUP_SETS, VOLUME_MUSCLE_GROUPS, catalogGroupOf, groupResolver } from '@/lib/season/muscle-groups'
import { adjustExercise, adjustmentFor, adjustmentIndex, describeAdjustment } from '@/lib/training/week-adjustments'
import { BASELINE_WEEKS, keyLiftProgress, keyLiftsError } from '@/lib/season/key-lifts'
import { SEASON_STRENGTH_ENABLED } from '@/lib/season/strength-flag'
import type {
    SeasonDiscipline, SeasonEventOption, SeasonKeyLift, SeasonMeasure, SeasonOverview, SeasonPhase, SeasonPhaseType, SeasonPlan,
    SeasonPlanningWeeks, SeasonUnit, SeasonWeek, SeasonWeekTarget, SeasonWeekType, StrengthFocus,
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
const PHASE_FIELDS = SEASON_STRENGTH_ENABLED
    ? 'id, name, phase_type, start_date, end_date, focus, sort_order, strength_focus'
    : 'name, start_date, end_date, sort_order'
// Fase 2: series objetivo por grupo muscular de cada semana
const MUSCLE_TARGETS = SEASON_STRENGTH_ENABLED ? ', season_week_muscle_targets ( muscle_group, target_sets )' : ''
// Fase 4: levantamientos clave
const KEY_LIFTS = SEASON_STRENGTH_ENABLED
    ? ', season_key_lifts ( id, season_week_id, catalog_exercise_id, target_e1rm, note, exercise_catalog ( name ) )'
    : ''

const SEASON_SELECT = `
    id, name, start_date, end_date, primary_unit, disciplines, status, notes,
    target_event:client_events ( id, title, event_date ),
    season_weeks ( id, week_start, week_type, notes, season_week_targets ( ${TARGET_FIELDS} )${MUSCLE_TARGETS} ),
    season_phases ( ${PHASE_FIELDS} )${KEY_LIFTS}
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

    const [cardioResult, stravaResult, strengthDoneResult, programsResult, groupsResult, adjustmentsResult, schedule] = await Promise.all([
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
        // Grupo de cada ejercicio, como en Analítica (fase 2)
        SEASON_STRENGTH_ENABLED
            ? supabase.from('muscle_groups').select('name, legacy_key, counts_for_volume').order('sort_order')
            : Promise.resolve({ data: [] as any[], error: null }),
        // Fase 3: ajustes de semana del programa (lo programado sale ya ajustado)
        SEASON_STRENGTH_ENABLED
            ? supabase.from('strength_week_adjustments').select('program_id, week_index, sets_mode, sets_value, rir_delta, note').eq('client_id', clientId)
            : Promise.resolve({ data: [] as any[], error: null }),
        // Fuerza programada: incluye las sesiones que genera el programa activo, sin los días quitados
        getWeeklySchedule(clientId, parseLocalDate(from), parseLocalDate(to)),
    ])

    if (cardioResult.error) throw new Error(cardioResult.error.message)
    if (stravaResult.error) throw new Error(stravaResult.error.message)
    if (strengthDoneResult.error) throw new Error(strengthDoneResult.error.message)
    if (programsResult.error) throw new Error(programsResult.error.message)
    if (groupsResult.error) throw new Error(groupsResult.error.message)
    if (adjustmentsResult.error) throw new Error(adjustmentsResult.error.message)
    const adjustments = adjustmentIndex((adjustmentsResult.data || []) as any[])
    const resolveGroup = groupResolver((groupsResult.data || []) as any[])
    const groupOf = (exercise: any) => resolveGroup({ catalog_group: catalogGroupOf(exercise), muscle_group: exercise?.muscle_group })
    if (!schedule.success) throw new Error(schedule.error || 'No se pudo leer la planificación.')

    const strengthItems = (schedule.data?.items || []).filter((item) => item.type === 'strength')
    // Con el interruptor apagado, la fuerza se cuenta solo en sesiones, como antes de la fase 1
    const dayIds = SEASON_STRENGTH_ENABLED ? [...new Set(strengthItems.map((item) => item.training_day_id).filter(Boolean))] : []
    const programIds = ((programsResult.data || []) as any[]).map((program) => program.id as string)

    const [exercisesResult, setsResult] = await Promise.all([
        // Series y RIR prescritos de los días programados
        fetchAllPagesIn<any>(dayIds, (ids, rangeFrom, rangeTo) => supabase
            .from('training_exercises')
            .select('id, day_id, sets, rir, muscle_group, exercise_catalog ( primary_group )')
            .in('day_id', ids)
            .order('id')
            .range(rangeFrom, rangeTo)),
        // Series registradas en la app (criterio de Analítica: con fecha real). Sin Modo Sala.
        SEASON_STRENGTH_ENABLED && setsTo >= from
            ? fetchAllPagesIn<any>(programIds, (ids, rangeFrom, rangeTo) => supabase
                .from('training_exercise_sets')
                .select('id, rir, performed_at, performed_at_estimated, training_exercises!inner(day_id, program_id, muscle_group, exercise_catalog ( primary_group ))')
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

    const plannedStrength = strengthItems.map((item) => {
        const adjustment = adjustmentFor(adjustments, item.training_program_id, item.week_index)
        return {
            date: item.date,
            dayId: item.training_day_id,
            programName: item.training_programs?.name ?? null,
            adjustment: adjustment ? describeAdjustment(adjustment) : null,
            exercises: (exercisesByDay.get(item.training_day_id) || []).map((exercise) => ({
                ...adjustExercise(exercise, adjustment),
                group: groupOf(exercise),
            })),
        }
    })

    return aggregateSeasonVolume({
        weekStarts,
        plannedCardio,
        plannedStrength,
        doneCardio,
        stravaActivities,
        doneStrength: ((strengthDoneResult.data || []) as any[]).map((row) => ({ date: row.scheduled_date, dayId: row.day_id })),
        loggedStrengthSets: loggedSetsFromRows(setsResult.data || [], clock.toDay, groupOf),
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

/**
 * Levantamientos clave con lo conseguido (fase 4): mejor e1RM con la regla de
 * Analítica, solo series de la app, desde 12 semanas antes de la temporada.
 */
async function loadKeyLifts(supabase: Supabase, row: any, clientId: string, clock: Clock): Promise<SeasonKeyLift[]> {
    if (!SEASON_STRENGTH_ENABLED || !(row.season_key_lifts || []).length) return []
    const weeks = [...(row.season_weeks || [])].sort((a: any, b: any) => a.week_start.localeCompare(b.week_start))
    const weekById = new Map(weeks.map((week: any, index: number) => [week.id, { weekStart: week.week_start as string, weekNumber: index + 1 }]))
    const lifts = (row.season_key_lifts as any[]).flatMap((lift) => {
        const week = weekById.get(lift.season_week_id)
        return week ? [{
            id: lift.id as string,
            exerciseId: lift.catalog_exercise_id as string,
            exerciseName: (Array.isArray(lift.exercise_catalog) ? lift.exercise_catalog[0]?.name : lift.exercise_catalog?.name) ?? 'Ejercicio',
            weekStart: week.weekStart,
            weekNumber: week.weekNumber,
            target: Number(lift.target_e1rm),
            note: lift.note ?? null,
        }] : []
    })
    const exerciseIds = [...new Set(lifts.map((lift) => lift.exerciseId))]
    const lastWeekEnd = addDays(lifts.map((lift) => lift.weekStart).sort().at(-1)!, 6)
    const from = addDays(row.start_date, -7 * BASELINE_WEEKS)
    const to = clock.today < lastWeekEnd ? clock.today : lastWeekEnd

    const { data: programs, error: programsError } = await supabase.from('training_programs').select('id').eq('client_id', clientId)
    if (programsError) throw new Error(programsError.message)
    const programIds = (programs || []).map((program: any) => program.id as string)
    const setsResult = programIds.length
        ? await fetchAllPagesIn<any>(programIds, (ids, rangeFrom, rangeTo) => supabase
            .from('training_exercise_sets')
            .select('id, weight_kg, reps, performed_at, training_exercises!inner(catalog_exercise_id, program_id)')
            .in('training_exercises.program_id', ids)
            .in('training_exercises.catalog_exercise_id', exerciseIds)
            .gte('performed_at', `${addDays(from, -1)}T00:00:00Z`)
            .lt('performed_at', `${addDays(to, 2)}T00:00:00Z`)
            .order('id')
            .range(rangeFrom, rangeTo))
        : { data: [] as any[], error: null }
    if (setsResult.error) throw new Error(setsResult.error.message)
    const sets = (setsResult.data || []).flatMap((set: any) => {
        if (!set.performed_at) return []
        const exercise = Array.isArray(set.training_exercises) ? set.training_exercises[0] : set.training_exercises
        return [{ exerciseId: exercise?.catalog_exercise_id, date: clock.toDay(new Date(set.performed_at)), weightKg: Number(set.weight_kg), reps: Number(set.reps) }]
    })
    const progress = keyLiftProgress({ keyLifts: lifts, sets, seasonStart: row.start_date, today: clock.today })
    return progress.map((lift) => ({ ...lift, note: lift.note ?? null })) as SeasonKeyLift[]
}

/** Bloques con sus semanas (1 = la primera) */
function toPhases(row: any): SeasonPhase[] {
    if (!SEASON_STRENGTH_ENABLED) return []
    const weeks = [...(row.season_weeks || [])].map((week: any) => week.week_start as string).sort()
    return [...(row.season_phases || [])]
        .sort((a: any, b: any) => a.start_date.localeCompare(b.start_date))
        .map((phase: any) => {
            const covered = weeks.flatMap((weekStart, index) => (addDays(weekStart, 6) >= phase.start_date && weekStart <= phase.end_date ? [index + 1] : []))
            return {
                id: phase.id,
                name: phase.name,
                phaseType: phase.phase_type as SeasonPhaseType,
                startDate: phase.start_date,
                endDate: phase.end_date,
                fromWeek: covered[0] ?? 1,
                toWeek: covered[covered.length - 1] ?? 1,
                focus: phase.focus ?? null,
                strengthFocus: (phase.strength_focus ?? null) as StrengthFocus | null,
            }
        })
}

/** Cada semana con los levantamientos clave que tienen objetivo en ella */
function withKeyLifts(weeks: SeasonWeek[], keyLifts: SeasonKeyLift[]) {
    if (!keyLifts.length) return weeks
    return weeks.map((week) => ({ ...week, keyLifts: keyLifts.filter((lift) => lift.weekStart === week.weekStart) }))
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
                ...(discipline === 'strength'
                    ? { doneEstimated: value?.doneEstimated ?? 0, programNames: value?.programNames ?? [], groups: value?.groups ?? {}, adjustments: value?.adjustments ?? [] }
                    : {}),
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
            athleteSeesDeload: SEASON_STRENGTH_ENABLED && includesStrength && week.week_type === 'descarga' && strength.planned.sessions > 0,
            keyLifts: [],
            muscleTargets: Object.fromEntries(((week.season_week_muscle_targets || []) as any[])
                .map((target) => [target.muscle_group as string, Number(target.target_sets)])),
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
        const [volume, studio, keyLifts] = await Promise.all([
            weekStarts.length ? loadVolume(supabase, clientId, weekStarts, clock) : Promise.resolve({}),
            usesStudio(supabase, coachId),
            loadKeyLifts(supabase, row, clientId, clock),
        ])
        return {
            success: true,
            data: {
                overview: {
                    season: toSeasonPlan(row),
                    weeks: withKeyLifts(buildWeeks(row, volume, today), keyLifts),
                    keyLifts,
                    today,
                    studioSetsExcluded: studio,
                    phases: toPhases(row),
                    muscleGroups: SEASON_STRENGTH_ENABLED ? VOLUME_MUSCLE_GROUPS : [],
                },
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
        const [volume, studio, keyLifts] = await Promise.all([
            loadVolume(supabase, clientId, weekStarts, clock),
            usesStudio(supabase, coachId),
            loadKeyLifts(supabase, row, clientId, clock),
        ])
        return {
            success: true,
            data: {
                season: toSeasonPlan(row),
                totalWeeks: seasonWeeks.size,
                weeks: withKeyLifts(buildWeeks(row, volume, clock.today, new Set(weekStarts)), keyLifts),
                today: clock.today,
                studioSetsExcluded: studio,
                muscleGroups: SEASON_STRENGTH_ENABLED ? VOLUME_MUSCLE_GROUPS : [],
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

const targetChangeSchema = z.object({
    seasonWeekId: z.string().uuid(),
    discipline: disciplineSchema,
    // Magnitud del valor. Sin ella, la de la disciplina (fuerza: sesiones). La fuerza admite también series y RIR.
    measure: z.enum(['minutes', 'km', 'sessions', 'sets', 'rir']).optional(),
    // Fase 2: series objetivo de un grupo muscular (solo fuerza y measure sets)
    muscleGroup: z.string().trim().min(1).max(60).optional(),
    value: z.number().min(0).max(100000).nullable(),
})

const saveTargetsSchema = z.object({
    coachId: z.string().uuid(),
    changes: z.array(targetChangeSchema).min(1).max(600),
})

export type SeasonTargetChange = z.infer<typeof targetChangeSchema>

/** Magnitud de un cambio: la indicada (si vale para la disciplina) o la de la disciplina */
function resolveMeasure(change: Pick<SeasonTargetChange, 'discipline' | 'measure'>, unit: SeasonUnit): SeasonMeasure {
    const base = measureFor(change.discipline, unit) as SeasonMeasure
    if (!change.measure || change.measure === base) return base
    if (SEASON_STRENGTH_ENABLED && change.discipline === 'strength' && (change.measure === 'sets' || change.measure === 'rir')) return change.measure
    throw new Error('Esa medida no vale para esta disciplina.')
}

/**
 * Escribe cambios de objetivos con la sesión del coach (RLS de la temporada).
 * Cada cambio va en una magnitud; null la borra. Las demás medidas de la fila
 * se conservan (la fuerza tiene sesiones, series y RIR); si no queda ninguna,
 * se borra el objetivo de la disciplina. Los de grupo muscular van a su tabla.
 */
async function writeTargetChanges(supabase: Supabase, changes: SeasonTargetChange[]) {
    const muscleChanges = changes.filter((change) => change.muscleGroup)
    const targetChanges = changes.filter((change) => !change.muscleGroup)
    if (muscleChanges.length && !SEASON_STRENGTH_ENABLED) throw new Error('Las series por grupo aún no están disponibles.')
    const weekIds = [...new Set(changes.map((change) => change.seasonWeekId))]

    const [{ data: weeks, error: weeksError }, { data: existing, error: existingError }] = await Promise.all([
        supabase.from('season_weeks').select('id, season_plans!inner ( primary_unit, disciplines )').in('id', weekIds),
        targetChanges.length
            ? supabase.from('season_week_targets').select(`season_week_id, ${TARGET_FIELDS}`).in('season_week_id', weekIds)
            : Promise.resolve({ data: [] as any[], error: null }),
    ])
    if (weeksError) throw new Error(weeksError.message)
    if (existingError) throw new Error(existingError.message)
    if (!weeks || weeks.length !== weekIds.length) throw new Error('Semana no encontrada.')
    const planByWeek = new Map((weeks as any[]).map((week) => [week.id, week.season_plans as { primary_unit: SeasonUnit; disciplines: string[] }]))

    const key = (weekId: string, discipline: string) => `${weekId}:${discipline}`
    const rowsByKey = new Map<string, { season_week_id: string; discipline: SeasonDiscipline } & TargetColumns>()
    for (const row of (existing || []) as any[]) {
        rowsByKey.set(key(row.season_week_id, row.discipline), { season_week_id: row.season_week_id, discipline: row.discipline, ...toTarget(row) })
    }
    const touched = new Set<string>()
    for (const change of targetChanges) {
        const measure = resolveMeasure(change, planByWeek.get(change.seasonWeekId)!.primary_unit)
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

    // Series por grupo (fase 2): un número por semana y grupo; null lo borra
    const muscleUpserts: Array<{ season_week_id: string; muscle_group: string; target_sets: number }> = []
    for (const change of muscleChanges) {
        if (change.discipline !== 'strength' || (change.measure && change.measure !== 'sets')) throw new Error('Las series por grupo son de la fuerza.')
        if (!planByWeek.get(change.seasonWeekId)!.disciplines.includes('strength')) throw new Error('Esta temporada no tiene fuerza.')
        if (!VOLUME_MUSCLE_GROUPS.includes(change.muscleGroup!)) throw new Error(`El grupo ${change.muscleGroup} no admite objetivo.`)
        if (change.value === null) {
            const { error } = await supabase
                .from('season_week_muscle_targets')
                .delete()
                .eq('season_week_id', change.seasonWeekId)
                .eq('muscle_group', change.muscleGroup!)
            if (error) throw new Error(error.message)
        } else {
            const sets = Math.round(change.value)
            if (sets > MAX_GROUP_SETS) throw new Error(`Las series de un grupo van de 0 a ${MAX_GROUP_SETS}.`)
            muscleUpserts.push({ season_week_id: change.seasonWeekId, muscle_group: change.muscleGroup!, target_sets: sets })
        }
    }
    if (muscleUpserts.length) {
        const { error } = await supabase
            .from('season_week_muscle_targets')
            .upsert(muscleUpserts, { onConflict: 'season_week_id,muscle_group' })
        if (error) throw new Error(error.message)
    }
}

/** Guarda objetivos de una o varias celdas (edición, copiar semana, reescalar, plantilla de bloque). */
export async function saveSeasonWeekTargets(input: z.infer<typeof saveTargetsSchema>): Promise<Result<null>> {
    try {
        const data = saveTargetsSchema.parse(input)
        const { supabase } = await requireActiveCoachId(data.coachId)
        await writeTargetChanges(supabase, data.changes)
        return { success: true, data: null }
    } catch (error) {
        console.error('[saveSeasonWeekTargets] Error:', error)
        return failure(error)
    }
}

// ----------------------------------------------------------------------
// BLOQUES (fase 2)
// ----------------------------------------------------------------------

const phaseTypeSchema = z.enum(['base', 'construccion', 'especifico', 'taper', 'competicion', 'transicion'])
const strengthFocusSchema = z.enum(['hipertrofia', 'fuerza', 'potencia', 'pico', 'mantenimiento', 'recuperacion'])

const savePhaseSchema = z.object({
    coachId: z.string().uuid(),
    seasonId: z.string().uuid(),
    phase: z.object({
        id: z.string().uuid().optional(),
        name: z.string().trim().min(1, 'Ponle un nombre al bloque.').max(80),
        phaseType: phaseTypeSchema,
        fromWeek: z.number().int().min(1).max(60),
        toWeek: z.number().int().min(1).max(60),
        focus: z.string().trim().max(500).nullable().optional(),
        strengthFocus: strengthFocusSchema.nullable().optional(),
    }).refine((phase) => phase.toWeek >= phase.fromWeek, 'El bloque termina antes de empezar.'),
})

export type SeasonPhaseInput = z.infer<typeof savePhaseSchema>['phase']

/** Ordena los bloques por fecha (sort_order es el orden en que se enseñan) */
async function renumberPhases(supabase: Supabase, seasonId: string) {
    const { data, error } = await supabase.from('season_phases').select('id, sort_order, start_date').eq('season_plan_id', seasonId).order('start_date')
    if (error) throw new Error(error.message)
    for (const [index, phase] of ((data || []) as any[]).entries()) {
        if (phase.sort_order === index + 1) continue
        const { error: updateError } = await supabase.from('season_phases').update({ sort_order: index + 1 }).eq('id', phase.id)
        if (updateError) throw new Error(updateError.message)
    }
}

/** Crea o cambia un bloque: semanas dentro de la temporada y sin pisar otro bloque. */
export async function saveSeasonPhase(input: z.infer<typeof savePhaseSchema>): Promise<Result<{ id: string }>> {
    try {
        if (!SEASON_STRENGTH_ENABLED) throw new Error('Los bloques aún no están disponibles.')
        const data = savePhaseSchema.parse(input)
        const { supabase, coachId } = await requireActiveCoachId(data.coachId)
        const { data: season, error } = await supabase
            .from('season_plans')
            .select('id, start_date, season_weeks ( week_start ), season_phases ( id, name, start_date, end_date )')
            .eq('id', data.seasonId)
            .eq('coach_id', coachId)
            .maybeSingle()
        if (error) throw new Error(error.message)
        if (!season) throw new Error('Temporada no encontrada.')
        const weekStarts = ((season as any).season_weeks || []).map((week: any) => week.week_start as string).sort()
        if (data.phase.toWeek > weekStarts.length) throw new Error(`La temporada tiene ${weekStarts.length} semanas.`)
        const startDate = weekStarts[data.phase.fromWeek - 1]
        const endDate = addDays(weekStarts[data.phase.toWeek - 1], 6)
        const overlap = ((season as any).season_phases || []).find((phase: any) => phase.id !== data.phase.id && phase.start_date <= endDate && phase.end_date >= startDate)
        if (overlap) throw new Error(`Se solapa con el bloque «${overlap.name}».`)

        const values = {
            name: data.phase.name,
            phase_type: data.phase.phaseType,
            start_date: startDate,
            end_date: endDate,
            focus: data.phase.focus?.trim() || null,
            strength_focus: data.phase.strengthFocus ?? null,
        }
        let id = data.phase.id
        if (id) {
            const { error: updateError } = await supabase.from('season_phases').update(values).eq('id', id).eq('season_plan_id', data.seasonId)
            if (updateError) throw new Error(updateError.message)
        } else {
            const { data: inserted, error: insertError } = await supabase
                .from('season_phases')
                .insert({ ...values, season_plan_id: data.seasonId, sort_order: 0 })
                .select('id')
                .single()
            if (insertError) throw new Error(insertError.message)
            id = inserted.id as string
        }
        await renumberPhases(supabase, data.seasonId)
        return { success: true, data: { id: id! } }
    } catch (error) {
        console.error('[saveSeasonPhase] Error:', error)
        return failure(error)
    }
}

const deletePhaseSchema = z.object({ coachId: z.string().uuid(), seasonId: z.string().uuid(), phaseId: z.string().uuid() })

/** Quita un bloque. Los objetivos de sus semanas no cambian. */
export async function deleteSeasonPhase(input: z.infer<typeof deletePhaseSchema>): Promise<Result<null>> {
    try {
        if (!SEASON_STRENGTH_ENABLED) throw new Error('Los bloques aún no están disponibles.')
        const data = deletePhaseSchema.parse(input)
        const { supabase } = await requireActiveCoachId(data.coachId)
        const { error } = await supabase.from('season_phases').delete().eq('id', data.phaseId).eq('season_plan_id', data.seasonId)
        if (error) throw new Error(error.message)
        await renumberPhases(supabase, data.seasonId)
        return { success: true, data: null }
    } catch (error) {
        console.error('[deleteSeasonPhase] Error:', error)
        return failure(error)
    }
}

const fillBlockSchema = z.object({
    coachId: z.string().uuid(),
    weeks: z.array(z.object({
        seasonWeekId: z.string().uuid(),
        weekType: weekTypeSchema,
        sets: z.number().int().min(0).max(MAX_TARGET_SETS),
        rir: z.number().nullable(),
        groups: z.record(z.string(), z.number().int().min(0).max(MAX_GROUP_SETS)),
    })).min(1).max(60),
})

/**
 * Rellena las semanas de un bloque con la plantilla (block-template.js): series,
 * RIR, series por grupo y tipo de semana. Las sesiones y las notas no cambian.
 */
export async function applySeasonBlockFill(input: z.infer<typeof fillBlockSchema>): Promise<Result<null>> {
    try {
        if (!SEASON_STRENGTH_ENABLED) throw new Error('La plantilla de bloques aún no está disponible.')
        const data = fillBlockSchema.parse(input)
        const { supabase } = await requireActiveCoachId(data.coachId)
        const changes: SeasonTargetChange[] = data.weeks.flatMap((week) => [
            { seasonWeekId: week.seasonWeekId, discipline: 'strength' as const, measure: 'sets' as const, value: week.sets },
            // Sin RIR en la plantilla, el RIR de la semana se conserva
            ...(week.rir !== null ? [{ seasonWeekId: week.seasonWeekId, discipline: 'strength' as const, measure: 'rir' as const, value: week.rir }] : []),
            ...Object.entries(week.groups).map(([muscleGroup, sets]) => (
                { seasonWeekId: week.seasonWeekId, discipline: 'strength' as const, measure: 'sets' as const, muscleGroup, value: sets }
            )),
        ])
        await writeTargetChanges(supabase, changes)
        for (const week of data.weeks) {
            const { error } = await supabase.from('season_weeks').update({ week_type: week.weekType }).eq('id', week.seasonWeekId)
            if (error) throw new Error(error.message)
        }
        return { success: true, data: null }
    } catch (error) {
        console.error('[applySeasonBlockFill] Error:', error)
        return failure(error)
    }
}

// ----------------------------------------------------------------------
// LEVANTAMIENTOS CLAVE (fase 4)
// ----------------------------------------------------------------------

const keyLiftSchema = z.object({
    coachId: z.string().uuid(),
    seasonId: z.string().uuid(),
    keyLift: z.object({
        id: z.string().uuid().optional(),
        exerciseId: z.string().uuid('Elige un ejercicio de la biblioteca.'),
        weekStart: dateSchema,
        target: z.number().positive('El e1RM objetivo va de 1 a 1000 kg.').max(1000, 'El e1RM objetivo va de 1 a 1000 kg.'),
        note: z.string().trim().max(300).nullable().optional(),
    }),
})

/** Crea o cambia un levantamiento clave (como mucho 3 ejercicios por temporada). */
export async function saveSeasonKeyLift(input: z.infer<typeof keyLiftSchema>): Promise<Result<{ id: string }>> {
    try {
        if (!SEASON_STRENGTH_ENABLED) throw new Error('Los levantamientos clave aún no están disponibles.')
        const data = keyLiftSchema.parse(input)
        const { supabase, coachId } = await requireActiveCoachId(data.coachId)
        const { data: season, error } = await supabase
            .from('season_plans')
            .select('id, disciplines, season_weeks ( id, week_start ), season_key_lifts ( id, catalog_exercise_id, season_week_id )')
            .eq('id', data.seasonId)
            .eq('coach_id', coachId)
            .maybeSingle()
        if (error) throw new Error(error.message)
        if (!season) throw new Error('Temporada no encontrada.')
        if (!((season as any).disciplines || []).includes('strength')) throw new Error('Esta temporada no tiene fuerza.')
        const weeks = ((season as any).season_weeks || []) as Array<{ id: string; week_start: string }>
        const weekStarts = weeks.map((week) => week.week_start)
        const weekStart = mondayOf(data.keyLift.weekStart)
        const week = weeks.find((item) => item.week_start === weekStart)

        // Lista resultante para validar: las demás más esta
        const weekById = new Map(weeks.map((item) => [item.id, item.week_start]))
        const others = ((season as any).season_key_lifts || [])
            .filter((lift: any) => lift.id !== data.keyLift.id)
            .map((lift: any) => ({ exerciseId: lift.catalog_exercise_id, weekStart: weekById.get(lift.season_week_id) ?? '', target: 1 }))
        const problem = keyLiftsError([...others, { exerciseId: data.keyLift.exerciseId, weekStart, target: data.keyLift.target }], weekStarts)
        if (problem || !week) throw new Error(problem ?? 'Esa semana no es de la temporada.')

        const values = {
            season_week_id: week.id,
            catalog_exercise_id: data.keyLift.exerciseId,
            target_e1rm: Math.round(data.keyLift.target * 10) / 10,
            note: data.keyLift.note?.trim() || null,
        }
        if (data.keyLift.id) {
            const { error: updateError } = await supabase.from('season_key_lifts').update(values).eq('id', data.keyLift.id).eq('season_plan_id', data.seasonId)
            if (updateError) throw new Error(updateError.message)
            return { success: true, data: { id: data.keyLift.id } }
        }
        const { data: inserted, error: insertError } = await supabase
            .from('season_key_lifts')
            .insert({ ...values, season_plan_id: data.seasonId })
            .select('id')
            .single()
        if (insertError) throw new Error(insertError.message)
        return { success: true, data: { id: inserted.id as string } }
    } catch (error) {
        console.error('[saveSeasonKeyLift] Error:', error)
        return failure(error)
    }
}

const deleteKeyLiftSchema = z.object({ coachId: z.string().uuid(), seasonId: z.string().uuid(), keyLiftId: z.string().uuid() })

export async function deleteSeasonKeyLift(input: z.infer<typeof deleteKeyLiftSchema>): Promise<Result<null>> {
    try {
        if (!SEASON_STRENGTH_ENABLED) throw new Error('Los levantamientos clave aún no están disponibles.')
        const data = deleteKeyLiftSchema.parse(input)
        const { supabase } = await requireActiveCoachId(data.coachId)
        const { error } = await supabase.from('season_key_lifts').delete().eq('id', data.keyLiftId).eq('season_plan_id', data.seasonId)
        if (error) throw new Error(error.message)
        return { success: true, data: null }
    } catch (error) {
        console.error('[deleteSeasonKeyLift] Error:', error)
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
