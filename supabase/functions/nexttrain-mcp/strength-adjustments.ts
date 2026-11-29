import { z } from 'npm:zod@4.3.6'
import { programWeekOfDate, programWeekRange } from '../../../src/lib/training/strength-week-skips.js'
import { supersetInfoById } from '../../../src/lib/training/supersets.js'
import {
  adjustExercise, adjustedTotals, adjustmentError, adjustmentFromRow, adjustmentToRow, describeAdjustment, shouldNotifyAdjustment,
} from '../../../src/lib/training/week-adjustments.js'
import { strengthTarget } from '../../../src/lib/season/volume.js'
import { createToolRunner, type Db, defaultHelpers, idempotentWriteAnnotations, isoDate, type Row, type ToolHelpers } from './shared.ts'

// Ajuste de una semana del programa de fuerza (NXT-192, fase 3 de la temporada
// con fuerza). Mismas reglas que la web (src/lib/training/week-adjustments.js):
// series al X % o ±N por ejercicio y RIR +N; se redondea, nunca baja de 1 serie
// y en una superserie se aplica igual a cada ejercicio. Lo ya registrado por el
// atleta no cambia. Se registra siempre desde registerSeasonTools (NXT-196: el
// ajuste funciona sin temporada; is_deload hace que el atleta vea «Semana de descarga»).

type Server = any

const optionalCoachId = z.string().uuid().optional().describe('Solo hace falta si el entrenador pertenece a más de un espacio de trabajo.')

const target = {
  coach_id: optionalCoachId,
  client_id: z.string().uuid(),
  program_id: z.string().uuid().describe('Programa de fuerza (get_program_history, list_client_schedule o get_season_plan).'),
  week: z.number().int().min(1).max(52).optional().describe('Semana del programa: la 1 es la semana (lunes a domingo) de su fecha de inicio.'),
  date: isoDate.optional().describe('Cualquier fecha de esa semana, en lugar de week.'),
}
const oneOfWeekOrDate = (input: Row) => (input.week === undefined) !== (input.date === undefined)
const weekOrDateMessage = 'Indica week o date (una de las dos).'

const PROGRAM_SELECT = 'id, name, status, weeks, effective_from, training_days ( id, name, order_index, training_exercises ( id, exercise_name, sets, rir, order_index, superset_key ) )'

/** Programa, semana y lo prescrito esa semana (sin los días quitados), con el ajuste actual y la semana de la temporada. */
async function loadWeek(db: Db, coachId: string, input: Row) {
  const { data: program, error } = await db.from('training_programs').select(PROGRAM_SELECT)
    .eq('id', input.program_id).eq('coach_id', coachId).eq('client_id', input.client_id).maybeSingle()
  if (error) throw new Error('No se ha podido leer el programa.')
  if (!program) throw new Error('No se ha encontrado ese programa de fuerza en este cliente.')
  const weeks = Number(program.weeks) || 4
  const week = input.week ?? programWeekOfDate(program.effective_from, input.date)
  if (!week || week > weeks) throw new Error(`Esa semana no está en el programa: va de la semana 1 a la ${weeks}.`)
  const range = programWeekRange(program.effective_from, week)

  const [skipsResult, adjustmentResult, seasonResult] = await Promise.all([
    db.from('strength_day_week_skips').select('day_id').eq('client_id', input.client_id).eq('program_id', program.id).eq('week_index', week),
    db.from('strength_week_adjustments').select('id, sets_mode, sets_value, rir_delta, note, updated_at')
      .eq('client_id', input.client_id).eq('program_id', program.id).eq('week_index', week).maybeSingle(),
    db.from('season_plans').select('id, season_weeks ( week_start, week_type, season_week_targets ( discipline, target_sessions, target_sets, target_rir ) )')
      .eq('coach_id', coachId).eq('client_id', input.client_id).eq('status', 'active').maybeSingle(),
  ])
  if (adjustmentResult.error) throw new Error('No se ha podido leer el ajuste de la semana.')
  const skipped = new Set((skipsResult.data ?? []).map((row: Row) => row.day_id))

  const days = [...program.training_days ?? []]
    .filter((day: Row) => !skipped.has(day.id))
    .sort((a: Row, b: Row) => (a.order_index ?? 0) - (b.order_index ?? 0))
  const exercises = days.flatMap((day: Row) => {
    const ordered = [...day.training_exercises ?? []].sort((a: Row, b: Row) => (a.order_index ?? 0) - (b.order_index ?? 0))
    const blocks = supersetInfoById(ordered)
    return ordered.map((exercise: Row) => ({ ...exercise, day_name: day.name, block: blocks.get(exercise.id)?.label ?? null }))
  })

  const seasonWeek = (seasonResult.data?.season_weeks ?? []).find((item: Row) => item.week_start === range.start)
  const strengthRow = (seasonWeek?.season_week_targets ?? []).find((row: Row) => row.discipline === 'strength')
  return {
    program,
    week,
    exercises,
    current: adjustmentFromRow(adjustmentResult.data),
    summary: {
      program: { id: program.id, name: program.name, weeks },
      week,
      week_start: range.start,
      week_end: range.end,
      skipped_days: days.length < (program.training_days ?? []).length ? (program.training_days ?? []).length - days.length : 0,
      season_week: seasonWeek
        ? { week_type: seasonWeek.week_type, strength_target: strengthRow ? strengthTarget(strengthRow) : null }
        : null,
    },
  }
}

/** Antes y después de cada ejercicio y de la semana */
export function adjustmentPreview(exercises: Row[], before: Row | null, after: Row | null) {
  return {
    exercises: exercises.map((exercise) => {
      const from = adjustExercise(exercise, before as any)
      const to = adjustExercise(exercise, after as any)
      return {
        day: exercise.day_name, name: exercise.exercise_name, block: exercise.block,
        sets_before: from.sets, sets_after: to.sets, rir_before: from.rir, rir_after: to.rir,
      }
    }),
    totals: { before: adjustedTotals(exercises, before as any), after: adjustedTotals(exercises, after as any) },
  }
}

function adjustmentOutput(adjustment: Row | null) {
  return adjustment ? { ...adjustmentToRow(adjustment as any), description: describeAdjustment(adjustment as any) } : null
}

export function registerStrengthAdjustmentTools(server: Server, db: Db, helpers: ToolHelpers = defaultHelpers) {
  const run = createToolRunner(db, helpers)

  server.registerTool('adjust_strength_week', {
    title: 'Ajustar una semana del programa de fuerza',
    description: 'Ajusta una semana del programa de fuerza (descarga o progresión): las series de todos sus ejercicios al X % (sets.mode percent) o sumando/restando N por ejercicio (delta), y el RIR sumando rir_delta, con una nota. Se redondea, nunca baja de 1 serie y en una superserie se aplica igual a cada ejercicio. El programa, las demás semanas y lo ya registrado por el atleta no cambian; el atleta ve las series ajustadas y el aviso «Semana de descarga» con is_deload true o si la temporada marca descarga. Para notas de la semana o cambios de un ejercicio concreto, plan_strength_week. Si es la semana en curso o una futura, al atleta le llega un aviso de que su entrenamiento ha cambiado (notifies_athlete). Úsalo solo cuando el entrenador lo pida: enséñale antes el resultado con dry_run true. Sustituye el ajuste que hubiera; se quita con remove_strength_week_adjustment.',
    inputSchema: z.strictObject({
      ...target,
      sets: z.strictObject({
        mode: z.enum(['same', 'percent', 'delta']).describe('same: igual; percent: al value %; delta: suma value por ejercicio (negativo para quitar).'),
        value: z.number().optional().describe('percent: de 10 a 300; delta: entero de -20 a 20.'),
      }),
      rir_delta: z.number().min(-5).max(5).default(0).describe('RIR que se suma (en medios, por ejemplo 1 o 0.5).'),
      note: z.string().trim().max(300).optional().describe('Nota para el entrenador; el atleta no la ve.'),
      is_deload: z.boolean().optional().describe('true: es una descarga y el atleta ve «Semana de descarga». Si no se indica, se queda como estaba.'),
      dry_run: z.boolean().default(false).describe('true: devuelve el antes y el después sin guardar.'),
    }).refine(oneOfWeekOrDate, weekOrDateMessage),
    annotations: idempotentWriteAnnotations,
  }, (input: Row) => run('adjust_strength_week', { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se ha podido ajustar la semana.' },
    async ({ coachId, today, log }) => {
      const adjustment = {
        setsMode: input.sets.mode,
        setsValue: input.sets.mode === 'same' ? null : input.sets.value ?? null,
        rirDelta: input.rir_delta ?? 0,
        note: input.note ?? null,
        ...(input.is_deload !== undefined ? { isDeload: input.is_deload } : {}),
      }
      const problem = adjustmentError(adjustment as any)
      if (problem) throw new Error(problem)
      const { program, week, exercises, current, summary } = await loadWeek(db, coachId, input)
      log.record_id = program.id
      const preview = adjustmentPreview(exercises, current, adjustment)
      const result = {
        ...summary,
        adjustment: adjustmentOutput(adjustment),
        previous_adjustment: adjustmentOutput(current),
        ...preview,
        note: 'Lo que el atleta ya ha registrado no cambia.',
      }
      if (input.dry_run) return { saved: false, notifies_athlete: false, ...result }

      const { error } = await db.from('strength_week_adjustments').upsert({
        coach_id: coachId, client_id: input.client_id, program_id: program.id, week_index: week,
        ...adjustmentToRow(adjustment as any),
      }, { onConflict: 'program_id,week_index' })
      if (error) throw new Error('No se ha podido ajustar la semana. No se guardó ningún cambio.')
      // Al atleta le llega el aviso, como al quitar un día, solo si es la semana en curso o una futura
      return { saved: true, notifies_athlete: shouldNotifyAdjustment(summary.week_end, today), ...result }
    }))

  server.registerTool('remove_strength_week_adjustment', {
    title: 'Quitar el ajuste de una semana de fuerza',
    description: 'Quita el ajuste de una semana del programa de fuerza (adjust_strength_week): esa semana vuelve a lo que prescribe el programa. Lo ya registrado no cambia. Con dry_run devuelve el antes y el después sin guardar.',
    inputSchema: z.strictObject({
      ...target,
      dry_run: z.boolean().default(false),
    }).refine(oneOfWeekOrDate, weekOrDateMessage),
    annotations: idempotentWriteAnnotations,
  }, (input: Row) => run('remove_strength_week_adjustment', { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se ha podido quitar el ajuste.' },
    async ({ coachId, today, log }) => {
      const { program, week, exercises, current, summary } = await loadWeek(db, coachId, input)
      log.record_id = program.id
      const result = { ...summary, previous_adjustment: adjustmentOutput(current), ...adjustmentPreview(exercises, current, null) }
      if (input.dry_run || !current) return { saved: false, removed: false, had_adjustment: Boolean(current), notifies_athlete: false, ...result }
      const { error } = await db.from('strength_week_adjustments').delete()
        .eq('coach_id', coachId).eq('client_id', input.client_id).eq('program_id', program.id).eq('week_index', week)
      if (error) throw new Error('No se ha podido quitar el ajuste. No se guardó ningún cambio.')
      return { saved: true, removed: true, had_adjustment: true, notifies_athlete: shouldNotifyAdjustment(summary.week_end, today), ...result }
    }))
}
