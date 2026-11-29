import type { CalendarItem } from '@/data/client-schedule'
import { cardioSessionMetrics } from '@/lib/cardio/structure'
import { makesWeekApprox } from '@/lib/cardio/plan-totals'
import { cardioPlanInput } from '@/lib/cardio/plan-model'
import { buildCardioSessionView } from '@/lib/cardio/session-view'

/** Fila de `cardio_sessions` con CARDIO_PLAN_COLUMNS y lo que registra el atleta. */
export interface CardioScheduleRow {
    id: string
    scheduled_date: string
    activity_type?: string | null
    training_type?: string | null
    structure?: { trainingType?: string | null } | null
    target_pace?: string | null
    is_completed?: boolean | null
    actual_distance_km?: number | string | null
    actual_duration_min?: number | string | null
    actual_avg_pace?: string | null
    rpe?: number | null
    feedback_notes?: string | null
    avg_heart_rate?: number | string | null
    max_heart_rate?: number | string | null
    [column: string]: unknown
}

/**
 * Sesión de cardio del calendario del atleta a partir de su fila
 * (CARDIO_PLAN_COLUMNS más lo que registra el atleta). La fila se entrega tal
 * cual la lee la vista común (diseño §5.1): la ficha, la tarjeta y el
 * calendario del coach pintan lo mismo con la misma fila. Los totales nunca son
 * una suma parcial (cardioSessionMetrics).
 *
 * Fuera de client-schedule.ts (que es de acciones de servidor) para que el
 * banco de pruebas de la vista lo use sin Supabase.
 */
export function toCardioCalendarItem(c: CardioScheduleRow): CalendarItem {
    const planInput = cardioPlanInput(c, { audience: 'athlete' })
    const view = buildCardioSessionView(planInput)
    const metrics = cardioSessionMetrics(planInput)

    return {
        id: c.id,
        kind: 'cardio',
        date: c.scheduled_date,
        title: view.title,
        subtitle: view.metricsText ?? view.mainSetText ?? '',
        isCompleted: c.is_completed ?? false,
        cardioSessionId: c.id,
        activityType: c.activity_type ?? undefined,
        trainingType: c.structure?.trainingType || c.training_type || undefined,
        targetDistanceKm: metrics.distanceKm ?? undefined,
        targetDurationMin: metrics.durationMin ?? undefined,
        targetDistanceApprox: makesWeekApprox(metrics.distanceStatus),
        targetPace: c.target_pace ?? undefined,
        plan_input: planInput,
        actualDistanceKm: c.actual_distance_km ? Number(c.actual_distance_km) : undefined,
        actualDurationMin: c.actual_duration_min ? Number(c.actual_duration_min) : undefined,
        actualAvgPace: c.actual_avg_pace ?? undefined,
        rpe: c.rpe ?? undefined,
        feedbackNotes: c.feedback_notes ?? undefined,
        avgHeartRate: c.avg_heart_rate ? Number(c.avg_heart_rate) : undefined,
        maxHeartRate: c.max_heart_rate ? Number(c.max_heart_rate) : undefined,
    }
}
