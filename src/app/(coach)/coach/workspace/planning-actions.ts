'use server'

import { createClient } from "@/lib/supabase/server";
import { UnifiedCalendarItem, PlanningSnapshot, PlanningNote, PlanningDayState, WeeklyPlanningAIProposal } from "@/types/planning";
import { requireActiveCoachId } from "@/lib/auth/require-coach";
import { generateWeeklyPlanningProposal } from "@/lib/ai/generate-weekly-planning";
import { getAthleteProfileContextForCoach } from "@/lib/ai/athlete-profile-context";
import { buildPlanningEventContext } from "@/lib/ai/planning-event-context";
import { CARDIO_PLAN_SELECT, isCardioPlanV2 } from "@/lib/cardio/plan-model";
import { toCoachCardioItem } from "@/data/coach-schedule-cardio";
import { CardioPlanError, isCardioDraftV2, prepareCardioPlan, type CardioPlanDraft } from "@/lib/cardio/plan-write";
import { CARDIO_SPORT_KEYS, resolveCardioSportAndType } from "@/lib/cardio/taxonomy";
import { cardioAIStorage } from "@/lib/cardio/ai-types";
import { buildCardioPlanContext, CARDIO_THRESHOLD_COLUMNS, type CardioPlanContextValue } from "@/lib/cardio/plan-context";
import { requireAIClient } from '@/lib/ai/access';
import { dateSchema } from '@/lib/ai/planning-block';
import { sendPlanUpdatedNotification } from '@/lib/notifications/client';
import { buildSkipSet, isDaySkipped, mondayOfDate, programWeekOfDate, skipKey } from '@/lib/training/strength-week-skips';
import { loadStrengthSkips } from '@/lib/training/strength-week-skips-data';
import { dropStalePendingSessions } from '@/lib/training/strength-stale-sessions';
import { cardioHasRecords } from '@/lib/safe-delete';

type TrainingDayRow = {
    id: string;
    name: string;
    order_index?: number | null;
    default_weekday?: number | null;
}

type ActiveProgramRow = {
    id: string;
    name: string;
    weeks?: number | null;
    effective_from: string;
    training_days?: TrainingDayRow[] | null;
}

type CalendarNoteRow = {
    id: string;
    note_date: string;
    kind: PlanningNote['kind'];
    content: string;
}

function toLocalDateStr(d: Date) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function parseLocalDate(value: string) {
    return new Date(`${value}T12:00:00`);
}

function startOfLocalWeek(value: Date) {
    const result = new Date(value);
    const mondayOffset = (result.getDay() + 6) % 7;
    result.setDate(result.getDate() - mondayOffset);
    return result;
}

function eachDateBetween(startDate: Date, endDate: Date) {
    const days: Date[] = [];
    const cursor = new Date(startDate);
    while (cursor <= endDate) {
        days.push(new Date(cursor));
        cursor.setDate(cursor.getDate() + 1);
    }
    return days;
}

function getProgramWeekForDate(date: Date, effectiveFrom: string, totalWeeks: number) {
    const programStart = startOfLocalWeek(parseLocalDate(effectiveFrom));
    const targetWeek = startOfLocalWeek(date);
    const diffMs = targetWeek.getTime() - programStart.getTime();
    const weekIndex = Math.floor(diffMs / (1000 * 60 * 60 * 24 * 7)) + 1;
    if (weekIndex < 1 || weekIndex > totalWeeks) return null;
    return weekIndex;
}

function derivePhaseLabel(currentWeek: number | null, totalWeeks: number | null) {
    if (!currentWeek || !totalWeeks) return null;
    if (totalWeeks === 1) return 'Semana única';
    if (currentWeek === 1) return 'Inicio del bloque';
    if (currentWeek === totalWeeks) return 'Cierre del bloque';
    if (currentWeek === totalWeeks - 1) return 'Consolidación';
    if (currentWeek <= Math.max(2, Math.ceil(totalWeeks * 0.33))) return 'Construcción';
    if (currentWeek >= Math.ceil(totalWeeks * 0.66)) return 'Afinado';
    return 'Desarrollo';
}

function deriveWeeklyObjective(strengthSessions: number, cardioSessions: number) {
    if (strengthSessions === 0 && cardioSessions === 0) return 'Semana sin sesiones programadas';
    if (strengthSessions > 0 && cardioSessions > 0) return 'Microciclo híbrido con trabajo de fuerza y cardio';
    if (strengthSessions > cardioSessions) return 'Microciclo orientado a fuerza';
    if (cardioSessions > strengthSessions) return 'Microciclo orientado a resistencia';
    return 'Semana equilibrada';
}

function deriveStrengthFocus(dayName: string | null | undefined, exerciseNames: string[]) {
    const normalized = `${dayName ?? ''} ${exerciseNames.join(' ')}`.toLowerCase();

    if (/(full[\s-]?body|fullbody|cuerpo completo)/.test(normalized)) return 'Full body';
    if (/(torso|upper)/.test(normalized)) return 'Torso';
    if (/(pierna|leg|lower|tren inferior)/.test(normalized)) return 'Pierna';
    if (/(empuje|push|pecho|hombro|tr[ií]ceps)/.test(normalized)) return 'Empuje';
    if (/(tir[oó]n|pull|espalda|b[ií]ceps)/.test(normalized)) return 'Tirón';
    if (/(gl[uú]teo|glute|posterior|femoral)/.test(normalized)) return 'Posterior';
    if (/(core|abdomen|abs)/.test(normalized)) return 'Core';

    return 'General';
}

function getWeekEndFromStart(weekStart: string) {
    const start = parseLocalDate(weekStart);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    return end;
}

/** Sesión de la IA semanal en texto libre, con el deporte y el tipo de la taxonomía. */
function buildCardioDraftForPlanning(session: { kind: 'cardio' | 'hybrid'; title: string; details: string; notes?: string; trainingType?: string; distanceKm?: number | null; durationMin?: number | null }): CardioPlanDraft {
    const storage = cardioAIStorage(session.kind === 'hybrid' ? (session.trainingType || 'hybrid') : (session.trainingType || 'run/rodaje'), { customName: session.title });
    return {
        structure: { mode: 'free_text', ...storage.structure, description: session.details, notes: session.notes ?? '', blocks: [] },
        description: session.details,
        targetDistanceKm: session.kind === 'cardio' ? session.distanceKm ?? null : null,
        targetDurationMin: session.durationMin ?? null,
        coachNotes: session.notes ?? null,
        customName: storage.structure.sport === 'other' ? session.title : null,
    };
}

function todayKey() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Deporte del borrador (lo que dice su structure o, si no, las columnas antiguas). */
function draftSport(draft: CardioPlanDraft) {
    return resolveCardioSportAndType({
        structure: draft.structure,
        training_type: draft.trainingType ?? null,
        activity_type: draft.activityType ?? null,
    }).sport;
}

function sameZones(a: CardioPlanContextValue | null, b: unknown) {
    if (!a || !b || typeof b !== 'object') return false;
    const strip = (value: Record<string, unknown>) => {
        const { captured_at: _capturedAt, ...rest } = value;
        return JSON.stringify(rest);
    };
    return strip(a as unknown as Record<string, unknown>) === strip(b as Record<string, unknown>);
}

/**
 * Umbrales del atleta → contexto que se guarda con la sesión por pasos
 * (diseño §5.1). Si las zonas no han cambiado se conserva el guardado. Si no se
 * pueden leer, `undefined`: al editar se mantiene el de la fila.
 */
async function cardioContextFor(
    supabase: Awaited<ReturnType<typeof createClient>>,
    clientId: string,
    sport: string,
    stored?: unknown
): Promise<CardioPlanContextValue | null | undefined> {
    try {
        const { data, error } = await supabase.from('athlete_thresholds').select(CARDIO_THRESHOLD_COLUMNS).eq('client_id', clientId).maybeSingle();
        if (error) return undefined;
        const context = buildCardioPlanContext(data, { sport, today: todayKey() });
        return context && sameZones(context, stored) ? (stored as CardioPlanContextValue) : context;
    } catch {
        return undefined;
    }
}

function cardioPlanErrorMessage(error: unknown) {
    if (error instanceof CardioPlanError) {
        const issues = (error as CardioPlanError & { issues?: Array<{ where?: string; message: string }> }).issues ?? [];
        if (issues.length) return issues.map((issue) => (issue.where ? `${issue.where}: ${issue.message}` : issue.message)).join(' ');
    }
    return error instanceof Error && error.message ? error.message : 'Revisa la sesión antes de guardarla.';
}

const CARDIO_CONFLICT_MESSAGE = 'La sesión ha cambiado mientras la editabas. Ciérrala y vuelve a abrirla.';
const CARDIO_V2_LEGACY_MESSAGE = 'Esta sesión está hecha con el editor por pasos. Ábrela con el editor por pasos para cambiarla.';

function sameTimestamp(a: string | null | undefined, b: string | null | undefined) {
    if (!a || !b) return !a && !b;
    return a === b || Date.parse(a) === Date.parse(b);
}

/**
 * Umbrales del atleta para cada deporte, con una sola lectura. El editor elige
 * los del deporte que tenga en cada momento (vista previa, esqueletos y «Lo
 * verá así»). Null si no se pueden leer.
 */
export async function getCardioEditorContexts(clientId: string): Promise<Record<string, CardioPlanContextValue | null> | null> {
    try {
        const { supabase, coachId } = await requireActiveCoachId();
        const { data: client } = await supabase.from('clients').select('id').eq('id', clientId).eq('coach_id', coachId).maybeSingle();
        if (!client) return null;
        const { data, error } = await supabase.from('athlete_thresholds').select(CARDIO_THRESHOLD_COLUMNS).eq('client_id', clientId).maybeSingle();
        if (error) return null;
        const today = todayKey();
        return Object.fromEntries(CARDIO_SPORT_KEYS.map((sport) => [sport, buildCardioPlanContext(data, { sport, today })]));
    } catch {
        return null;
    }
}

function formatPlanningItems(items: UnifiedCalendarItem[]) {
    if (items.length === 0) return 'No hay entrenamientos registrados en la semana anterior.';

    return items
        .map((item) => {
            const status = item.is_completed ? 'completado' : 'programado/no completado';
            if (item.type === 'strength') {
                const title = item.training_days?.name || item.training_programs?.name || 'Sesión de fuerza';
                const focus = item.focus_label ? ` · foco ${item.focus_label}` : '';
                const count = item.exercise_count ? ` · ${item.exercise_count} ejercicios` : '';
                return `- ${item.date}: Fuerza · ${title}${focus}${count} · ${status}`;
            }

            const summary = item.summary_line ? ` · ${item.summary_line}` : '';
            const type = item.cardio_type ? ` · ${item.cardio_type}` : '';
            return `- ${item.date}: Cardio · ${item.name}${type}${summary} · ${status}`;
        })
        .join('\n');
}

async function getLatestReviewContext(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string) {
    const { data: checkins, error } = await supabase
        .from('checkins')
        .select('id, submitted_at, period_start, period_end, notes, training_adherence_pct, nutrition_adherence_pct, sleep_avg_h')
        .eq('client_id', clientId)
        .eq('type', 'checkin')
        .not('submitted_at', 'is', null)
        .order('submitted_at', { ascending: false })
        .limit(1);

    if (error || !checkins?.[0]) return 'Sin revisión reciente disponible.';

    const checkin = checkins[0] as any;
    const { data: review } = await supabase
        .from('reviews')
        .select('status, ai_summary, message_to_client')
        .eq('checkin_id', checkin.id)
        .maybeSingle();

    return [
        `Fecha: ${checkin.submitted_at ? String(checkin.submitted_at).split('T')[0] : 'desconocida'}`,
        `Periodo: ${checkin.period_start ?? '—'} -> ${checkin.period_end ?? '—'}`,
        checkin.training_adherence_pct != null ? `Adherencia entrenamiento: ${checkin.training_adherence_pct}%` : '',
        checkin.nutrition_adherence_pct != null ? `Adherencia nutrición: ${checkin.nutrition_adherence_pct}%` : '',
        checkin.sleep_avg_h != null ? `Sueño medio: ${checkin.sleep_avg_h}h` : '',
        checkin.notes ? `Notas del atleta: ${checkin.notes}` : '',
        review?.status ? `Estado interno revisión: ${review.status}` : '',
        review?.ai_summary ? `Resumen IA revisión: ${review.ai_summary}` : '',
        review?.message_to_client ? `Feedback enviado al cliente: ${review.message_to_client}` : '',
    ].filter(Boolean).join('\n') || 'Última revisión sin datos útiles.';
}

async function getUpcomingEventContext(
    supabase: Awaited<ReturnType<typeof createClient>>,
    clientId: string,
    coachId: string,
    weekStart: string,
    weekEnd: string
) {
    const horizon = parseLocalDate(weekStart);
    horizon.setDate(horizon.getDate() + 365);

    const { data, error } = await supabase
        .from('client_events')
        .select('title, event_date, event_type, priority, location, target, notes')
        .eq('client_id', clientId)
        .eq('coach_id', coachId)
        .eq('status', 'planned')
        .gte('event_date', weekStart)
        .lte('event_date', toLocalDateStr(horizon))
        .order('event_date', { ascending: true })
        .limit(8);

    if (error || !data) {
        if (error && error.code !== '42P01') {
            console.error('[planning-ai] Error loading client events:', error);
        }
        return [];
    }

    return buildPlanningEventContext({
        weekStart,
        weekEnd,
        events: data,
    });
}


/**
 * Avisa al atleta de que su semana ha cambiado (como mucho uno cada 12 h).
 * Una sesión ya pasada no cambia nada de lo que tiene por delante. Nunca bloquea.
 */
function notifyPlanningChanged(clientId: string | null | undefined, date?: string | null) {
    if (!clientId) return;
    if (date && date < toLocalDateStr(new Date())) return;
    void sendPlanUpdatedNotification(clientId, 'cardio').catch((error) => {
        console.warn('[planning] Aviso de cambio de planificación no enviado:', error);
    });
}

// ----------------------------------------------------------------------
// GET SCHEDULE
// ----------------------------------------------------------------------

// ----------------------------------------------------------------------
// GET SCHEDULE
// ----------------------------------------------------------------------

export async function getWeeklySchedule(
    clientId: string,
    startDate: Date,
    endDate: Date,
    anchorDate: Date = startDate
): Promise<{ success: boolean; data?: PlanningSnapshot; error?: string }> {
    const supabase = await createClient();

    try {
        const startStr = toLocalDateStr(startDate);
        const endStr = toLocalDateStr(endDate);

        const { data: programsArr, error: programError } = await supabase
            .from('training_programs')
            .select(`
                id,
                name,
                weeks,
                effective_from,
                training_days (
                    id,
                    name,
                    order_index,
                    default_weekday
                )
            `)
            .eq('client_id', clientId)
            .eq('status', 'active')
            .order('created_at', { ascending: false })
            .limit(10);

        const activeProgram = ((programsArr || []) as ActiveProgramRow[]).find((p) =>
            p.training_days?.some((d: any) => d.default_weekday != null)
        ) || null;

        const { data: realStrengthRows, error: realStrengthError } = await supabase
            .from('scheduled_strength_sessions')
            .select(`
                id,
                client_id,
                coach_id,
                program_id,
                day_id,
                scheduled_date,
                is_completed,
                created_at
            `)
            .eq('client_id', clientId)
            .gte('scheduled_date', startStr)
            .lte('scheduled_date', endStr);

        if (realStrengthError) throw new Error(realStrengthError.message);

        // Las pendientes de un programa ya archivado no se enseñan (días «extra» o duplicados
        // al cambiar de programa); las hechas sí, como historial.
        const sessionProgramIds = [...new Set(((realStrengthRows || []) as any[]).map((row) => row.program_id).filter(Boolean))];
        const { data: sessionProgramRows } = sessionProgramIds.length
            ? await supabase.from('training_programs').select('id, status').in('id', sessionProgramIds)
            : { data: [] as any[] };
        const realStrengthData = dropStalePendingSessions(
            (realStrengthRows || []) as any[],
            new Map(((sessionProgramRows || []) as any[]).map((row) => [row.id, row.status])),
        );

        const uniqueDayIds = new Set<string>();
        const uniqueProgramIds = new Set<string>();

        for (const day of activeProgram?.training_days || []) {
            uniqueDayIds.add(day.id);
            uniqueProgramIds.add(activeProgram!.id);
        }

        for (const session of (realStrengthData || []) as any[]) {
            uniqueDayIds.add(session.day_id);
            uniqueProgramIds.add(session.program_id);
        }

        const dayIds = Array.from(uniqueDayIds);
        const programIds = Array.from(uniqueProgramIds);

        const [{ data: daysData }, { data: programsData }, { data: exerciseRows }] = await Promise.all([
            dayIds.length > 0
                ? supabase.from('training_days').select('id, name, order_index, default_weekday').in('id', dayIds)
                : Promise.resolve({ data: [] as any[] }),
            programIds.length > 0
                ? supabase.from('training_programs').select('id, name, effective_from').in('id', programIds)
                : Promise.resolve({ data: [] as any[] }),
            dayIds.length > 0
                ? supabase.from('training_exercises').select('day_id, exercise_name').in('day_id', dayIds)
                : Promise.resolve({ data: [] as any[] }),
        ]);

        // Días que el coach ha quitado en una semana concreta (strength_day_week_skips).
        const skipRows = await loadStrengthSkips(supabase, clientId, programIds);
        const skipSet = buildSkipSet(skipRows);
        const skipIdByKey = new Map(skipRows.map((row) => [skipKey(row.program_id, row.day_id, row.week_index), row.id]));

        const daysMap = new Map((daysData || []).map((d: any) => [d.id, d]));
        const programsMap = new Map((programsData || []).map((p: any) => [p.id, p]));
        const exercisesByDayId = new Map<string, string[]>();
        for (const exercise of (exerciseRows || []) as any[]) {
            const list = exercisesByDayId.get(exercise.day_id) || [];
            if (exercise.exercise_name) list.push(exercise.exercise_name);
            exercisesByDayId.set(exercise.day_id, list);
        }

        const virtualStrengthItems: UnifiedCalendarItem[] = [];
        const totalWeeks = activeProgram?.weeks || 4;
        if (!programError && activeProgram && activeProgram.training_days) {
            for (const day of activeProgram.training_days) {
                if (!day.default_weekday) continue;

                for (let week = 0; week < totalWeeks; week++) {
                    const baseWeekDate = parseLocalDate(activeProgram.effective_from);
                    baseWeekDate.setDate(baseWeekDate.getDate() + (week * 7));
                    const monday = startOfLocalWeek(baseWeekDate);
                    const sessionDate = new Date(monday);
                    sessionDate.setDate(monday.getDate() + ((day.default_weekday || 1) - 1));
                    const sessionDateStr = toLocalDateStr(sessionDate);

                    if (sessionDateStr < startStr || sessionDateStr > endStr) continue;

                    const exerciseNames = exercisesByDayId.get(day.id) || [];
                    virtualStrengthItems.push({
                        type: 'strength',
                        id: `virtual-${activeProgram.id}-${day.id}-w${week}`,
                        client_id: clientId,
                        training_program_id: activeProgram.id,
                        training_day_id: day.id,
                        date: sessionDateStr,
                        is_completed: false,
                        created_at: new Date().toISOString(),
                        training_days: {
                            name: day.name,
                            order_index: day.order_index ?? undefined,
                        },
                        training_programs: {
                            name: activeProgram.name,
                        },
                        exercise_count: exerciseNames.length,
                        focus_label: deriveStrengthFocus(day.name, exerciseNames),
                        source_kind: 'program_auto',
                        source_label: 'Programa',
                        week_index: week + 1,
                        is_program_auto: true,
                        is_skipped: isDaySkipped(skipSet, activeProgram.id, day.id, week + 1),
                        skip_id: skipIdByKey.get(skipKey(activeProgram.id, day.id, week + 1)) ?? null,
                    });
                }
            }
        }

        const realStrengthItems: UnifiedCalendarItem[] = ((realStrengthData || []) as any[]).map((session) => {
            const dayInfo = daysMap.get(session.day_id);
            const programInfo = programsMap.get(session.program_id);
            const exerciseNames = exercisesByDayId.get(session.day_id) || [];
            const sessionWeekStart = mondayOfDate(session.scheduled_date);
            // Solo sustituye al día de plantilla de su misma semana.
            const replacedVirtual = virtualStrengthItems.some((virtualItem) => (
                virtualItem.type === 'strength' &&
                virtualItem.training_day_id === session.day_id &&
                mondayOfDate(virtualItem.date) === sessionWeekStart
            ));
            // La semana sale del programa de la propia sesión (puede no ser el activo).
            const sessionWeek = programWeekOfDate(programInfo?.effective_from, session.scheduled_date);
            const skipped = !session.is_completed && isDaySkipped(skipSet, session.program_id, session.day_id, sessionWeek);

            return {
                type: 'strength',
                id: session.id,
                client_id: session.client_id,
                training_program_id: session.program_id,
                training_day_id: session.day_id,
                date: session.scheduled_date,
                is_completed: session.is_completed,
                created_at: session.created_at,
                training_days: dayInfo
                    ? { name: dayInfo.name, order_index: dayInfo.order_index ?? undefined }
                    : { name: 'Día' },
                training_programs: programInfo ? { name: programInfo.name } : { name: 'Programa' },
                exercise_count: exerciseNames.length,
                focus_label: deriveStrengthFocus(dayInfo?.name, exerciseNames),
                source_kind: replacedVirtual ? 'adjusted' : 'manual',
                source_label: replacedVirtual ? 'Ajustada' : 'Manual',
                week_index: sessionWeek ?? (activeProgram?.effective_from
                    ? getProgramWeekForDate(parseLocalDate(session.scheduled_date), activeProgram.effective_from, totalWeeks)
                    : null),
                is_program_auto: replacedVirtual,
                is_skipped: skipped,
                skip_id: skipped && sessionWeek ? skipIdByKey.get(skipKey(session.program_id, session.day_id, sessionWeek)) ?? null : null,
            };
        });

        // Una sesión guardada oculta el día de plantilla de su misma semana (no de todo el rango:
        // en la vista de mes, mover un día no debe borrarlo de las demás semanas).
        const realDayWeeks = new Set(
            realStrengthItems
                .filter((item) => item.type === 'strength')
                .map((item) => `${item.training_day_id}:${mondayOfDate(item.date)}`)
        );
        const dedupedVirtual = virtualStrengthItems.filter(
            (item) => item.type === 'strength' && !realDayWeeks.has(`${item.training_day_id}:${mondayOfDate(item.date)}`)
        );
        const combinedStrength = [...dedupedVirtual, ...realStrengthItems];
        // Los quitados por el coach van aparte: no cuentan como sesión en ningún resumen.
        const skippedStrength = combinedStrength.filter((item) => item.type === 'strength' && item.is_skipped);
        const allStrengthItems = combinedStrength.filter((item) => !(item.type === 'strength' && item.is_skipped));

        const { data: cardioData, error: cardioError } = await supabase
            .from('cardio_sessions')
            .select(`${CARDIO_PLAN_SELECT}, client_id, coach_id, is_completed, created_at`)
            .eq('client_id', clientId)
            .gte('scheduled_date', startStr)
            .lte('scheduled_date', endStr);

        if (cardioError) throw new Error(cardioError.message);

        // La misma fila que lee el atleta (cardioPlanInput): la tarjeta del coach
        // sale de la misma vista que la suya (diseño §5.1).
        const cardioItems: UnifiedCalendarItem[] = (cardioData || []).map((c: any) => toCoachCardioItem(c));

        const allItems = [...allStrengthItems, ...cardioItems].sort((a, b) =>
            a.date.localeCompare(b.date) || a.type.localeCompare(b.type)
        );

        let notesEnabled = true;
        let planningNotes: PlanningNote[] = [];

        const { data: noteRows, error: noteError } = await supabase
            .from('calendar_notes')
            .select('id, note_date, kind, content')
            .eq('client_id', clientId)
            .gte('note_date', startStr)
            .lte('note_date', endStr)
            .order('note_date', { ascending: true });

        if (noteError) {
            notesEnabled = false;
        } else {
            planningNotes = ((noteRows || []) as CalendarNoteRow[]).map((note) => ({
                id: note.id,
                date: note.note_date,
                kind: note.kind,
                content: note.content,
            }));
        }

        const notesByDate = new Map<string, PlanningNote[]>();
        for (const note of planningNotes) {
            const list = notesByDate.get(note.date) || [];
            list.push(note);
            notesByDate.set(note.date, list);
        }

        const itemsByDate = new Map<string, UnifiedCalendarItem[]>();
        for (const item of allItems) {
            const list = itemsByDate.get(item.date) || [];
            list.push(item);
            itemsByDate.set(item.date, list);
        }

        const dayContexts = eachDateBetween(startDate, endDate).map((date) => {
            const dateStr = toLocalDateStr(date);
            const dayItems = itemsByDate.get(dateStr) || [];
            const dayNotes = notesByDate.get(dateStr) || [];
            const state: PlanningDayState = dayItems.length > 0 ? 'scheduled' : 'empty';

            return {
                date: dateStr,
                state,
                noteCount: dayNotes.length,
                notes: dayNotes,
            };
        });

        const anchorWeek = activeProgram?.effective_from
            ? getProgramWeekForDate(anchorDate, activeProgram.effective_from, totalWeeks)
            : null;
        const plannedRestDays = 0;
        const emptyDays = dayContexts.filter((day) => day.state === 'empty').length;
        const strengthSessions = allItems.filter((item) => item.type === 'strength').length;
        const cardioSessions = allItems.filter((item) => item.type === 'cardio').length;

        return {
            success: true,
            data: {
                items: allItems,
                overview: {
                    programId: activeProgram?.id || null,
                    programName: activeProgram?.name || null,
                    currentWeek: anchorWeek,
                    totalWeeks: activeProgram ? totalWeeks : null,
                    phaseLabel: derivePhaseLabel(anchorWeek, activeProgram ? totalWeeks : null),
                    weeklyObjective: deriveWeeklyObjective(strengthSessions, cardioSessions),
                    strengthSessions,
                    cardioSessions,
                    plannedRestDays,
                    emptyDays,
                },
                dayContexts,
                notesEnabled,
                skippedStrength,
            },
        };

    } catch (error: any) {
        console.error('[getWeeklySchedule] Error:', error);
        return { success: false, error: error.message };
    }
}

type GenerateWeeklyPlanningAIInput = {
    clientId: string;
    coachId: string;
    weekStart: string;
    prompt: string;
}

export async function generateWeeklyPlanningAIAction({
    clientId,
    coachId,
    weekStart,
    prompt,
}: GenerateWeeklyPlanningAIInput) {
    try {
        await requireAIClient(clientId, coachId);
        dateSchema.parse(weekStart);
        const trimmedPrompt = prompt.trim();
        if (!trimmedPrompt || trimmedPrompt.length > 6000) {
            return { success: false, error: 'Escribe una instrucción para generar la planificación semanal.' };
        }

        const weekStartDate = parseLocalDate(weekStart);
        const weekEndDate = getWeekEndFromStart(weekStart);
        const weekEnd = toLocalDateStr(weekEndDate);

        const scheduleResult = await getWeeklySchedule(clientId, weekStartDate, weekEndDate, weekStartDate);
        if (!scheduleResult.success || !scheduleResult.data) {
            return { success: false, error: scheduleResult.error || 'No se pudo cargar la semana visible.' };
        }

        const previousWeekStartDate = new Date(weekStartDate);
        previousWeekStartDate.setDate(previousWeekStartDate.getDate() - 7);
        const previousWeekEndDate = getWeekEndFromStart(toLocalDateStr(previousWeekStartDate));
        const supabase = await createClient();

        const [
            athleteProfileContext,
            latestReviewContext,
            previousWeekResult,
            upcomingEventsContext,
        ] = await Promise.all([
            getAthleteProfileContextForCoach(coachId, clientId),
            getLatestReviewContext(supabase, clientId),
            getWeeklySchedule(clientId, previousWeekStartDate, previousWeekEndDate, previousWeekStartDate),
            getUpcomingEventContext(supabase, clientId, coachId, weekStart, weekEnd),
        ]);

        return await generateWeeklyPlanningProposal({
            coachId,
            clientId,
            weekStart,
            weekEnd,
            prompt: trimmedPrompt,
            items: scheduleResult.data.items,
            athleteProfileContext,
            latestReviewContext,
            previousWeekTrainingContext: previousWeekResult.success && previousWeekResult.data
                ? formatPlanningItems(previousWeekResult.data.items)
                : 'No se pudo cargar la semana anterior.',
            upcomingEventsContext,
            overview: scheduleResult.data.overview,
        });
    } catch (error: any) {
        return { success: false, error: error.message || 'No se pudo generar la planificación con IA.' };
    }
}

type ApplyWeeklyPlanningAIInput = {
    clientId: string;
    coachId: string;
    weekStart: string;
    proposal: WeeklyPlanningAIProposal;
}

export async function applyWeeklyPlanningAIAction({
    clientId,
    coachId,
    weekStart,
    proposal,
}: ApplyWeeklyPlanningAIInput) {
    try {
        await requireAIClient(clientId, coachId);
        dateSchema.parse(weekStart);
        const weekStartDate = parseLocalDate(weekStart);
        const weekEndDate = getWeekEndFromStart(weekStart);
        if (!Array.isArray(proposal.days) || proposal.days.length !== 7 || new Set(proposal.days.map(day => day.date)).size !== 7 || proposal.days.some(day => {
            return !dateSchema.safeParse(day.date).success || day.date < weekStart || day.date > toLocalDateStr(weekEndDate) || day.newSessions.length > 2;
        })) return { success: false, error: 'La propuesta debe contener exactamente los siete días de esta semana.' };

        const scheduleResult = await getWeeklySchedule(clientId, weekStartDate, weekEndDate, weekStartDate);
        if (!scheduleResult.success || !scheduleResult.data) {
            return { success: false, error: scheduleResult.error || 'No se pudo recargar la semana antes de aplicar la propuesta.' };
        }

        const strengthItems = scheduleResult.data.items.filter(
            (item): item is Extract<UnifiedCalendarItem, { type: 'strength' }> => item.type === 'strength'
        );

        const strengthByRef = new Map(
            strengthItems.map((item) => [
                item.id.startsWith('virtual-') ? `virtual:${item.training_day_id}` : `scheduled:${item.id}`,
                item,
            ])
        );

        const handledStrength = new Set<string>();
        let movedStrength = 0;
        let createdCardio = 0;
        let createdHybrid = 0;

        for (const day of proposal.days) {
            for (const assignment of day.strengthAssignments) {
                if (handledStrength.has(assignment.ref)) continue;
                handledStrength.add(assignment.ref);

                const current = strengthByRef.get(assignment.ref);
                if (!current) continue;
                if (current.is_completed) continue;
                if (current.date === day.date) continue;

                if (current.id.startsWith('virtual-')) {
                    const programId = current.training_program_id;
                    const dayId = current.training_day_id;

                    if (!programId || !dayId) {
                        return { success: false, error: `No se pudo mover la sesión de fuerza ${assignment.title}.` };
                    }

                    const materializeResult = await materializeVirtualSession(clientId, programId, dayId, day.date);
                    if (!materializeResult.success) {
                        return { success: false, error: materializeResult.error || `No se pudo mover la fuerza a ${day.date}.` };
                    }
                } else {
                    const moveResult = await moveSession(current.id, 'strength', day.date);
                    if (!moveResult.success) {
                        return { success: false, error: moveResult.error || `No se pudo mover la fuerza a ${day.date}.` };
                    }
                }

                movedStrength += 1;
            }

            for (const session of day.newSessions) {
                const createResult = await scheduleCardioSession({
                    clientId,
                    coachId,
                    date: day.date,
                    name: session.title,
                    draft: buildCardioDraftForPlanning({
                        kind: session.kind,
                        title: session.title,
                        details: session.details,
                        notes: session.notes,
                        trainingType: session.kind === 'cardio' ? session.trainingType : session.sessionType ? `hybrid/${session.sessionType}` : 'hybrid',
                        distanceKm: session.kind === 'cardio' ? session.distanceKm : null,
                        durationMin: session.durationMin,
                    }),
                });

                if (!createResult.success) {
                    return { success: false, error: createResult.error || `No se pudo crear la sesión del ${day.date}.` };
                }

                if (session.kind === 'hybrid') createdHybrid += 1;
                else createdCardio += 1;
            }
        }

        if (movedStrength + createdCardio + createdHybrid > 0) {
            notifyPlanningChanged(clientId, toLocalDateStr(weekEndDate));
        }

        return {
            success: true,
            counts: {
                movedStrength,
                createdCardio,
                createdHybrid,
            },
        };
    } catch (error: any) {
        return { success: false, error: error.message || 'No se pudo aplicar la planificación con IA.' };
    }
}

// ----------------------------------------------------------------------
// SCHEDULE STRENGTH
// ----------------------------------------------------------------------

type ScheduleStrengthInput = {
    clientId: string;
    programId: string;
    dayId: string;
    date: string; // YYYY-MM-DD
}

export async function scheduleStrengthSession({ clientId, programId, dayId, date }: ScheduleStrengthInput) {
    // Validate coach has active membership
    const { supabase } = await requireActiveCoachId();

    try {
        const dateStr = date;

        // Resolve coach_id from clients table (required NOT NULL field)
        const { data: clientData, error: clientError } = await supabase
            .from('clients')
            .select('coach_id')
            .eq('id', clientId)
            .single();

        if (clientError || !clientData?.coach_id) {
            throw new Error('No se pudo verificar el entrenador del cliente');
        }

        console.log('[scheduleStrengthSession] Resolved coach_id:', clientData.coach_id, 'for client:', clientId);

        const payload = {
            client_id: clientId,
            coach_id: clientData.coach_id,
            program_id: programId,
            day_id: dayId,
            scheduled_date: dateStr,
            is_completed: false
        };

        console.log('[scheduleStrengthSession] INSERT payload:', JSON.stringify(payload));

        const { error } = await supabase
            .from('scheduled_strength_sessions')
            .insert(payload);

        if (error) {
            console.error('[scheduleStrengthSession] INSERT ERROR:', error.code, error.message, error.details, error.hint);
            throw new Error(error.message);
        }

        console.log('[scheduleStrengthSession] INSERT SUCCESS');
        notifyPlanningChanged(clientId, date);
        return { success: true };

    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

// ----------------------------------------------------------------------
// SCHEDULE CARDIO
// ----------------------------------------------------------------------

type ScheduleCardioInput = {
    clientId: string;
    coachId: string;
    date: string; // YYYY-MM-DD
    name: string;
    /** Borrador del editor (por pasos, bloques o texto), listo para `prepareCardioPlan`. */
    draft: CardioPlanDraft;
}

export async function scheduleCardioSession({ clientId, coachId, date, name, draft }: ScheduleCardioInput): Promise<{ success: boolean; id?: string; error?: string; warnings?: string[] }> {
    // Validate coach has active membership
    const { supabase } = await requireActiveCoachId(coachId);

    try {
        // Resolve coach_id from clients table
        // clients.coach_id → coaches.id (same FK target as cardio_sessions.coach_id after migration fix)
        const { data: clientData, error: clientError } = await supabase
            .from('clients')
            .select('coach_id')
            .eq('id', clientId)
            .eq('coach_id', coachId)
            .single();

        if (clientError || !clientData?.coach_id) {
            throw new Error('No se pudo verificar el entrenador del cliente');
        }

        // Por pasos: el contexto de umbrales del atleta se guarda con la sesión
        const context = isCardioDraftV2(draft?.structure) ? await cardioContextFor(supabase, clientId, draftSport(draft)) : undefined;
        let prepared;
        try {
            prepared = prepareCardioPlan(draft, { context: context ?? null });
        } catch (error) {
            return { success: false, error: cardioPlanErrorMessage(error) };
        }
        const notes = typeof draft.coachNotes === 'string' ? draft.coachNotes.trim() || null : null;
        const columns = prepared.columns;

        const { data: created, error } = await supabase
            .from('cardio_sessions')
            .insert({
                client_id: clientId,
                coach_id: clientData.coach_id,
                scheduled_date: date,
                date,
                name: name || 'Cardio',
                activity_type: columns.activity_type,
                training_type: columns.training_type,
                description: columns.description,
                notes,
                coach_notes: notes,
                structure: columns.structure,
                planned_structure: columns.planned_structure,
                is_completed: false,
                target_distance_km: columns.target_distance_km,
                target_duration_min: columns.target_duration_min,
                target_pace: columns.target_pace,
            })
            .select('id')
            .single();

        if (error) throw new Error(error.message);
        notifyPlanningChanged(clientId, date);
        return { success: true, id: created?.id, warnings: prepared.warnings };

    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

// ----------------------------------------------------------------------
// GET ACTIVE PROGRAM
// ----------------------------------------------------------------------

export async function getActiveProgram(clientId: string) {
    const supabase = await createClient();

    try {
        // Fetch the most recent active program
        const { data, error } = await supabase
            .from('training_programs')
            .select(`
                id,
                name,
                training_days (
                    id,
                    name,
                    order_index
                )
            `)
            .eq('client_id', clientId)
            .eq('status', 'active')
            .order('created_at', { ascending: false })
            .limit(1);

        if (error) {
            throw new Error(error.message);
        }

        const program = (data && data.length > 0) ? data[0] : null;

        if (!program) {
            return { success: true, data: null };
        }

        // Sort days by order_index
        if (program && program.training_days) {
            program.training_days.sort((a: any, b: any) => (a.order_index || 0) - (b.order_index || 0));
        }

        return { success: true, data: program };

    } catch (error: any) {
        console.error('Error fetching active program:', error);
        return { success: false, error: error.message };
    }
}

// ----------------------------------------------------------------------
// DELETE CARDIO SESSION
// ----------------------------------------------------------------------

const CARDIO_RECORD_FIELDS = 'id, client_id, scheduled_date, name, is_completed, performed_date, actual_distance_km, actual_duration_min, actual_avg_pace, avg_heart_rate, max_heart_rate, rpe, feedback_notes, strava_activity_id';

/** Lo que el atleta ha registrado en una sesión de cardio, para el aviso de «Eliminar» (NXT-149). */
export async function getCardioRemovalInfo(sessionId: string): Promise<
    { success: true; session: Parameters<typeof cardioHasRecords>[0] } | { success: false; error: string }
> {
    const supabase = await createClient();
    const { data, error } = await supabase.from('cardio_sessions').select(CARDIO_RECORD_FIELDS).eq('id', sessionId).maybeSingle();
    if (error || !data) return { success: false, error: 'No se ha encontrado la sesión.' };
    return { success: true, session: data };
}

/**
 * Eliminar una sesión de cardio (NXT-149). Si el atleta aún no la ha hecho se borra
 * como antes. Si ya tiene datos suyos (hecha, km, RPE, comentario, Strava) va a la
 * papelera: la base guarda la sesión entera y la borra en la misma transacción; se
 * recupera con restoreCardioSession.
 */
export async function deleteCardioSession(sessionId: string): Promise<
    { success: true; mode: 'delete' } | { success: true; mode: 'trash'; trashId: string } | { success: false; error: string }
> {
    const supabase = await createClient();

    try {
        const { data: session, error: readError } = await supabase
            .from('cardio_sessions')
            .select(CARDIO_RECORD_FIELDS)
            .eq('id', sessionId)
            .maybeSingle();
        if (readError) throw new Error(readError.message);
        if (!session) return { success: false, error: 'No se ha encontrado la sesión.' };

        const trash = async () => {
            const { data: trashId, error } = await supabase.rpc('nexttrain_trash_cardio_session', { p_session_id: sessionId });
            if (error || !trashId) throw new Error(error?.message ?? 'No se ha podido eliminar la sesión.');
            notifyPlanningChanged(session.client_id, session.scheduled_date);
            return { success: true as const, mode: 'trash' as const, trashId: String(trashId) };
        };

        if (cardioHasRecords(session)) return await trash();

        const { data: deleted, error } = await supabase
            .from('cardio_sessions')
            .delete()
            .eq('id', sessionId)
            .select('client_id, scheduled_date');

        if (error) {
            // Si entretanto el atleta la ha registrado, la base no deja borrarla: a la papelera.
            if (/papelera/i.test(error.message)) return await trash();
            console.error('Error deleting cardio session:', error);
            throw new Error(error.message);
        }
        if (!deleted || deleted.length === 0) return { success: false, error: 'No se ha podido eliminar la sesión.' };

        for (const row of deleted) notifyPlanningChanged(row.client_id, row.scheduled_date);
        return { success: true, mode: 'delete' };

    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

/** Deshace el borrado de una sesión de cardio que fue a la papelera (NXT-149). */
export async function restoreCardioSession(trashId: string): Promise<{ success: boolean; error?: string }> {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('nexttrain_restore_deleted_record', { p_trash_id: trashId });
    if (error) return { success: false, error: error.message };
    const restored = data as { record_id?: string } | null;
    if (restored?.record_id) {
        const { data: session } = await supabase.from('cardio_sessions').select('client_id, scheduled_date').eq('id', restored.record_id).maybeSingle();
        if (session) notifyPlanningChanged(session.client_id, session.scheduled_date);
    }
    return { success: true };
}

// ----------------------------------------------------------------------
// UPDATE CARDIO SESSION
// ----------------------------------------------------------------------

export async function updateCardioSession({
    id,
    name,
    draft,
    expectedUpdatedAt,
}: {
    id: string;
    name: string;
    /** Borrador del editor (por pasos, bloques o texto), listo para `prepareCardioPlan`. */
    draft: CardioPlanDraft;
    /** `updated_at` de la sesión al abrir el editor: si ha cambiado entre medias no se guarda. */
    expectedUpdatedAt?: string | null;
}): Promise<{ success: boolean; error?: string; conflict?: boolean; warnings?: string[] }> {
    const supabase = await createClient();

    try {
        const { data, error: readError } = await supabase.from('cardio_sessions')
            .select(`${CARDIO_PLAN_SELECT}, coach_id, client_id`).eq('id', id).single();
        // CARDIO_PLAN_SELECT es un texto de JS: Supabase no puede deducir el tipo de la fila
        const existing = data as Record<string, any> | null;
        if (readError || !existing) throw new Error('Sesión de cardio no encontrada.');
        await requireActiveCoachId(existing.coach_id);
        if (expectedUpdatedAt !== undefined && !sameTimestamp(existing.updated_at, expectedUpdatedAt)) {
            return { success: false, conflict: true, error: CARDIO_CONFLICT_MESSAGE };
        }
        // El editor anterior no rehace una sesión por pasos desde la copia antigua
        const draftIsV2 = isCardioDraftV2(draft?.structure);
        if (!draftIsV2 && (isCardioPlanV2(existing.structure) || isCardioPlanV2(existing.planned_structure)) && draft?.structure?.mode !== 'free_text') {
            return { success: false, error: CARDIO_V2_LEGACY_MESSAGE };
        }

        const context = draftIsV2 ? await cardioContextFor(supabase, existing.client_id, draftSport(draft), (existing.structure as any)?.context) : undefined;
        let prepared;
        try {
            // Fusión por id con lo guardado: se conservan las claves que el editor no conoce (aiPlan…)
            prepared = prepareCardioPlan(draft, { previous: existing, context });
        } catch (error) {
            return { success: false, error: cardioPlanErrorMessage(error) };
        }
        const notes = typeof draft.coachNotes === 'string' ? draft.coachNotes.trim() || null : null;
        const columns = prepared.columns;
        const payload = {
            name,
            activity_type: columns.activity_type,
            training_type: columns.training_type,
            description: columns.description,
            structure: columns.structure,
            planned_structure: columns.planned_structure,
            notes,
            coach_notes: notes,
            target_distance_km: columns.target_distance_km,
            target_duration_min: columns.target_duration_min,
            target_pace: columns.target_pace,
            updated_at: new Date().toISOString(),
        };

        let query = supabase
            .from('cardio_sessions')
            .update(payload)
            .eq('id', id).eq('coach_id', existing.coach_id).eq('client_id', existing.client_id);
        query = existing.updated_at ? query.eq('updated_at', existing.updated_at) : query.is('updated_at', null);
        const { data: saved, error } = await query.select('id');

        if (error) {
            console.error('Error updating cardio session:', error);
            throw new Error(error.message);
        }
        if (!saved || saved.length === 0) return { success: false, conflict: true, error: CARDIO_CONFLICT_MESSAGE };

        notifyPlanningChanged(existing.client_id, existing.scheduled_date);
        return { success: true, warnings: prepared.warnings };

    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

// ----------------------------------------------------------------------
// MOVE SESSION (Drag & Drop)
// ----------------------------------------------------------------------

export async function moveSession(
    sessionId: string,
    type: 'cardio' | 'strength',
    newDate: string // YYYY-MM-DD
): Promise<{ success: boolean; error?: string }> {
    const supabase = await createClient();

    try {
        const table = type === 'cardio' ? 'cardio_sessions' : 'scheduled_strength_sessions';
        const dateColumn = 'scheduled_date';

        const { data: moved, error } = await supabase
            .from(table)
            .update({ [dateColumn]: newDate, ...(type === 'cardio' ? { date: newDate, updated_at: new Date().toISOString() } : {}) })
            .eq('id', sessionId)
            .select('client_id');

        if (error) {
            console.error(`[moveSession] Error updating ${table}:`, error.message);
            throw new Error(error.message);
        }

        for (const row of moved ?? []) notifyPlanningChanged(row.client_id, newDate);
        return { success: true };
    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

// ----------------------------------------------------------------------
// DELETE STRENGTH SESSION
// ----------------------------------------------------------------------

export async function deleteStrengthSession(
    sessionId: string
): Promise<{ success: boolean; error?: string }> {
    const supabase = await createClient();

    try {
        const { error } = await supabase
            .from('scheduled_strength_sessions')
            .delete()
            .eq('id', sessionId);

        if (error) {
            console.error('[deleteStrengthSession] Error:', error.message);
            throw new Error(error.message);
        }

        return { success: true };
    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

// ----------------------------------------------------------------------
// DUPLICATE STRENGTH SESSION
// ----------------------------------------------------------------------

export async function duplicateStrengthSession(
    sessionId: string
): Promise<{ success: boolean; newId?: string; error?: string }> {
    const supabase = await createClient();

    try {
        // 1. Read original
        const { data: original, error: readError } = await supabase
            .from('scheduled_strength_sessions')
            .select('*')
            .eq('id', sessionId)
            .single();

        if (readError || !original) {
            throw new Error('Sesión de fuerza no encontrada');
        }

        // 2. Insert clone (same date, same program/day, not completed)
        const { data: clone, error: insertError } = await supabase
            .from('scheduled_strength_sessions')
            .insert({
                client_id: original.client_id,
                coach_id: original.coach_id,
                program_id: original.program_id,
                day_id: original.day_id,
                scheduled_date: original.scheduled_date, // keep exact date string
                is_completed: false,
            })
            .select('id')
            .single();

        if (insertError) {
            console.error('[duplicateStrengthSession] Error:', insertError.message);
            throw new Error(insertError.message);
        }

        return { success: true, newId: clone?.id };
    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

// ----------------------------------------------------------------------
// DUPLICATE CARDIO SESSION
// ----------------------------------------------------------------------

export async function duplicateCardioSession(
    sessionId: string
): Promise<{ success: boolean; newId?: string; error?: string }> {
    const supabase = await createClient();

    try {
        // 1. Read original
        const { data: original, error: readError } = await supabase
            .from('cardio_sessions')
            .select('*')
            .eq('id', sessionId)
            .single();

        if (readError || !original) {
            throw new Error('Sesión de cardio no encontrada');
        }

        // 2. Insert clone with "(copia)" suffix
        const { data: clone, error: insertError } = await supabase
            .from('cardio_sessions')
            .insert({
                client_id: original.client_id,
                coach_id: original.coach_id,
                scheduled_date: original.scheduled_date, // keep exact date string
                name: `${original.name || 'Cardio'} (copia)`,
                // Deporte, tipo y notas como la original (sin esto la copia salía como carrera)
                activity_type: original.activity_type,
                training_type: original.training_type,
                description: original.description,
                notes: original.notes,
                coach_notes: original.coach_notes,
                structure: original.structure,
                planned_structure: original.planned_structure ?? null,
                is_completed: false,
                target_distance_km: original.target_distance_km,
                target_duration_min: original.target_duration_min,
                target_pace: original.target_pace,
            })
            .select('id')
            .single();

        if (insertError) {
            console.error('[duplicateCardioSession] Error:', insertError.message);
            throw new Error(insertError.message);
        }

        return { success: true, newId: clone?.id };
    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

// ----------------------------------------------------------------------
// MATERIALIZE VIRTUAL SESSION (drag of auto session)
// ----------------------------------------------------------------------

export async function materializeVirtualSession(
    clientId: string,
    programId: string,
    dayId: string,
    scheduledDate: string // YYYY-MM-DD
): Promise<{ success: boolean; error?: string }> {
    // Validate coach has active membership
    const { supabase } = await requireActiveCoachId();

    try {
        // Resolve coach_id from clients table
        const { data: clientData, error: clientError } = await supabase
            .from('clients')
            .select('coach_id')
            .eq('id', clientId)
            .single();

        if (clientError || !clientData?.coach_id) {
            throw new Error('No se pudo verificar el entrenador del cliente');
        }

        const { error } = await supabase
            .from('scheduled_strength_sessions')
            .insert({
                client_id: clientId,
                coach_id: clientData.coach_id,
                program_id: programId,
                day_id: dayId,
                scheduled_date: scheduledDate,
                is_completed: false,
            });

        if (error) {
            console.error('[materializeVirtualSession] INSERT Error:', error.message);
            throw new Error(error.message);
        }

        return { success: true };
    } catch (error: any) {
        return { success: false, error: error.message };
    }
}
