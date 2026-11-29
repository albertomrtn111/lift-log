import { z } from 'npm:zod@4.3.6'
import { BASELINE_WEEKS, bestE1rm, keyLiftProgress, keyLiftsError, MAX_KEY_LIFTS } from '../../../src/lib/season/key-lifts.js'
import { addDays, mondayOf } from '../../../src/lib/season/volume.js'
import {
  allRows, createToolRunner, type Db, defaultHelpers, idempotentWriteAnnotations, inBatches, isoDate,
  readOnlyAnnotations, resolveTimeZone, type Row, type ToolHelpers,
} from './shared.ts'

// Temporada con fuerza, fase 4 (NXT-193): levantamientos clave y revisión de un
// bloque para que la IA proponga el siguiente. Mismo cálculo que la web
// (src/lib/season/key-lifts.js): e1RM de Epley con series de 1 a 12 reps
// registradas en la app (sin Modo Sala). Se registra desde registerSeasonTools
// solo con el interruptor encendido.

type Server = any

/** Lo que necesita de season.ts (se pasa para no importar en círculo) */
export type SeasonDeps = {
  loadSeasonForTools: (db: Db, coachId: string, clientId: string, seasonId?: string) => Promise<Row | null>
  loadSeasonVolume: (db: Db, coachId: string, clientId: string, weekStarts: string[], clock: { timeZone: string; today: string }) => Promise<Row>
  buildSeasonView: (season: Row, volume: Row | null, today: string, filter?: { from_date?: string; to_date?: string }) => Row
}

const optionalCoachId = z.string().uuid().optional().describe('Solo hace falta si el entrenador pertenece a más de un espacio de trabajo.')

function weekStartsOf(season: Row) {
  return [...season.season_weeks ?? []].map((week: Row) => week.week_start).sort()
}

/** Levantamientos clave de la temporada leída, con semana y nombre del ejercicio */
export function keyLiftsOf(season: Row) {
  const weekStarts = weekStartsOf(season)
  const weekById = new Map((season.season_weeks ?? []).map((week: Row) => [week.id, week.week_start]))
  return (season.season_key_lifts ?? []).flatMap((lift: Row) => {
    const weekStart = weekById.get(lift.season_week_id)
    if (!weekStart) return []
    const catalog = Array.isArray(lift.exercise_catalog) ? lift.exercise_catalog[0] : lift.exercise_catalog
    return [{
      id: lift.id, exerciseId: lift.catalog_exercise_id, exerciseName: catalog?.name ?? null,
      weekStart, weekNumber: weekStarts.indexOf(weekStart) + 1, target: Number(lift.target_e1rm), note: lift.note ?? null,
    }]
  })
}

/** Series de la app de unos ejercicios del catálogo, en el día local del espacio */
export async function loadCatalogSets(db: Db, coachId: string, clientId: string, exerciseIds: string[], from: string, to: string, timeZone: string) {
  if (!exerciseIds.length || to < from) return []
  const programs = await allRows(() => db.from('training_programs').select('id').eq('coach_id', coachId).eq('client_id', clientId).order('id', { ascending: true }), 'los programas de fuerza')
  if (!programs.length) return []
  const exercises = await inBatches(db, 'training_exercises', 'id, catalog_exercise_id', 'program_id', programs.map((program) => program.id),
    (query) => query.in('catalog_exercise_id', exerciseIds))
  if (!exercises.length) return []
  const catalogOf = new Map(exercises.map((exercise) => [exercise.id, exercise.catalog_exercise_id]))
  const rowsSets = await inBatches(db, 'training_exercise_sets', 'id, exercise_id, weight_kg, reps, performed_at', 'exercise_id', exercises.map((exercise) => exercise.id),
    (query) => query.gte('performed_at', `${addDays(from, -1)}T00:00:00Z`).lte('performed_at', `${addDays(to, 1)}T23:59:59.999Z`))
  const toDay = new Intl.DateTimeFormat('en-CA', { timeZone: resolveTimeZone(timeZone), year: 'numeric', month: '2-digit', day: '2-digit' })
  return rowsSets.flatMap((set) => set.performed_at
    ? [{ exerciseId: catalogOf.get(set.exercise_id), date: toDay.format(new Date(set.performed_at)), weightKg: Number(set.weight_kg), reps: Number(set.reps) }]
    : [])
    .filter((set) => set.date >= from && set.date <= to)
}

/** Progreso de los levantamientos clave para la salida del MCP */
export async function keyLiftProgressFor(db: Db, coachId: string, clientId: string, season: Row, clock: { timeZone: string; today: string }) {
  const lifts = keyLiftsOf(season)
  if (!lifts.length) return []
  const lastWeekEnd = addDays(lifts.map((lift: Row) => lift.weekStart).sort().at(-1), 6)
  const sets = await loadCatalogSets(db, coachId, clientId, [...new Set(lifts.map((lift: Row) => lift.exerciseId))] as string[],
    addDays(season.start_date, -7 * BASELINE_WEEKS), clock.today < lastWeekEnd ? clock.today : lastWeekEnd, clock.timeZone)
  return keyLiftProgress({ keyLifts: lifts, sets, seasonStart: season.start_date, today: clock.today }).map(keyLiftOutput)
}

function bestOutput(best: Row | null) {
  return best ? { e1rm: best.e1rm, date: best.date, weight_kg: best.weightKg, reps: best.reps } : null
}

function keyLiftOutput(lift: Row) {
  return {
    exercise_id: lift.exerciseId, exercise: lift.exerciseName, week_number: lift.weekNumber, week_start: lift.weekStart,
    target_e1rm: lift.target, note: lift.note, status: lift.status, percent: lift.percent,
    best_in_week: bestOutput(lift.inWeek), best_until_week: bestOutput(lift.untilWeek), baseline: bestOutput(lift.baseline),
  }
}

/**
 * Revisión de un bloque para proponer el siguiente: cumplimiento de las series,
 * RIR previsto frente al hecho, series por grupo y señales sencillas.
 */
export function blockSummary(weeks: Row[]) {
  const strength = weeks.map((week) => ({ week, cell: week.disciplines?.strength })).filter((item) => item.cell)
  const past = strength.filter(({ week }) => week.timing === 'past')
  const sum = (items: typeof strength, pick: (cell: Row) => number | null | undefined) => items.reduce((total, { cell }) => total + (Number(pick(cell)) || 0), 0)
  const plannedPast = sum(past, (cell) => cell.sets?.planned)
  const donePast = sum(past, (cell) => cell.sets?.done)
  const average = (values: Array<number | null | undefined>) => {
    const list = values.filter((value): value is number => typeof value === 'number')
    return list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10 : null
  }
  const rirPlanned = average(past.map(({ cell }) => cell.rir?.planned))
  const rirDone = average(past.map(({ cell }) => cell.rir?.done))
  const groups: Record<string, Row> = {}
  for (const { cell } of strength) {
    for (const [group, value] of Object.entries(cell.muscle_groups ?? {}) as Array<[string, Row]>) {
      const entry = groups[group] ?? { target_total: 0, planned_total: 0, done_total: 0 }
      entry.target_total += Number(value.target) || 0
      entry.planned_total += Number(value.planned) || 0
      entry.done_total += Number(value.done) || 0
      groups[group] = entry
    }
  }
  const adherence = plannedPast > 0 ? Math.round((donePast / plannedPast) * 100) : null
  const rirDeviation = rirPlanned !== null && rirDone !== null ? Math.round((rirDone - rirPlanned) * 10) / 10 : null
  const signals: string[] = []
  if (adherence !== null && adherence < 85) signals.push(`Hizo el ${adherence} % de las series programadas en las semanas pasadas: no subas el volumen del siguiente bloque sin ver por qué.`)
  if (adherence !== null && adherence >= 95 && (rirDeviation === null || Math.abs(rirDeviation) <= 0.5)) signals.push(`Cumplió el ${adherence} % de las series con el RIR previsto: hay margen para subir algo las series.`)
  if (rirDeviation !== null && rirDeviation <= -0.75) signals.push(`Entrena más cerca del fallo de lo previsto (RIR hecho ${rirDone} frente a ${rirPlanned}).`)
  if (rirDeviation !== null && rirDeviation >= 0.75) signals.push(`Entrena más lejos del fallo de lo previsto (RIR hecho ${rirDone} frente a ${rirPlanned}).`)
  return {
    sets: {
      target_total: sum(strength, (cell) => cell.sets?.target), planned_total: sum(strength, (cell) => cell.sets?.planned),
      planned_past: plannedPast, done_past: donePast, adherence_percent: adherence,
    },
    rir: { planned_avg_past: rirPlanned, done_avg_past: rirDone, deviation: rirDeviation },
    muscle_groups: groups,
    program_fit: strength.filter(({ week }) => week.warnings?.length).map(({ week }) => ({ week_number: week.week_number, warnings: week.warnings })),
    signals,
  }
}

const keyLiftInput = z.strictObject({
  exercise_id: z.string().uuid().describe('Ejercicio de la biblioteca (list_exercise_catalog).'),
  week_number: z.number().int().min(1).max(60).optional().describe('Semana de la temporada (1 = la primera). Indica week_number o week_start.'),
  week_start: isoDate.optional().describe('Lunes de la semana.'),
  target_e1rm: z.number().positive().max(1000).describe('e1RM objetivo en kg (Epley).'),
  note: z.string().trim().max(300).optional().describe('Nota para el entrenador; el atleta no la ve.'),
}).refine((lift) => lift.week_number !== undefined || lift.week_start !== undefined, 'Indica week_number o week_start.')

export function registerKeyLiftTools(server: Server, db: Db, helpers: ToolHelpers = defaultHelpers, deps: SeasonDeps) {
  const run = createToolRunner(db, helpers)

  server.registerTool('update_season_key_lifts', {
    title: 'Levantamientos clave de la temporada',
    description: `Fija los levantamientos clave de la temporada: de 1 a ${MAX_KEY_LIFTS} ejercicios de la biblioteca, cada uno con un e1RM objetivo (kg) en una semana (final de un bloque o semana de test). Sustituye la lista entera ([] los quita todos). Lo conseguido lo calcula la app con las series registradas (Epley, 1 a 12 reps) y sale en get_season_plan.key_lifts. Con dry_run devuelve el antes y el después sin guardar; úsalo antes y guarda solo cuando el entrenador lo confirme.`,
    inputSchema: z.strictObject({
      coach_id: optionalCoachId,
      client_id: z.string().uuid(),
      season_id: z.string().uuid().optional().describe('Por defecto, la temporada activa.'),
      key_lifts: z.array(keyLiftInput).max(12),
      dry_run: z.boolean().default(false),
    }),
    annotations: idempotentWriteAnnotations,
  }, (input: Row) => run('update_season_key_lifts', { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se han podido guardar los levantamientos clave.' },
    async ({ coachId, today, timeZone, log }) => {
      const season = await deps.loadSeasonForTools(db, coachId, input.client_id, input.season_id)
      if (!season) throw new Error('Este cliente no tiene temporada activa.')
      if (!(season.disciplines ?? []).includes('strength')) throw new Error('Esta temporada no tiene fuerza.')
      log.record_id = season.id
      const weekStarts = weekStartsOf(season)
      const lifts = (input.key_lifts as Row[]).map((lift) => ({
        exerciseId: lift.exercise_id,
        weekStart: lift.week_start ? mondayOf(lift.week_start) : weekStarts[lift.week_number - 1] ?? '',
        target: lift.target_e1rm,
        note: lift.note ?? null,
      }))
      const problem = keyLiftsError(lifts, weekStarts)
      if (problem) throw new Error(problem)
      const ids = [...new Set(lifts.map((lift) => lift.exerciseId))]
      const { data: catalog, error } = ids.length
        ? await db.from('exercise_catalog').select('id, name').in('id', ids)
        : { data: [], error: null }
      if (error) throw new Error('No se ha podido leer la biblioteca de ejercicios.')
      const nameOf = new Map((catalog ?? []).map((exercise: Row) => [exercise.id, exercise.name]))
      const missing = ids.find((id) => !nameOf.has(id))
      if (missing) throw new Error(`El ejercicio ${missing} no está en la biblioteca.`)

      const before = keyLiftsOf(season).map((lift: Row) => ({ exercise_id: lift.exerciseId, exercise: lift.exerciseName, week_number: lift.weekNumber, target_e1rm: lift.target }))
      const after = lifts.map((lift) => ({ exercise_id: lift.exerciseId, exercise: nameOf.get(lift.exerciseId), week_number: weekStarts.indexOf(lift.weekStart) + 1, target_e1rm: lift.target }))
      if (input.dry_run) return { saved: false, season: { id: season.id, name: season.name }, before, after }

      const { error: rpcError } = await db.rpc('nexttrain_season_replace_key_lifts', {
        p_coach_id: coachId, p_client_id: input.client_id, p_season_id: season.id,
        p_key_lifts: lifts.map((lift) => ({ exercise_id: lift.exerciseId, week_start: lift.weekStart, target_e1rm: lift.target, note: lift.note })),
      })
      if (rpcError) throw new Error(['P0001', '42501'].includes(rpcError.code) ? rpcError.message : 'No se han podido guardar los levantamientos clave. No se guardó ningún cambio.')
      const saved = await deps.loadSeasonForTools(db, coachId, input.client_id, season.id)
      return {
        saved: true, season: { id: season.id, name: season.name }, before, after,
        key_lifts: saved ? await keyLiftProgressFor(db, coachId, input.client_id, saved, { timeZone, today }) : [],
      }
    }))

  server.registerTool('review_strength_block', {
    title: 'Revisar un bloque de fuerza',
    description: 'Revisa un bloque de fuerza de la temporada para proponer el siguiente: por semana, objetivo, programado y hecho (sesiones, series, RIR y series por grupo) y los avisos de si el programa encaja; y en conjunto, el % de series hechas, el RIR previsto frente al hecho, las series por grupo, los levantamientos clave y la evolución semanal de su e1RM, con señales sencillas. Por defecto, el bloque (fase) de la semana actual. Úsalo antes de proponer el siguiente bloque con update_season_plan (fases), update_season_weeks y update_season_key_lifts, siempre con dry_run y la confirmación del entrenador. No toca nada.',
    inputSchema: z.strictObject({
      coach_id: optionalCoachId,
      client_id: z.string().uuid(),
      season_id: z.string().uuid().optional(),
      phase: z.string().trim().max(80).optional().describe('Nombre de la fase; por defecto, la de la semana actual.'),
      from_week: z.number().int().min(1).max(60).optional().describe('En lugar de una fase, de esta semana...'),
      to_week: z.number().int().min(1).max(60).optional().describe('...a esta (incluida).'),
    }),
    annotations: readOnlyAnnotations,
  }, (input: Row) => run('review_strength_block', { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se ha podido revisar el bloque.' },
    async ({ coachId, today, timeZone, log }) => {
      const season = await deps.loadSeasonForTools(db, coachId, input.client_id, input.season_id)
      if (!season) throw new Error('Este cliente no tiene temporada activa.')
      if (!(season.disciplines ?? []).includes('strength')) throw new Error('Esta temporada no tiene fuerza.')
      log.record_id = season.id
      const weekStarts = weekStartsOf(season)
      const currentIndex = weekStarts.findIndex((weekStart) => weekStart === mondayOf(today))
      const phases = [...season.season_phases ?? []].sort((a: Row, b: Row) => a.start_date.localeCompare(b.start_date))
      const phaseRange = (phase: Row) => {
        const covered = weekStarts.flatMap((weekStart, index) => (addDays(weekStart, 6) >= phase.start_date && weekStart <= phase.end_date ? [index + 1] : []))
        return covered.length ? { from: covered[0], to: covered[covered.length - 1] } : null
      }
      let block: Row | null = null
      let range: { from: number; to: number } | null = null
      if (input.from_week !== undefined || input.to_week !== undefined) {
        range = { from: input.from_week ?? 1, to: input.to_week ?? weekStarts.length }
      } else if (input.phase) {
        block = phases.find((phase: Row) => phase.name.toLowerCase() === input.phase.toLowerCase()) ?? null
        if (!block) throw new Error(`No hay ninguna fase «${input.phase}». Fases: ${phases.map((phase: Row) => phase.name).join(', ') || 'ninguna'}.`)
        range = phaseRange(block)
      } else {
        const week = currentIndex >= 0 ? currentIndex + 1 : weekStarts.length
        block = phases.find((phase: Row) => { const r = phaseRange(phase); return r && r.from <= week && r.to >= week }) ?? null
        range = block ? phaseRange(block) : { from: Math.max(1, week - 3), to: week }
      }
      if (!range || range.from > range.to || range.to > weekStarts.length) throw new Error(`Semanas fuera de la temporada (1 a ${weekStarts.length}).`)

      const blockWeeks = weekStarts.slice(range.from - 1, range.to)
      const volume = await deps.loadSeasonVolume(db, coachId, input.client_id, blockWeeks, { timeZone, today })
      const view = deps.buildSeasonView(season, volume, today, { from_date: blockWeeks[0], to_date: addDays(blockWeeks[blockWeeks.length - 1], 6) })
      const weeks = view.weeks.filter((week: Row) => week.week_number >= range!.from && week.week_number <= range!.to)
        .map((week: Row) => ({
          week_number: week.week_number, week_start: week.week_start, week_type: week.week_type, timing: week.timing,
          strength: week.disciplines.strength, ...(week.warnings ? { warnings: week.warnings } : {}),
        }))

      // e1RM semanal de los levantamientos clave dentro del bloque
      const lifts = keyLiftsOf(season)
      const exerciseIds = [...new Set(lifts.map((lift: Row) => lift.exerciseId))] as string[]
      const blockEnd = addDays(blockWeeks[blockWeeks.length - 1], 6)
      const sets = await loadCatalogSets(db, coachId, input.client_id, exerciseIds, addDays(season.start_date, -7 * BASELINE_WEEKS), today < blockEnd ? today : blockEnd, timeZone)
      const trend = exerciseIds.map((exerciseId) => ({
        exercise_id: exerciseId,
        exercise: lifts.find((lift: Row) => lift.exerciseId === exerciseId)?.exerciseName ?? null,
        weeks: blockWeeks.map((weekStart, index) => ({
          week_number: range!.from + index,
          best_e1rm: bestE1rm(sets, exerciseId, weekStart, addDays(weekStart, 6))?.e1rm ?? null,
        })),
      }))
      const progress = keyLiftProgress({ keyLifts: lifts, sets, seasonStart: season.start_date, today }).map(keyLiftOutput)
      const summary = blockSummary(weeks.map((week: Row) => ({ ...week, disciplines: { strength: week.strength } })))
      for (const lift of progress) {
        if (lift.status === 'reached') summary.signals.push(`${lift.exercise}: e1RM objetivo conseguido (${lift.best_until_week?.e1rm} kg de ${lift.target_e1rm}).`)
        if (lift.status === 'missed') summary.signals.push(`${lift.exercise}: no llegó al objetivo de la semana ${lift.week_number} (${lift.best_until_week?.e1rm ?? '—'} kg de ${lift.target_e1rm}).`)
      }
      log.result_count = weeks.length
      return {
        client_id: input.client_id, today,
        season: { id: season.id, name: season.name, total_weeks: weekStarts.length },
        block: {
          name: block?.name ?? null, phase_type: block?.phase_type ?? null, strength_focus: block?.strength_focus ?? null,
          from_week: range.from, to_week: range.to,
        },
        weeks,
        summary,
        key_lifts: progress,
        e1rm_trend: trend,
        note: 'Propón el siguiente bloque con dry_run (update_season_plan para la fase y su enfoque, update_season_weeks para series, RIR y grupos, update_season_key_lifts para las marcas) y espera la confirmación del entrenador. No cambies series registradas.',
      }
    }))
}
