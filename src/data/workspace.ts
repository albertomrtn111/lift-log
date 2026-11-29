import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getAthleteAvatarUrls } from '@/lib/athlete-avatars-data'
import { fetchAllPages, fetchAllPagesIn } from '@/lib/supabase/fetch-all-pages'
import { attachPaymentNotes } from '@/lib/billing/payment-notes'
import { loadPaymentNotes } from '@/data/payment-notes'
import type { Client } from '@/types/coach'
import { sortCheckinsForCoach } from '@/lib/reviews/coach-checkin-state'

// ============================================================================
// TYPES
// ============================================================================

export interface AICheckinAnalysis {
    overall_summary: string
    body_metrics_summary: string
    weight_trend_analysis: string
    training_analysis: string
    cardio_analysis: string
    nutrition_analysis: string
    adherence_analysis: string
    coach_recommendations: string[]
    suggested_changes: string[]
    warnings_or_flags: string[]
}

export interface Review {
    id: string
    coach_id: string
    client_id: string
    checkin_id: string
    status: 'draft' | 'approved' | 'rejected'
    summary: string | null
    analysis: Record<string, unknown> | null
    proposal: Record<string, unknown> | null
    ai_status: 'idle' | 'pending' | 'completed' | 'failed'
    ai_summary: string | null
    ai_generated_at: string | null
    ai_error: string | null
    message_to_client: string | null
    created_by: string | null
    approved_by: string | null
    created_at: string
    updated_at?: string
}

export interface Checkin {
    id: string
    coach_id: string
    client_id: string
    type: 'checkin' | 'onboarding'
    status: 'pending' | 'reviewed' | 'archived'
    submitted_at: string | null
    created_at?: string
    period_start: string | null
    period_end: string | null
    weight_kg: number | null
    weight_avg_kg: number | null
    steps_avg: number | null
    training_adherence_pct: number | null
    nutrition_adherence_pct: number | null
    sleep_avg_h: number | null
    notes: string | null
    raw_payload: Record<string, unknown> | null
    form_template_id: string | null
    review_template_id: string | null
    review_schedule_id: string | null
}

export interface CheckinReviewTemplateInfo {
    name: string
    include_progress_photos: boolean
    photos_required: boolean
}

export interface CheckinWithReview extends Checkin {
    review: Review | null
    /** Config de la plantilla de revisión (null en checkins legacy sin plantilla) */
    review_template?: CheckinReviewTemplateInfo | null
}

export interface ClientStatus {
    lastCheckinDate: string | null
    daysSinceCheckin: number | null
    nextCheckinDate: string
    daysUntilCheckin: number
    trainingAdherence: number | null
    nutritionAdherence: number | null
    statusLevel: 'ok' | 'warning' | 'risk'
}

export interface MacroPlan {
    id: string
    coach_id: string
    client_id: string
    kcal: number
    protein_g: number
    carbs_g: number
    fat_g: number
    steps: number | null
    cardio_target: unknown | null
    notes: string | null
    day_type_config: string | null
    effective_from: string
    effective_to: string | null
    created_at: string
}

export interface TrainingProgram {
    id: string
    coach_id: string
    client_id: string
    name: string
    status: 'draft' | 'active' | 'completed' | 'archived'
    total_weeks: number
    effective_from: string
    effective_to: string | null
    created_at: string
    /** NXT-149: oculto del historial porque tiene series del atleta (se puede recuperar). */
    hidden_at?: string | null
}

export type ClientEventType = 'race' | 'test' | 'camp' | 'other'
export type ClientEventStatus = 'planned' | 'completed' | 'cancelled'
export type ClientEventPriority = 'a' | 'b' | 'c'

export interface ClientEvent {
    id: string
    coach_id: string
    client_id: string
    title: string
    event_date: string
    event_type: ClientEventType
    status: ClientEventStatus
    priority: ClientEventPriority
    location: string | null
    target: string | null
    notes: string | null
    /** NXT-198: marca en segundos, solo en eventos completados */
    result_time_seconds?: number | null
    result_position?: number | null
    result_notes?: string | null
    created_by: string | null
    created_at: string
    updated_at: string
}

// Diet plan with meals structure
export interface DietPlanMealItem {
    quantity: string
    name: string
    note?: string
}

export interface DietPlanMealOption {
    title: string
    items: DietPlanMealItem[]
    notes?: string
}

export interface DietPlanMeals {
    meals_per_day: number
    labels: string[]
    days: {
        default: Record<string, { options: DietPlanMealOption[] }>
    }
}

export interface DietPlan {
    id: string
    coach_id: string
    client_id: string
    name: string
    meals: DietPlanMeals
    effective_from: string
    effective_to: string | null
    created_at: string
}

// ============================================================================
// CLIENT QUERIES
// ============================================================================

export async function getClientForWorkspace(coachId: string, clientId: string): Promise<Client | null> {
    const supabase = await createClient()

    const [{ data, error }, paymentNotes] = await Promise.all([
        supabase
            .from('clients')
            .select('*')
            .eq('coach_id', coachId)
            .eq('id', clientId)
            .single(),
        loadPaymentNotes(supabase, [clientId]),
    ])

    if (error || !data) return null
    // Las notas de cobro viven en su propia tabla (solo las ve el equipo del coach)
    return attachPaymentNotes([data as Client], paymentNotes)[0]
}

export interface ClientSelectorOption {
    id: string
    full_name: string | null
    email: string
    status: string | null
    auth_user_id: string | null
    is_sample?: boolean
    /** Foto de perfil del atleta; null si no tiene */
    avatar_url: string | null
    hasOverdueCheckin?: boolean
    hasPendingReview?: boolean
}

export async function getClientsForSelector(coachId: string): Promise<ClientSelectorOption[]> {
    const supabase = await createClient()

    const { data, error } = await fetchAllPages((from, to) =>
        supabase
            .from('clients')
            .select('id, full_name, email, status, auth_user_id, user_id, next_checkin_date, is_sample')
            .eq('coach_id', coachId)
            .order('status', { ascending: true })
            .order('full_name', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to)
    )

    if (error || !data) return []

    const today = new Date()
    const clientIds = data.map(c => c.id)

    // Get latest checkin per client to check pending review
    const [{ data: checkins }, avatarsByClient, { data: schedules }] = await Promise.all([
        // Cada atleta cae entero en un trozo, así que el primero de cada uno es su último.
        fetchAllPagesIn(clientIds, (ids, from, to) =>
            supabase
                .from('checkins')
                .select('id, client_id')
                .in('client_id', ids)
                .eq('type', 'checkin')
                .not('submitted_at', 'is', null)
                .order('submitted_at', { ascending: false })
                .order('id', { ascending: true })
                .range(from, to)
        ),
        getAthleteAvatarUrls(data),
        // Próxima revisión efectiva: la del calendario de revisiones (modelo nuevo);
        // el campo antiguo next_checkin_date solo cuenta si el atleta no tiene ninguno.
        fetchAllPagesIn(clientIds, (ids, from, to) =>
            supabase
                .from('client_review_schedules')
                .select('client_id, next_due_date')
                .in('client_id', ids)
                .eq('is_active', true)
                .not('next_due_date', 'is', null)
                .order('next_due_date', { ascending: true })
                .order('id', { ascending: true })
                .range(from, to)
        ),
    ])

    const earliestDueByClient = new Map<string, string>()
    for (const row of (schedules ?? []) as { client_id: string; next_due_date: string }[]) {
        if (!earliestDueByClient.has(row.client_id)) earliestDueByClient.set(row.client_id, row.next_due_date)
    }

    const latestCheckinByClient = new Map<string, string>()
    for (const c of (checkins || [])) {
        if (!latestCheckinByClient.has(c.client_id)) {
            latestCheckinByClient.set(c.client_id, c.id)
        }
    }

    const latestCheckinIds = Array.from(latestCheckinByClient.values())
    let reviewMap = new Map<string, string>()
    if (latestCheckinIds.length > 0) {
        const { data: reviews } = await fetchAllPagesIn(latestCheckinIds, (ids, from, to) =>
            supabase
                .from('reviews')
                .select('checkin_id, status')
                .in('checkin_id', ids)
                .order('id', { ascending: true })
                .range(from, to)
        )

        for (const r of (reviews || [])) {
            reviewMap.set(r.checkin_id, r.status)
        }
    }

    return data.map(c => {
        const effectiveDate = earliestDueByClient.get(c.id) ?? c.next_checkin_date
        const nextCheckin = effectiveDate ? new Date(effectiveDate + 'T00:00:00') : null
        const daysUntil = nextCheckin
            ? Math.ceil((nextCheckin.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
            : null

        const latestCheckinId = latestCheckinByClient.get(c.id)
        const reviewStatus = latestCheckinId ? reviewMap.get(latestCheckinId) : undefined

        return {
            id: c.id,
            full_name: c.full_name,
            email: c.email,
            status: c.status,
            auth_user_id: c.auth_user_id,
            is_sample: Boolean(c.is_sample),
            avatar_url: avatarsByClient.get(c.id) ?? null,
            hasOverdueCheckin: daysUntil !== null && daysUntil < 0,
            hasPendingReview: reviewStatus != null && reviewStatus !== 'approved',
        }
    })
}

// ============================================================================
// CLIENT STATUS
// ============================================================================

export async function getClientStatus(coachId: string, clientId: string): Promise<ClientStatus | null> {
    const supabase = await createClient()
    const today = new Date()

    // Get client
    const { data: client, error: clientError } = await supabase
        .from('clients')
        .select('next_checkin_date')
        .eq('coach_id', coachId)
        .eq('id', clientId)
        .single()

    if (clientError || !client) return null

    // Get latest checkin
    const { data: checkin } = await supabase
        .from('checkins')
        .select('submitted_at, training_adherence_pct, nutrition_adherence_pct')
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .eq('type', 'checkin')
        .not('submitted_at', 'is', null)
        .order('submitted_at', { ascending: false })
        .limit(1)
        .single()

    // Resolver "próxima revisión" usando schedules activos (modelo nuevo).
    // Si no hay schedules, fallback a clients.next_checkin_date (legacy).
    const { data: activeSchedules } = await supabase
        .from('client_review_schedules')
        .select('next_due_date')
        .eq('client_id', clientId)
        .eq('is_active', true)
        .not('next_due_date', 'is', null)
        .order('next_due_date', { ascending: true })

    const earliestScheduleDue = activeSchedules?.[0]?.next_due_date as string | undefined
    const effectiveNextDate = earliestScheduleDue ?? client.next_checkin_date

    const nextCheckin = effectiveNextDate ? new Date(effectiveNextDate) : null
    const daysUntilCheckin = nextCheckin
        ? Math.ceil((nextCheckin.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
        : 9999

    let daysSinceCheckin: number | null = null
    if (checkin?.submitted_at) {
        const lastCheckin = new Date(checkin.submitted_at)
        daysSinceCheckin = Math.floor((today.getTime() - lastCheckin.getTime()) / (1000 * 60 * 60 * 24))
    }

    const trainingAdh = checkin?.training_adherence_pct ?? null
    const nutritionAdh = checkin?.nutrition_adherence_pct ?? null

    // Calculate status level
    let statusLevel: 'ok' | 'warning' | 'risk' = 'ok'
    if (daysUntilCheckin < -3 || (trainingAdh !== null && trainingAdh < 60) || (nutritionAdh !== null && nutritionAdh < 60)) {
        statusLevel = 'risk'
    } else if (daysUntilCheckin < 0 || (trainingAdh !== null && trainingAdh < 75) || (nutritionAdh !== null && nutritionAdh < 75)) {
        statusLevel = 'warning'
    }

    return {
        lastCheckinDate: checkin?.submitted_at?.split('T')[0] || null,
        daysSinceCheckin,
        nextCheckinDate: effectiveNextDate,
        daysUntilCheckin,
        trainingAdherence: trainingAdh,
        nutritionAdherence: nutritionAdh,
        statusLevel,
    }
}

// ============================================================================
// CHECK-IN QUERIES
// ============================================================================

export async function listCheckins(coachId: string, clientId: string): Promise<CheckinWithReview[]> {
    const supabase = await createClient()

    const { data: checkins, error } = await supabase
        .from('checkins')
        .select('*, review_template:review_templates(name, include_progress_photos, photos_required)')
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .eq('type', 'checkin')
        .order('submitted_at', { ascending: false })

    if (error || !checkins) return []

    // Get reviews for these checkins
    const checkinIds = checkins.map(c => c.id)
    const { data: reviews } = await supabase
        .from('reviews')
        .select('*')
        .in('checkin_id', checkinIds)

    const reviewMap = new Map(reviews?.map(r => [r.checkin_id, r]) || [])

    // Postgres pone primero los check-ins sin respuesta (submitted_at null) al
    // ordenar de forma descendente: el orden final lo decide sortCheckinsForCoach.
    return sortCheckinsForCoach(checkins.map(checkin => ({
        ...checkin,
        review: reviewMap.get(checkin.id) || null,
    })) as CheckinWithReview[])
}

export async function getLatestCheckin(coachId: string, clientId: string): Promise<CheckinWithReview | null> {
    const supabase = await createClient()

    const { data: checkin, error } = await supabase
        .from('checkins')
        .select('*')
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .eq('type', 'checkin')
        // Última revisión = la última que respondió el atleta. Sin este filtro,
        // Postgres pone primero las no respondidas (pendientes o caducadas).
        .not('submitted_at', 'is', null)
        .order('submitted_at', { ascending: false })
        .limit(1)
        .maybeSingle()

    if (error || !checkin) return null

    // Get review
    const { data: review } = await supabase
        .from('reviews')
        .select('*')
        .eq('checkin_id', checkin.id)
        .single()

    return {
        ...checkin,
        review: review || null,
    } as CheckinWithReview
}

// ============================================================================
// REVIEW CRUD
// ============================================================================

export async function getReviewByCheckin(checkinId: string): Promise<Review | null> {
    const supabase = await createClient()

    const { data, error } = await supabase
        .from('reviews')
        .select('*')
        .eq('checkin_id', checkinId)
        .single()

    if (error || !data) return null
    return data as Review
}

export async function createReviewForCheckin(
    coachId: string,
    clientId: string,
    checkinId: string,
    createdBy: string | null
): Promise<Review | null> {
    const supabase = createAdminClient()

    const { data: checkin, error: checkinError } = await supabase
        .from('checkins')
        .select('id')
        .eq('id', checkinId)
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .maybeSingle()

    if (checkinError || !checkin) {
        console.error('Error validating checkin before review creation:', checkinError)
        return null
    }

    const { data, error } = await supabase
        .from('reviews')
        .insert({
            coach_id: coachId,
            client_id: clientId,
            checkin_id: checkinId,
            status: 'draft',
            // Use "pending" for compatibility with older DB constraints that
            // were created before "idle" was added to the allowed values.
            ai_status: 'pending',
            created_by: createdBy,
        })
        .select()
        .single()

    if (error) {
        console.error('Error creating review:', error)
        return null
    }
    return data as Review
}

export async function ensureReviewForCheckin(
    coachId: string,
    clientId: string,
    checkinId: string,
    createdBy: string | null
): Promise<Review | null> {
    const supabase = createAdminClient()

    const { data: existing, error: existingError } = await supabase
        .from('reviews')
        .select('*')
        .eq('checkin_id', checkinId)
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .maybeSingle()

    if (existingError) {
        console.error('Error loading existing review:', existingError)
        return null
    }

    if (existing) {
        return existing as Review
    }

    return createReviewForCheckin(coachId, clientId, checkinId, createdBy)
}

export async function updateReview(
    reviewId: string,
    updates: Partial<Pick<Review, 'summary' | 'analysis' | 'proposal' | 'message_to_client' | 'status' | 'approved_by'>>
): Promise<boolean> {
    const supabase = await createClient()

    const { error } = await supabase
        .from('reviews')
        .update(updates)
        .eq('id', reviewId)

    if (error) {
        console.error('Error updating review:', error)
        return false
    }
    return true
}

// ============================================================================
// CLIENT EVENT QUERIES
// ============================================================================

export async function listClientEvents(coachId: string, clientId: string): Promise<ClientEvent[]> {
    const supabase = await createClient()

    const { data, error } = await supabase
        .from('client_events')
        .select('*')
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .order('event_date', { ascending: true })
        .order('created_at', { ascending: true })

    if (error || !data) {
        if (error && error.code !== '42P01') {
            console.error('Error loading client events:', error)
        }
        return []
    }

    return data as ClientEvent[]
}

// ============================================================================
// MACRO PLAN QUERIES
// ============================================================================

export async function getActiveMacroPlan(coachId: string, clientId: string): Promise<MacroPlan | null> {
    const supabase = await createClient()
    const today = new Date().toISOString().split('T')[0]

    // Active plan: effective_from <= today AND (effective_to IS NULL OR effective_to >= today)
    // Order by effective_from DESC, then created_at DESC for same-day plans
    const { data, error } = await supabase
        .from('macro_plans')
        .select('*')
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .lte('effective_from', today)
        .or(`effective_to.is.null,effective_to.gte.${today}`)
        .order('effective_from', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1)
        .single()

    if (error || !data) return null
    return data as MacroPlan
}

export async function listMacroPlans(coachId: string, clientId: string): Promise<MacroPlan[]> {
    const supabase = await createClient()

    const { data, error } = await supabase
        .from('macro_plans')
        .select('*')
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .order('effective_from', { ascending: false })

    if (error || !data) return []
    return data as MacroPlan[]
}

export async function upsertMacroPlan(plan: Omit<MacroPlan, 'id' | 'created_at'>): Promise<MacroPlan | null> {
    const supabase = await createClient()

    const { data, error } = await supabase
        .from('macro_plans')
        .upsert(plan)
        .select()
        .single()

    if (error) {
        console.error('Error upserting macro plan:', error)
        return null
    }
    return data as MacroPlan
}

// ============================================================================
// DIET PLAN QUERIES
// ============================================================================

export async function getActiveDietPlan(coachId: string, clientId: string): Promise<DietPlan | null> {
    const supabase = await createClient()
    const today = new Date().toISOString().split('T')[0]

    // Active plan: effective_from <= today AND (effective_to IS NULL OR effective_to >= today)
    const { data, error } = await supabase
        .from('diet_plans')
        .select('*')
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .not('status', 'in', '(draft,scheduled)')
        .lte('effective_from', today)
        .or(`effective_to.is.null,effective_to.gte.${today}`)
        .order('effective_from', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1)
        .single()

    if (error || !data) return null
    return data as DietPlan
}

export async function listDietPlans(coachId: string, clientId: string): Promise<DietPlan[]> {
    const supabase = await createClient()

    const { data, error } = await supabase
        .from('diet_plans')
        .select('*')
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .order('effective_from', { ascending: false })

    if (error || !data) return []
    return data as DietPlan[]
}

// ============================================================================
// TRAINING PROGRAM QUERIES
// ============================================================================

export async function getActiveTrainingProgram(coachId: string, clientId: string): Promise<TrainingProgram | null> {
    const supabase = await createClient()

    const { data, error } = await supabase
        .from('training_programs')
        .select('*')
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(1)

    if (error || !data || data.length === 0) return null
    return data[0] as TrainingProgram
}

export async function listTrainingPrograms(coachId: string, clientId: string): Promise<TrainingProgram[]> {
    const supabase = await createClient()

    const { data, error } = await supabase
        .from('training_programs')
        .select('*')
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .order('created_at', { ascending: false })

    if (error || !data) return []
    return data as TrainingProgram[]
}

export async function getTrainingDays(programId: string) {
    const supabase = await createClient()

    const { data, error } = await supabase
        .from('training_days')
        .select('*')
        .eq('program_id', programId)
        .order('day_order', { ascending: true })

    if (error || !data) return []
    return data
}

export async function getTrainingColumns(programId: string) {
    const supabase = await createClient()

    const { data, error } = await supabase
        .from('training_columns')
        .select('*')
        .eq('program_id', programId)
        .order('order_index', { ascending: true })

    if (error || !data) return []
    return data
}

export async function getTrainingExercises(dayId: string) {
    const supabase = await createClient()

    const { data, error } = await supabase
        .from('training_exercises')
        .select('*')
        .eq('day_id', dayId)
        .order('exercise_order', { ascending: true })

    if (error || !data) return []
    return data
}

export async function getTrainingCells(programId: string, dayId: string, weekIndex: number) {
    const supabase = await createClient()

    // Get exercises for this day
    const { data: exercises } = await supabase
        .from('training_exercises')
        .select('id')
        .eq('day_id', dayId)

    if (!exercises) return []
    const exerciseIds = exercises.map(e => e.id)

    const { data, error } = await supabase
        .from('training_cells')
        .select('*')
        .in('exercise_id', exerciseIds)
        .eq('week_index', weekIndex)

    if (error || !data) return []
    return data
}

// ============================================================================
// CLIENT METRICS / PROGRESS
// ============================================================================

export async function getClientMetrics(coachId: string, clientId: string, days: number = 30) {
    const supabase = await createClient()
    const startDate = new Date()
    startDate.setDate(startDate.getDate() - days)

    // Try client_metrics first
    const { data: metrics } = await supabase
        .from('client_metrics')
        .select('*')
        .eq('client_id', clientId)
        .gte('metric_date', startDate.toISOString().split('T')[0])
        .order('metric_date', { ascending: true })

    if (metrics && metrics.length > 0) {
        return metrics
    }

    // Fallback to checkins
    const { data: checkins } = await supabase
        .from('checkins')
        .select('submitted_at, weight_kg, weight_avg_kg, steps_avg, sleep_avg_h, training_adherence_pct, nutrition_adherence_pct')
        .eq('coach_id', coachId)
        .eq('client_id', clientId)
        .eq('type', 'checkin')
        .gte('submitted_at', startDate.toISOString())
        .order('submitted_at', { ascending: true })

    return checkins?.map(c => ({
        metric_date: c.submitted_at.split('T')[0],
        weight_kg: c.weight_avg_kg || c.weight_kg,
        steps: c.steps_avg,
        sleep_h: c.sleep_avg_h,
        training_adherence: c.training_adherence_pct,
        nutrition_adherence: c.nutrition_adherence_pct,
    })) || []
}
