import { z } from 'npm:zod@4.3.6'
import { buildWeekPlan, describeWeekChanges } from '../../../src/lib/training/week-planning.js'
import { cardioDiscipline, speedKmh, speedFromPaceSeconds, usesSpeed } from '../../../src/lib/cardio/discipline.js'
import { CARDIO_PLAN_SELECT } from '../../../src/lib/cardio/plan-model.js'
import { cardioListItem } from './cardio-plan.js'
import { eventWithResult } from '../../../src/lib/events/result.js'
import { findStrengthSession, groupStrengthResults, programProgress, programTransitions, setEvidence } from './strength-progress.js'
import { programDayDate } from '../../../src/lib/training/strength-week-skips.js'
import { strengthBlocks, supersetOutput } from './strength-blocks.ts'
import { loadSkippedDays } from './strength-skips.ts'
import {
  addDays,
  allRows,
  createToolRunner,
  day,
  type Db,
  defaultHelpers,
  inBatches,
  isoDate as dateSchema,
  readOnlyAnnotations as annotations,
  type Row,
  rows,
  type ToolHelpers,
} from './shared.ts'

/**
 * Disciplina y su métrica: en bici velocidad (km/h) y sin ritmo por km, que
 * llevaba a leer una salida en bici como carrera (p. ej. «2:34/km»).
 */
function intensity(discipline: string, distanceKm: number | null, durationMin: number | null, pace: string | null, paceSeconds: number | null) {
  if (usesSpeed(discipline)) {
    const speed = speedKmh(distanceKm, durationMin) ?? speedFromPaceSeconds(paceSeconds)
    return { discipline, speed_kmh: speed === null ? null : rounded(speed, 1), pace: null, pace_seconds_per_km: null }
  }
  return { discipline, pace: pace ?? null, pace_seconds_per_km: paceSeconds }
}

type Server = any

const clientIdSchema = z.string().uuid()
const coachIdSchema = z.string().uuid().optional().describe('Indícalo si tienes acceso a varios espacios de entrenamiento.')
const resultFormat = z.enum(['grouped', 'flat']).default('grouped').describe(
  'grouped (por defecto) agrupa las series por sesión y ejercicio sin repetir sus datos y omite los campos nulos de cada serie; flat devuelve una fila por serie, como antes.',
)

/** Series hechas en sala en el rango, de sesiones hechas. Es un añadido: sin ellas, sigue lo online. */
async function studioSets(db: Db, clientId: string, range: { from_date: string; end_exclusive: string }) {
  try {
    const { data, error } = await db.from('v_strength_set_facts')
      .select('catalog_exercise_id, exercise_name, set_index, performed_at, load_kg, reps, time_seconds, rir, rpe')
      .eq('client_id', clientId)
      .eq('source', 'studio')
      .gte('performed_at', `${range.from_date}T00:00:00Z`)
      .lt('performed_at', range.end_exclusive)
      .order('performed_at')
      .limit(500)
    return error ? [] : data ?? []
  } catch {
    return []
  }
}

// Página de resultados en el formato pedido. La paginación cuenta series en ambos formatos.
function strengthResultPage(page: Row[], format: 'grouped' | 'flat') {
  return format === 'flat'
    ? { format, results: page }
    : { format, workouts: groupStrengthResults(page), result_count: page.length }
}

const historyDates = {
  from_date: dateSchema.optional(),
  to_date: dateSchema.optional(),
}

function dateRange(today: string, from?: string, to?: string, defaultDays = 90, maxDays = 730) {
  const end = to ?? today
  const start = from ?? addDays(end, 1 - defaultDays)
  const length = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000)
  if (length < 0 || length > maxDays) throw new Error(`El rango debe estar ordenado y no superar ${maxDays} días.`)
  return { from_date: start, to_date: end, end_exclusive: `${addDays(end, 1)}T00:00:00Z` }
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const result = Number(value)
  return Number.isFinite(result) ? result : null
}

function rounded(value: number, decimals = 2) {
  return Number(value.toFixed(decimals))
}

function object(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
}

function fieldLabels(schema: unknown): Map<string, string> {
  const labels = new Map<string, string>()
  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit)
    if (!value || typeof value !== 'object') return
    const item = value as Row
    if (typeof item.id === 'string' && typeof item.label === 'string') labels.set(item.id, item.label)
    for (const nested of Object.values(item)) if (nested && typeof nested === 'object') visit(nested)
  }
  visit(schema)
  return labels
}

function lapSummary(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.slice(0, 80).map((lap, index) => {
    const item = object(lap)
    return {
      lap: num(item.lap_index) ?? index + 1,
      distance_km: num(item.distance) === null ? null : rounded(Number(item.distance) / 1000, 3),
      moving_time_s: num(item.moving_time),
      elapsed_time_s: num(item.elapsed_time),
      avg_heart_rate: num(item.average_heartrate),
      max_heart_rate: num(item.max_heartrate),
      elevation_gain_m: num(item.total_elevation_gain),
      average_speed_mps: num(item.average_speed),
    }
  })
}

function eventDistance(event: Row) {
  // La tabla no tiene distancia estructurada. Extraemos solo una cantidad explícita.
  const match = `${event.title ?? ''} ${event.target ?? ''} ${event.notes ?? ''}`.match(/\b(\d+(?:[.,]\d+)?)\s*(km|kil[oó]metros|m)\b/i)
  if (!match) return null
  const value = Number(match[1].replace(',', '.'))
  return match[2].toLowerCase() === 'm' ? rounded(value / 1000, 3) : value
}

function mondayOf(value: string) {
  const date = new Date(`${value}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return day(date)
}

function scheduledSetDate(program: Row | undefined, trainingDay: Row | undefined, weekIndex: number | null) {
  if (!program?.effective_from || !trainingDay?.default_weekday || !weekIndex || weekIndex < 1) return null
  return addDays(mondayOf(program.effective_from), (weekIndex - 1) * 7 + trainingDay.default_weekday - 1)
}

async function strengthContext(db: Db, coachId: string, clientId: string, programId?: string, programOffset = 0, programLimit = 30) {
  let query = db.from('training_programs').select('id, name, status, weeks, total_weeks, effective_from, effective_to, created_at, updated_at')
    .eq('coach_id', coachId).eq('client_id', clientId).order('created_at', { ascending: false }).order('id', { ascending: true })
  if (programId) query = query.eq('id', programId).limit(1)
  else query = query.range(programOffset, programOffset + programLimit)
  const allPrograms = rows(await query, 'los programas de fuerza')
  if (programId && allPrograms.length === 0) throw new Error('Programa no encontrado en el espacio del entrenador.')
  const hasMorePrograms = !programId && allPrograms.length > programLimit
  const programs = allPrograms.slice(0, programLimit)
  const programIds = programs.map((item) => item.id)
  const days = await inBatches(db, 'training_days', 'id, program_id, name, default_weekday, order_index', 'program_id', programIds,
    (q) => q.eq('coach_id', coachId).order('order_index', { ascending: true }))
  const exercises = await inBatches(db, 'training_exercises', 'id, program_id, day_id, catalog_exercise_id, exercise_name, muscle_group, order_index, sets, reps, rir, rest_seconds, notes, superset_key', 'program_id', programIds,
    (q) => q.eq('coach_id', coachId).order('order_index', { ascending: true }))
  return { programs, days, exercises, hasMorePrograms }
}

async function completedStrengthRows(db: Db, coachId: string, clientId: string, context: Awaited<ReturnType<typeof strengthContext>>, range?: ReturnType<typeof dateRange>) {
  const programIds = context.programs.map((item) => item.id)
  const exerciseIds = context.exercises.map((item) => item.id)
  const [setRows, logRows, sessions] = await Promise.all([
    inBatches(db, 'training_exercise_sets', 'id, exercise_id, week_index, set_index, weight_kg, reps, rir, completed, is_override, notes, updated_at', 'exercise_id', exerciseIds,
      (q) => q.or('completed.eq.true,is_override.eq.true').order('updated_at', { ascending: false })),
    inBatches(db, 'training_exercise_logs', 'id, program_id, day_id, exercise_id, week_index, performed_at, sets, notes, updated_at', 'program_id', programIds,
      (q) => q.eq('coach_id', coachId).eq('client_id', clientId).order('updated_at', { ascending: false })),
    inBatches(db, 'scheduled_strength_sessions', 'id, program_id, day_id, scheduled_date, is_completed', 'program_id', programIds,
      (q) => q.eq('coach_id', coachId).eq('client_id', clientId).order('scheduled_date', { ascending: false })),
  ])
  const programById = new Map(context.programs.map((item) => [item.id, item]))
  const dayById = new Map(context.days.map((item) => [item.id, item]))
  const exerciseById = new Map(context.exercises.map((item) => [item.id, item]))
  const blockById = strengthBlocks(context.exercises)
  const results: Row[] = []
  let confirmedSetCount = 0
  let unverifiedSetCount = 0
  let logSetCount = 0
  let logRowCount = 0
  let confirmedLogSetCount = 0
  let unverifiedLogSetCount = 0
  for (const log of logRows) {
    const exercise = exerciseById.get(log.exercise_id)
    if (!exercise) continue
    const program = programById.get(exercise.program_id)
    const trainingDay = dayById.get(exercise.day_id)
    const session = findStrengthSession(program, trainingDay, num(log.week_index), sessions)
    const plannedDate = scheduledSetDate(program, trainingDay, num(log.week_index))
    const resultDate = log.performed_at?.slice(0, 10) ?? session?.scheduled_date ?? log.updated_at?.slice(0, 10)
    if (range && (!resultDate || resultDate < range.from_date || resultDate > range.to_date)) continue
    logRowCount++
    const loggedSets = Array.isArray(log.sets) ? log.sets : []
    for (const [index, rawSet] of loggedSets.entries()) {
      const set = object(rawSet)
      if (![set.weight_kg, set.weight, set.reps, set.rir, set.rpe, set.notes].some((value) => value !== null && value !== undefined && value !== '') && set.completed !== true) continue
      logSetCount++
      const executionStatus = set.completed === true || log.performed_at ? 'logged' : 'recorded_unverified'
      if (executionStatus === 'logged') confirmedLogSetCount++
      else unverifiedLogSetCount++
      results.push({
        source: 'exercise_log', execution_status: executionStatus, id: `${log.id}:${index}`, program_id: exercise.program_id, program_name: program?.name,
        day_id: exercise.day_id, day_name: trainingDay?.name, exercise_id: exercise.id, catalog_exercise_id: exercise.catalog_exercise_id,
        comparison_exercise_id: exercise.catalog_exercise_id ?? exercise.id,
        comparison_scope: exercise.catalog_exercise_id ? 'catalog_across_programs' : 'within_program', exercise: exercise.exercise_name,
        block: blockById.get(exercise.id)?.label ?? null, superset_with: blockById.get(exercise.id)?.isSuperset ? blockById.get(exercise.id).with : null,
        week_index: log.week_index, set_index: index, set_number: num(set.set) ?? index + 1,
        scheduled_date: session?.scheduled_date ?? plannedDate,
        scheduled_date_source: session ? 'stored_session' : plannedDate ? 'template_weekday' : null,
        session_id: session?.id ?? null, session_completed: session?.is_completed ?? null,
        performed_at: log.performed_at, recorded_at: log.updated_at,
        weight_kg: num(set.weight_kg ?? set.weight), reps: num(set.reps), rir: num(set.rir), rpe: num(set.rpe),
        completed: set.completed ?? null, notes: set.notes ?? log.notes, note_source: set.notes ? 'set_log' : log.notes ? 'exercise_log' : null,
      })
    }
  }
  const loggedKeys = new Set(results.filter((result) => result.source === 'exercise_log')
    .map((result) => `${result.exercise_id}:${result.week_index}:${result.set_number}`))
  for (const set of setRows) {
    const evidence = setEvidence(set)
    if (!evidence) continue
    const exercise = exerciseById.get(set.exercise_id)
    if (!exercise) continue
    const program = programById.get(exercise.program_id)
    const trainingDay = dayById.get(exercise.day_id)
    const session = findStrengthSession(program, trainingDay, num(set.week_index), sessions)
    const plannedDate = scheduledSetDate(program, trainingDay, num(set.week_index))
    const scheduledDate = session?.scheduled_date ?? plannedDate
    const resultDate = scheduledDate ?? set.updated_at?.slice(0, 10)
    if (range && (!resultDate || resultDate < range.from_date || resultDate > range.to_date)) continue
    const setNumber = num(set.set_index) === null ? null : Number(set.set_index) + 1
    if (loggedKeys.has(`${exercise.id}:${set.week_index}:${setNumber}`)) continue
    if (evidence === 'confirmed') confirmedSetCount++
    else unverifiedSetCount++
    results.push({
      source: evidence === 'confirmed' ? 'completed_set' : 'set_override', execution_status: evidence,
      id: set.id, program_id: exercise.program_id, program_name: program?.name,
      day_id: exercise.day_id, day_name: trainingDay?.name, exercise_id: exercise.id,
      catalog_exercise_id: exercise.catalog_exercise_id, comparison_exercise_id: exercise.catalog_exercise_id ?? exercise.id,
      comparison_scope: exercise.catalog_exercise_id ? 'catalog_across_programs' : 'within_program', exercise: exercise.exercise_name,
      block: blockById.get(exercise.id)?.label ?? null, superset_with: blockById.get(exercise.id)?.isSuperset ? blockById.get(exercise.id).with : null,
      week_index: set.week_index, set_index: set.set_index, set_number: setNumber,
      scheduled_date: scheduledDate, scheduled_date_source: session ? 'stored_session' : plannedDate ? 'template_weekday' : null,
      session_id: session?.id ?? null, session_completed: session?.is_completed ?? null,
      performed_at: null, recorded_at: set.updated_at, weight_kg: num(set.weight_kg), reps: num(set.reps),
      rir: num(set.rir), rpe: null, completed: set.completed === true, notes: set.notes, note_source: set.notes ? 'set_row' : null,
    })
  }
  // Dentro de una fecha, los ejercicios salen en el orden del programa (A, B, C1, C2…), no por id.
  const exerciseOrder = (result: Row) => {
    const exercise = exerciseById.get(result.exercise_id)
    const trainingDay = exercise ? dayById.get(exercise.day_id) : null
    return (num(trainingDay?.order_index) ?? 0) * 1000 + (num(exercise?.order_index) ?? 0)
  }
  results.sort((a, b) => String(b.scheduled_date ?? b.performed_at ?? b.recorded_at).localeCompare(String(a.scheduled_date ?? a.performed_at ?? a.recorded_at))
    || exerciseOrder(a) - exerciseOrder(b)
    || String(a.exercise_id).localeCompare(String(b.exercise_id)) || Number(a.set_index) - Number(b.set_index))
  const rangedSessions = range ? sessions.filter((session) => session.scheduled_date >= range.from_date && session.scheduled_date <= range.to_date) : sessions
  const confirmedSessionIds = new Set(results.filter((result) => result.execution_status !== 'recorded_unverified').map((result) => result.session_id).filter(Boolean))
  const unverifiedSessionIds = new Set(results.filter((result) => result.execution_status === 'recorded_unverified').map((result) => result.session_id).filter(Boolean))
  return {
    results, sessions: rangedSessions,
    source_counts: { completed_sets: confirmedSetCount, exercise_logs: logRowCount, exercise_log_sets: logSetCount, overridden_unverified_sets: unverifiedSetCount },
    data_quality: {
      confirmed_execution_sets: confirmedSetCount + confirmedLogSetCount,
      recorded_sets_without_execution_confirmation: unverifiedSetCount + unverifiedLogSetCount,
      completed_sessions_without_confirmed_sets: rangedSessions.filter((session) => session.is_completed && !confirmedSessionIds.has(session.id)).length,
      completed_sessions_with_unverified_set_values: rangedSessions.filter((session) => session.is_completed && unverifiedSessionIds.has(session.id)).length,
      note: 'Una sesión completada y un valor editado no prueban que cada serie se haya ejecutado. Sin marca completed=true ni performed_at, los valores se muestran como recorded_unverified.',
    },
  }
}

export function registerHistoryTools(server: Server, db: Db, helpers: ToolHelpers = defaultHelpers) {
  const runTool = createToolRunner(db, helpers)
  // today es el día actual en la zona del espacio de trabajo, no en UTC.
  const scoped = (tool: string, clientId: string, requestedCoachId: string | undefined, run: (coachId: string, today: string) => Promise<unknown>) =>
    runTool(tool, { coachId: requestedCoachId, clientId, fallbackError: 'No se han podido cargar los datos del cliente.' }, ({ coachId, today }) => run(coachId, today))

  server.registerTool('get_body_history', {
    title: 'Histórico corporal',
    description: 'Peso diario, media semanal calculada con pesajes, peso medio del check-in y medidas corporales con nombre. Acepta hasta dos años.',
    inputSchema: z.object({ client_id: clientIdSchema, coach_id: coachIdSchema, ...historyDates }),
    annotations,
  }, async ({ client_id, coach_id, from_date, to_date }: any) => scoped('get_body_history', client_id, coach_id, async (coachId, today) => {
    const range = dateRange(today, from_date, to_date, 180)
    const [dailyResult, checkinResult, definitionsResult] = await Promise.all([
      db.from('client_metrics').select('metric_date, weight_kg, notes').eq('coach_id', coachId).eq('client_id', client_id)
        .gte('metric_date', range.from_date).lte('metric_date', range.to_date).order('metric_date', { ascending: true }).limit(1000),
      db.from('checkins').select('id, submitted_at, period_start, period_end, weight_kg, weight_avg_kg, raw_payload')
        .eq('coach_id', coachId).eq('client_id', client_id).not('submitted_at', 'is', null)
        .gte('submitted_at', `${range.from_date}T00:00:00Z`).lt('submitted_at', range.end_exclusive)
        .order('submitted_at', { ascending: true }).limit(500),
      db.from('metric_definitions').select('id, name, unit, category').eq('coach_id', coachId).limit(500),
    ])
    const daily = rows(dailyResult, 'los pesos diarios')
    const checkins = rows(checkinResult, 'las medidas corporales')
    const definitions = rows(definitionsResult, 'los nombres de las medidas')
    const byId = new Map(definitions.map((item) => [item.id, item]))
    const weeks = new Map<string, number[]>()
    for (const record of daily) {
      const weight = num(record.weight_kg)
      if (weight === null) continue
      const date = new Date(`${record.metric_date}T00:00:00Z`)
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
      const monday = day(date)
      weeks.set(monday, [...(weeks.get(monday) ?? []), weight])
    }
    const weekly = [...weeks.entries()].map(([week_start, weights]) => ({
      week_start, average_weight_kg: rounded(weights.reduce((a, b) => a + b, 0) / weights.length), weigh_ins: weights.length,
    }))
    const snapshots = checkins.map((item) => {
      const payload = object(item.raw_payload)
      const measurements = Object.entries(payload).filter(([key, value]) => key.startsWith('metric_') && num(value) !== null)
        .map(([key, value]) => {
          const definition = byId.get(key.slice(7))
          return { metric_id: key.slice(7), name: definition?.name ?? key, value: num(value), unit: definition?.unit ?? null }
        })
      const waist = measurements.find((m) => /cintura|waist/i.test(m.name))
      const bodyFat = measurements.find((m) => /(?:grasa|body.?fat)/i.test(m.name))
      return {
        checkin_id: item.id, date: day(item.submitted_at), period_start: item.period_start, period_end: item.period_end,
        weight_kg: num(item.weight_kg), reported_weekly_average_weight_kg: num(item.weight_avg_kg),
        waist_cm: waist?.value ?? num(payload.waist_cm), body_fat_pct: bodyFat?.value ?? num(payload.body_fat_pct), measurements,
      }
    })
    return {
      client_id, ...range, daily_weights: daily.map((item) => ({ date: item.metric_date, weight_kg: num(item.weight_kg), notes: item.notes })),
      calculated_weekly_averages: weekly, checkin_measurements: snapshots,
      note: 'La media calculada usa únicamente los pesajes diarios disponibles; la media declarada en cada check-in se muestra aparte.',
    }
  }))

  server.registerTool('get_checkins', {
    title: 'Check-ins y formularios completos',
    description: 'Devuelve respuestas originales del formulario, etiquetas de sus campos y revisión del entrenador. Usa checkin_id para una revisión concreta y type=onboarding para el cuestionario de alta.',
    inputSchema: z.object({
      client_id: clientIdSchema, coach_id: coachIdSchema, checkin_id: z.string().uuid().optional(),
      type: z.enum(['all', 'checkin', 'onboarding']).default('all').describe('checkin: solo check-ins periódicos; onboarding: solo el cuestionario de alta; all (por defecto): ambos.'),
      limit: z.number().int().min(1).max(10).default(3), offset: z.number().int().min(0).max(500).default(0) }),
    annotations,
  }, async ({ client_id, coach_id, checkin_id, type = 'all', limit, offset }: any) => scoped('get_checkins', client_id, coach_id, async (coachId) => {
    let query = db.from('checkins').select('id, type, status, created_at, submitted_at, period_start, period_end, weight_kg, weight_avg_kg, steps_avg, training_adherence_pct, nutrition_adherence_pct, sleep_avg_h, energy, hunger, stress, performance, injuries, notes, raw_payload, form_template_id, review_template_id')
      .eq('coach_id', coachId).eq('client_id', client_id).not('submitted_at', 'is', null)
    if (type !== 'all') query = query.eq('type', type)
    if (checkin_id) query = query.eq('id', checkin_id)
    else query = query.order('submitted_at', { ascending: false }).range(offset, offset + limit)
    const checkins = rows(await query, 'los check-ins')
    const templateIds = [...new Set(checkins.map((item) => item.form_template_id).filter(Boolean))]
    const ids = checkins.map((item) => item.id)
    const [templates, reviews] = await Promise.all([
      inBatches(db, 'form_templates', 'id, title, type, schema', 'id', templateIds, (q) => q.eq('coach_id', coachId)),
      inBatches(db, 'reviews', 'id, checkin_id, status, summary, analysis, message_to_client, ai_summary, created_at', 'checkin_id', ids, (q) => q.eq('coach_id', coachId).eq('client_id', client_id)),
    ])
    const templateById = new Map(templates.map((item) => [item.id, item]))
    const reviewByCheckin = new Map(reviews.map((item) => [item.checkin_id, item]))
    const mapped = checkins.slice(0, checkin_id ? 1 : limit).map((item) => {
      const template = templateById.get(item.form_template_id)
      const labels = fieldLabels(template?.schema)
      const payload = object(item.raw_payload)
      return {
        ...item, form_template: template ?? null, review: reviewByCheckin.get(item.id) ?? null,
        answers: Object.entries(payload).map(([field_id, value]) => ({ field_id, label: labels.get(field_id) ?? field_id, value })),
      }
    })
    return { client_id, checkins: mapped, has_more: !checkin_id && checkins.length > limit, next_offset: !checkin_id && checkins.length > limit ? offset + limit : null }
  }))

  server.registerTool('get_recovery_history', {
    title: 'Recuperación y fatiga',
    description: 'Sueño y pasos diarios junto con energía, estrés, hambre, rendimiento y molestias comunicadas en check-ins. No inventa una puntuación de recuperación.',
    inputSchema: z.object({ client_id: clientIdSchema, coach_id: coachIdSchema, ...historyDates }),
    annotations,
  }, async ({ client_id, coach_id, from_date, to_date }: any) => scoped('get_recovery_history', client_id, coach_id, async (coachId, today) => {
    const range = dateRange(today, from_date, to_date, 90)
    const [metricsResult, checkinsResult] = await Promise.all([
      db.from('client_metrics').select('metric_date, sleep_h, steps, notes').eq('coach_id', coachId).eq('client_id', client_id)
        .gte('metric_date', range.from_date).lte('metric_date', range.to_date).order('metric_date', { ascending: true }).limit(1000),
      db.from('checkins').select('id, submitted_at, period_start, period_end, sleep_avg_h, energy, stress, hunger, performance, injuries, training_adherence_pct, notes')
        .eq('coach_id', coachId).eq('client_id', client_id).not('submitted_at', 'is', null)
        .gte('submitted_at', `${range.from_date}T00:00:00Z`).lt('submitted_at', range.end_exclusive)
        .order('submitted_at', { ascending: true }).limit(500),
    ])
    return {
      client_id, ...range,
      daily_progress: rows(metricsResult, 'el progreso diario').map((item) => ({ date: item.metric_date, sleep_hours: num(item.sleep_h), steps: num(item.steps), notes: item.notes })),
      checkin_recovery: rows(checkinsResult, 'la recuperación de las revisiones'),
      note: 'Energía, estrés y molestias se recogen en revisiones; el registro diario disponible contiene sueño, pasos y notas.',
    }
  }))

  server.registerTool('list_client_events', {
    title: 'Eventos y objetivos',
    description: 'Carreras, pruebas y objetivos con fecha, tipo, prioridad, meta, notas y distancia cuando está escrita explícitamente. Los completados traen su resultado: result_time (marca), result_pace_per_km, result_position y result_notes. Devuelve updated_at para editarlos con update_client_event.',
    inputSchema: z.object({ client_id: clientIdSchema, coach_id: coachIdSchema, ...historyDates, limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(500).default(0) }),
    annotations,
  }, async ({ client_id, coach_id, from_date, to_date, limit, offset }: any) => scoped('list_client_events', client_id, coach_id, async (coachId, today) => {
    const range = dateRange(today, from_date ?? addDays(today, -365), to_date ?? addDays(today, 365), 730, 1460)
    const result = rows(await db.from('client_events').select('id, title, event_date, event_type, status, priority, location, target, notes, result_time_seconds, result_position, result_notes, updated_at')
      .eq('coach_id', coachId).eq('client_id', client_id).gte('event_date', range.from_date).lte('event_date', range.to_date)
      .order('event_date', { ascending: true }).range(offset, offset + limit), 'los eventos')
    return {
      client_id, ...range,
      events: result.slice(0, limit).map((event) => ({ ...eventWithResult(event), distance_km: eventDistance(event), distance_source: eventDistance(event) === null ? null : 'texto_del_evento' })),
      has_more: result.length > limit, next_offset: result.length > limit ? offset + limit : null,
    }
  }))

  server.registerTool('get_strength_results', {
    title: 'Resultados reales de fuerza',
    description: 'Series, cargas, reps, RIR/RPE, notas e identificador comparable. Distingue ejecución confirmada de valores editados sin confirmar; una sesión completada no confirma sus series.',
    inputSchema: z.object({ client_id: clientIdSchema, coach_id: coachIdSchema, program_id: z.string().uuid().optional(), ...historyDates, limit: z.number().int().min(1).max(200).default(80).describe('Número máximo de series.'), offset: z.number().int().min(0).max(5000).default(0), format: resultFormat }),
    annotations,
  }, async ({ client_id, coach_id, program_id, from_date, to_date, limit, offset, format }: any) => scoped('get_strength_results', client_id, coach_id, async (coachId, today) => {
    const range = dateRange(today, from_date, to_date, 180)
    const context = await strengthContext(db, coachId, client_id, program_id)
    const data = await completedStrengthRows(db, coachId, client_id, context, range)
    return {
      client_id, ...range, program_id: program_id ?? null,
      ...strengthResultPage(data.results.slice(offset, offset + limit), format),
      // Sala va aparte: sus series no pertenecen a ningún programa.
      studio_sets: program_id ? [] : await studioSets(db, client_id, range),
      completed_sessions: data.sessions.filter((session) => session.is_completed),
      has_more: data.results.length > offset + limit, next_offset: data.results.length > offset + limit ? offset + limit : null,
      programs_scanned: context.programs.map((program) => ({ id: program.id, name: program.name })),
      older_programs_available: context.hasMorePrograms,
      source_counts: data.source_counts, data_quality: data.data_quality,
      note: 'Los resultados (workouts o results) incluyen series confirmadas y valores editados sin confirmar, identificados por execution_status. Las series prescritas sin edición no aparecen. performed_at no se infiere a partir de la fecha prevista o de updated_at.',
    }
  }))

  // Lo planificado de una sesión hecha: el plan (como editable_plan) y su resumen.
  const plannedOf = (session: Row) => {
    const item = cardioListItem(session)
    return { plan_summary: item.plan_summary, plan: item.plan }
  }

  server.registerTool('get_cardio_results', {
    title: 'Cardio realizado y respuesta al estímulo',
    description: 'Distancia, tiempo, FC, RPE, desnivel, laps y comentarios de cada sesión de cardio, con su disciplina (running, bicicleta, natacion o hibrido). La intensidad es pace (ritmo por km) salvo en bicicleta, donde viene speed_kmh y pace es null. Incluye actividades de Strava no vinculadas a una sesión para evitar huecos. Cada sesión trae lo planificado: plan_summary y plan (los pasos, como editable_plan de get_cardio_session).',
    inputSchema: z.object({ client_id: clientIdSchema, coach_id: coachIdSchema, ...historyDates, limit: z.number().int().min(1).max(60).default(20), offset: z.number().int().min(0).max(500).default(0) }),
    annotations,
  }, async ({ client_id, coach_id, from_date, to_date, limit, offset }: any) => scoped('get_cardio_results', client_id, coach_id, async (coachId, today) => {
    const range = dateRange(today, from_date, to_date, 90)
    const [cardio, strava] = await Promise.all([
      allRows(() => db.from('cardio_sessions').select(`${CARDIO_PLAN_SELECT}, performed_date, is_completed, actual_distance_km, actual_duration_min, actual_avg_pace, avg_heart_rate, max_heart_rate, rpe, feedback_notes, provider_activity_id, strava_activity_id, source_laps:source_payload->laps, source_elevation:source_payload->total_elevation_gain`)
        .eq('coach_id', coachId).eq('client_id', client_id).eq('is_completed', true)
        .gte('scheduled_date', range.from_date).lte('scheduled_date', range.to_date)
        .order('scheduled_date', { ascending: false }).order('id', { ascending: true }), 'las sesiones de cardio'),
      allRows(() => db.from('strava_activities').select('id, provider_activity_id, name, sport_type, start_date, distance_meters, moving_time_seconds, elapsed_time_seconds, average_pace_seconds_per_km, average_heartrate, max_heartrate, total_elevation_gain, rpe, athlete_notes, matched_planned_session_id, cardio_session_id, laps:raw_payload->laps, splits_metric:raw_payload->splits_metric')
        .eq('coach_id', coachId).eq('client_id', client_id).eq('is_deleted', false)
        .gte('start_date', `${range.from_date}T00:00:00Z`).lt('start_date', range.end_exclusive)
        .order('start_date', { ascending: false }).order('id', { ascending: true }), 'las actividades de Strava'),
    ])
    const stravaById = new Map(strava.map((activity) => [activity.id, activity]))
    const stravaBySession = new Map<string, Row>()
    for (const activity of strava) {
      if (activity.cardio_session_id) stravaBySession.set(activity.cardio_session_id, activity)
      if (activity.matched_planned_session_id) stravaBySession.set(activity.matched_planned_session_id, activity)
    }
    const stravaByProviderId = new Map<string, Row>()
    for (const activity of strava) {
      // La primera coincidencia gana, como hacía la búsqueda lineal anterior
      if (activity.provider_activity_id && !stravaByProviderId.has(activity.provider_activity_id)) stravaByProviderId.set(activity.provider_activity_id, activity)
    }
    const linkedStravaIds = new Set<string>()
    const activities: Row[] = cardio.map((session) => {
      const linked = stravaById.get(session.strava_activity_id) ?? stravaBySession.get(session.id) ??
        (session.provider_activity_id ? stravaByProviderId.get(session.provider_activity_id) : undefined)
      if (linked) linkedStravaIds.add(linked.id)
      const distanceKm = num(session.actual_distance_km) ?? (num(linked?.distance_meters) === null ? null : rounded(Number(linked?.distance_meters) / 1000, 3))
      const durationMin = num(session.actual_duration_min) ?? (num(linked?.moving_time_seconds) === null ? null : rounded(Number(linked?.moving_time_seconds) / 60, 1))
      const lapData = linked?.laps ?? session.source_laps
      return {
        source: session.source_provider ?? (linked ? 'strava' : 'nexttrain'), id: session.id, strava_activity_id: linked?.id ?? session.strava_activity_id,
        date: session.performed_date ?? linked?.start_date ?? session.scheduled_date, scheduled_date: session.scheduled_date,
        name: session.name, activity_type: session.activity_type, training_type: session.training_type,
        ...intensity(cardioDiscipline(session.activity_type, session.training_type, linked?.sport_type), distanceKm, durationMin,
          session.actual_avg_pace, num(linked?.average_pace_seconds_per_km)),
        distance_km: distanceKm, duration_min: durationMin,
        avg_heart_rate: num(session.avg_heart_rate) ?? num(linked?.average_heartrate),
        max_heart_rate: num(session.max_heart_rate) ?? num(linked?.max_heartrate),
        rpe: num(session.rpe) ?? num(linked?.rpe), elevation_gain_m: num(linked?.total_elevation_gain) ?? num(session.source_elevation),
        laps: lapData, splits_km: linked?.splits_metric,
        comments: session.feedback_notes ?? linked?.athlete_notes ?? null, ...plannedOf(session),
      }
    })
    for (const activity of strava) {
      if (linkedStravaIds.has(activity.id)) continue
      activities.push({
        source: 'strava_unmatched', id: activity.id, date: activity.start_date, scheduled_date: null,
        name: activity.name, activity_type: activity.sport_type,
        distance_km: num(activity.distance_meters) === null ? null : rounded(Number(activity.distance_meters) / 1000, 3),
        duration_min: num(activity.moving_time_seconds) === null ? null : rounded(Number(activity.moving_time_seconds) / 60, 1),
        elapsed_time_min: num(activity.elapsed_time_seconds) === null ? null : rounded(Number(activity.elapsed_time_seconds) / 60, 1),
        ...intensity(cardioDiscipline(activity.sport_type), num(activity.distance_meters) === null ? null : Number(activity.distance_meters) / 1000,
          num(activity.moving_time_seconds) === null ? null : Number(activity.moving_time_seconds) / 60, null, num(activity.average_pace_seconds_per_km)),
        avg_heart_rate: num(activity.average_heartrate),
        max_heart_rate: num(activity.max_heartrate), rpe: num(activity.rpe), elevation_gain_m: num(activity.total_elevation_gain),
        laps: activity.laps, splits_km: activity.splits_metric, comments: activity.athlete_notes,
      })
    }
    activities.sort((a, b) => String(b.date).localeCompare(String(a.date)))
    // Laps y parciales se resumen solo para la página que se devuelve, no para los 90 días
    const page = activities.slice(offset, offset + limit)
      .map((activity) => ({ ...activity, laps: lapSummary(activity.laps), splits_km: lapSummary(activity.splits_km) }))
    return {
      client_id, ...range, activities: page,
      has_more: activities.length > offset + limit, next_offset: activities.length > offset + limit ? offset + limit : null,
      note: 'Las vueltas y parciales solo aparecen cuando el proveedor los entrega; las sesiones enlazadas con Strava se muestran una sola vez.',
    }
  }))

  server.registerTool('get_program_history', {
    title: 'Histórico de programas de fuerza',
    description: 'Bloques con semana natural, fecha final estimada, semanas con sesiones marcadas completas y semanas con series confirmadas. Distingue valores de fuerza confirmados o sin confirmar; no inventa omisiones ni descargas.',
    inputSchema: z.object({ client_id: clientIdSchema, coach_id: coachIdSchema, program_id: z.string().uuid().optional(), as_of_date: dateSchema.optional(), program_offset: z.number().int().min(0).max(5000).default(0), program_limit: z.number().int().min(1).max(50).default(30), result_limit: z.number().int().min(1).max(500).default(200).describe('Número máximo de series.'), result_offset: z.number().int().min(0).max(5000).default(0), format: resultFormat }),
    annotations,
  }, async ({ client_id, coach_id, program_id, as_of_date, program_offset, program_limit, result_limit, result_offset, format }: any) => scoped('get_program_history', client_id, coach_id, async (coachId, today) => {
    const asOfDate = as_of_date ?? today
    const context = await strengthContext(db, coachId, client_id, program_id, program_offset, program_limit)
    const programIds = context.programs.map((item) => item.id)
    const [sessions, timelinePrograms, skippedRows] = await Promise.all([
      inBatches(db, 'scheduled_strength_sessions', 'id, program_id, day_id, scheduled_date, is_completed', 'program_id', programIds,
        (q) => q.eq('coach_id', coachId).eq('client_id', client_id).order('scheduled_date', { ascending: false })),
      allRows(() => db.from('training_programs').select('id, name, status, effective_from, effective_to, weeks, total_weeks, created_at')
        .eq('coach_id', coachId).eq('client_id', client_id).order('effective_from', { ascending: true }).order('id', { ascending: true }), 'la cronología de programas'),
      loadSkippedDays(db, coachId, client_id, programIds),
    ])
    const transitions = programTransitions(timelinePrograms)
    // Días que el coach quitó en una semana concreta (strength_day_week_skips), con la fecha en que tocaban.
    const skippedOf = (program: any) => skippedRows.filter((row) => row.program_id === program.id).map((row) => {
      const trainingDay = context.days.find((item) => item.id === row.day_id)
      return {
        day_id: row.day_id, day_name: trainingDay?.name ?? null, week_index: row.week_index,
        planned_date: programDayDate(program.effective_from, row.week_index, trainingDay?.default_weekday),
        reason: row.reason ?? null, skipped_at: row.created_at,
      }
    })
    if (!program_id) {
      return {
        client_id, as_of_date: asOfDate,
        programs: context.programs.map((program) => {
          const ownSessions = sessions.filter((session) => session.program_id === program.id)
          const ownDays = context.days.filter((item) => item.program_id === program.id)
          return { ...program, day_count: context.days.filter((item) => item.program_id === program.id).length,
            exercise_count: context.exercises.filter((item) => item.program_id === program.id).length,
            scheduled_sessions: ownSessions.length, completed_sessions: ownSessions.filter((item) => item.is_completed).length,
            skipped_days: skippedOf(program),
            progress: programProgress(program, ownDays, ownSessions, asOfDate, null, skippedRows) }
        }),
        program_changes: transitions,
        older_programs_available: context.hasMorePrograms,
        next_program_offset: context.hasMorePrograms ? program_offset + program_limit : null,
        note: 'La fecha final sin effective_to se estima por duración. Una semana con sesión marcada completa no prueba series ejecutadas; indica program_id para contar semanas con series confirmadas.',
      }
    }
    const program = context.programs[0]
    const detail = await completedStrengthRows(db, coachId, client_id, context)
    const confirmedWeeks = detail.results.filter((result) => result.execution_status !== 'recorded_unverified')
      .map((result) => num(result.week_index)).filter((value) => value !== null)
    const blocks = strengthBlocks(context.exercises)
    const days = context.days.filter((item) => item.program_id === program_id).map((trainingDay) => ({
      ...trainingDay, exercises: context.exercises.filter((exercise) => exercise.day_id === trainingDay.id).map((exercise) => ({
        ...exercise, block: blocks.get(exercise.id)?.label ?? null, superset: supersetOutput(blocks.get(exercise.id)),
      })),
    }))
    // Semanas que el coach planificó distinto de la plantilla (NXT-196)
    const [weekAdjustments, weekNotes, weekOverrides] = await Promise.all([
      db.from('strength_week_adjustments').select('week_index, sets_mode, sets_value, rir_delta, is_deload').eq('program_id', program_id),
      db.from('strength_week_notes').select('week_index, day_id, note').eq('program_id', program_id),
      db.from('strength_exercise_week_overrides').select('exercise_id, week_index, sets, reps, rir, note').eq('program_id', program_id),
    ])
    const weekPlan = buildWeekPlan({ adjustments: weekAdjustments.data ?? [], notes: weekNotes.data ?? [], overrides: weekOverrides.data ?? [] })
    const weekChanges = describeWeekChanges(weekPlan, context.exercises.filter((exercise) => days.some((item: Row) => item.id === exercise.day_id)), days as Row[], Number(program.weeks ?? program.total_weeks) || 4)
    return {
      client_id, as_of_date: asOfDate, program: { ...program, progress: programProgress(program, context.days, sessions, asOfDate, confirmedWeeks, skippedRows) }, days, sessions,
      week_changes: weekChanges,
      skipped_days: skippedOf(program),
      program_changes: transitions.filter((event) => event.from_program_id === program_id || event.to_program_id === program_id),
      possible_deload_blocks: timelinePrograms.filter((item) => /descarga|deload/i.test(item.name || '')).map((item) => ({ id: item.id, name: item.name, effective_from: item.effective_from, inference_source: 'program_name' })),
      ...strengthResultPage(detail.results.slice(result_offset, result_offset + result_limit), format),
      has_more_results: detail.results.length > result_offset + result_limit,
      next_result_offset: detail.results.length > result_offset + result_limit ? result_offset + result_limit : null,
      result_source_counts: detail.source_counts, result_data_quality: detail.data_quality,
      note: 'Las series prescritas aparecen en days. Los resultados (workouts o results) separan ejecución confirmada de valores editados sin confirmar. skipped_days son los días que el coach quitó en una semana: el atleta no los ve y no son fallos. days es la plantilla; week_changes resume las semanas que el coach cambió (descarga, notas y ejercicios solo esa semana), con el detalle en get_strength_program_week. No existe un estado fiable de omisión.',
    }
  }))
}
