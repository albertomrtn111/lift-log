import type { UnifiedCalendarItem } from '@/types/planning'
import { resolveCardioPlanForDisplay } from '@/lib/cardio/structure'
import { cardioPlanInput, isCardioPlanV2 } from '@/lib/cardio/plan-model'
import { buildCardioSessionView } from '@/lib/cardio/session-view'
import { resolveCardioCategory } from '@/lib/cardio/taxonomy'

/**
 * Sesión de cardio del calendario del coach a partir de su fila
 * (CARDIO_PLAN_COLUMNS más client_id, is_completed y created_at). Lleva la
 * misma fila que lee el atleta (`plan_input`, diseño §5.1): la tarjeta del
 * coach sale de la misma vista que la suya.
 *
 * Fuera de planning-actions.ts (acciones de servidor) para que el banco de
 * pruebas del calendario la use sin Supabase.
 */
export function toCoachCardioItem(c: Record<string, any>): Extract<UnifiedCalendarItem, { type: 'cardio' }> {
    const planInput = cardioPlanInput(c, { audience: 'coach' })
    const view = buildCardioSessionView(planInput)
    return {
        type: 'cardio',
        id: c.id,
        client_id: c.client_id,
        date: c.scheduled_date,
        name: c.name,
        description: c.description,
        notes: c.coach_notes || c.notes,
        structure: c.structure?.mode === 'free_text' || isCardioPlanV2(c.structure) ? c.structure : resolveCardioPlanForDisplay(c) || c.structure,
        is_completed: Boolean(c.is_completed),
        created_at: c.created_at,
        target_distance_km: c.target_distance_km ? Number(c.target_distance_km) : undefined,
        target_duration_min: c.target_duration_min ? Number(c.target_duration_min) : undefined,
        target_pace: c.target_pace || undefined,
        cardio_type: resolveCardioCategory(planInput).label,
        // Resumen de una línea con la vista del atleta: totales y bloque principal
        summary_line: [view.metricsText, view.mainSetText].filter(Boolean).join(' · '),
        activity_type: c.activity_type ?? null,
        training_type: c.training_type ?? null,
        updated_at: c.updated_at ?? null,
        source_provider: c.source_provider ?? null,
        plan_input: planInput,
    }
}
