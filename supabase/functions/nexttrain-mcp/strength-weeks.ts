import { z } from 'npm:zod@4.3.6'
import { programWeekOfDate, programWeekRange } from '../../../src/lib/training/strength-week-skips.js'
import { supersetInfoById } from '../../../src/lib/training/supersets.js'
import { adjustmentError, adjustmentToRow, describeAdjustment, shouldNotifyAdjustment } from '../../../src/lib/training/week-adjustments.js'
import {
  buildWeekPlan, dayNote, exerciseForWeek, exerciseOverride, isEmptyOverride, MAX_WEEK_NOTE, parseOverrideInput,
  weekAdjustment, weekHasChanges, weekNote,
} from '../../../src/lib/training/week-planning.js'
import { createToolRunner, type Db, defaultHelpers, idempotentWriteAnnotations, isoDate, readOnlyAnnotations, type Row, type ToolHelpers } from './shared.ts'

// Planificar el programa de fuerza por semanas (NXT-196), con las mismas reglas
// que la web (src/lib/training/week-planning.js): plantilla → ajuste de la
// semana (descarga, strength_week_adjustments) → lo concreto de cada ejercicio
// esa semana (strength_exercise_week_overrides), que manda. Notas para el
// atleta de la semana o de un día (strength_week_notes). Lo ya registrado por
// el atleta no cambia.

type Server = any

const optionalCoachId = z.string().uuid().optional().describe('Solo hace falta si el entrenador pertenece a más de un espacio de trabajo.')

const target = {
  coach_id: optionalCoachId,
  client_id: z.string().uuid(),
  program_id: z.string().uuid().describe('Programa de fuerza (get_program_history o list_client_schedule).'),
  week: z.number().int().min(1).max(52).optional().describe('Semana del programa: la 1 es la semana (lunes a domingo) de su fecha de inicio.'),
  date: isoDate.optional().describe('Cualquier fecha de esa semana, en lugar de week.'),
}
const oneOfWeekOrDate = (input: Row) => (input.week === undefined) !== (input.date === undefined)
const weekOrDateMessage = 'Indica week o date (una de las dos).'

/** Programa con sus días, ejercicios y todo lo de sus semanas. */
async function loadProgram(db: Db, coachId: string, input: Row) {
  const { data: program, error } = await db.from('training_programs').select('id, name, status, weeks, effective_from')
    .eq('id', input.program_id).eq('coach_id', coachId).eq('client_id', input.client_id).maybeSingle()
  if (error) throw new Error('No se ha podido leer el programa.')
  if (!program) throw new Error('No se ha encontrado ese programa de fuerza en este cliente.')
  const weeks = Number(program.weeks) || 4
  const week = input.week ?? programWeekOfDate(program.effective_from, input.date)
  if (!week || week > weeks) throw new Error(`Esa semana no está en el programa: va de la semana 1 a la ${weeks}.`)

  const [days, exercises, skips, adjustments, notes, overrides] = await Promise.all([
    db.from('training_days').select('id, name, order_index').eq('program_id', program.id),
    db.from('training_exercises').select('id, day_id, exercise_name, sets, reps, rir, order_index, superset_key').eq('program_id', program.id),
    db.from('strength_day_week_skips').select('day_id, week_index').eq('client_id', input.client_id).eq('program_id', program.id),
    db.from('strength_week_adjustments').select('week_index, sets_mode, sets_value, rir_delta, is_deload, note').eq('program_id', program.id),
    db.from('strength_week_notes').select('id, week_index, day_id, note').eq('program_id', program.id),
    db.from('strength_exercise_week_overrides').select('exercise_id, week_index, sets, reps, rir, note').eq('program_id', program.id),
  ])
  for (const result of [days, exercises, adjustments, notes, overrides]) {
    if (result.error) throw new Error('No se ha podido leer la planificación de la semana.')
  }
  return {
    program,
    week,
    weeks,
    days: [...days.data ?? []].sort((a: Row, b: Row) => (a.order_index ?? 0) - (b.order_index ?? 0)),
    exercises: (exercises.data ?? []) as Row[],
    skipped: new Set((skips.data ?? []).filter((row: Row) => row.week_index === week).map((row: Row) => row.day_id)),
    rows: { adjustments: adjustments.data ?? [], notes: notes.data ?? [], overrides: overrides.data ?? [] },
  }
}

function adjustmentOutput(adjustment: Row | null) {
  return adjustment
    ? { ...adjustmentToRow(adjustment as any), is_deload: Boolean(adjustment.isDeload), description: describeAdjustment(adjustment as any) }
    : null
}

/** La semana tal y como la ve el atleta, día a día (con lo de la plantilla al lado). */
function weekView(loaded: Awaited<ReturnType<typeof loadProgram>>, plan: ReturnType<typeof buildWeekPlan>) {
  const { program, week, weeks, days, exercises, skipped } = loaded
  const range = programWeekRange(program.effective_from, week)
  const adjustment = weekAdjustment(plan, week)
  return {
    program: { id: program.id, name: program.name, weeks },
    week,
    week_start: range.start,
    week_end: range.end,
    is_deload: Boolean(adjustment?.isDeload),
    adjustment: adjustmentOutput(adjustment),
    week_note: weekNote(plan, week),
    days: days.map((day: Row) => {
      const ordered = exercises.filter((exercise) => exercise.day_id === day.id)
        .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
      const blocks = supersetInfoById(ordered)
      return {
        day_id: day.id,
        name: day.name,
        skipped_this_week: skipped.has(day.id),
        note: dayNote(plan, week, day.id),
        exercises: ordered.map((exercise) => {
          const values = exerciseForWeek(exercise, week, plan)
          return {
            exercise_id: exercise.id,
            block: blocks.get(exercise.id)?.label ?? null,
            name: exercise.exercise_name,
            template: values.template,
            this_week: { sets: values.sets, reps: values.reps, rir: values.rir },
            changed: values.changed,
            set_by_hand: values.overridden,
            note: values.note,
          }
        }),
      }
    }),
    weeks_with_changes: Array.from({ length: weeks }, (_, index) => index + 1).filter((value) => weekHasChanges(plan, value)),
  }
}

const exerciseChange = z.strictObject({
  exercise_id: z.string().uuid(),
  sets: z.number().int().min(1).max(30).nullable().optional().describe('Series solo esta semana; null vuelve a lo de la plantilla.'),
  reps: z.string().trim().max(20).nullable().optional().describe('Reps solo esta semana (texto, por ejemplo «6-8»); null vuelve a la plantilla.'),
  rir: z.number().min(0).max(10).nullable().optional().describe('RIR solo esta semana (en medios); null vuelve a la plantilla.'),
  note: z.string().trim().max(300).nullable().optional().describe('Nota para el atleta solo esta semana; null la quita.'),
  reset: z.boolean().optional().describe('true: el ejercicio vuelve a la plantilla esta semana (quita todo lo anterior).'),
})

export function registerStrengthWeekTools(server: Server, db: Db, helpers: ToolHelpers = defaultHelpers) {
  const run = createToolRunner(db, helpers)

  server.registerTool('get_strength_program_week', {
    title: 'Ver una semana del programa de fuerza',
    description: 'Una semana concreta del programa de fuerza tal y como la ve el atleta: si es de descarga, el ajuste de toda la semana, la nota de la semana y de cada día y, por ejercicio, lo de la plantilla (template) y lo de esta semana (this_week: series, reps y RIR), con su nota. weeks_with_changes lista las semanas que no son como la plantilla. Para cambiarla, plan_strength_week.',
    inputSchema: z.strictObject(target).refine(oneOfWeekOrDate, weekOrDateMessage),
    annotations: readOnlyAnnotations,
  }, (input: Row) => run('get_strength_program_week', { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se ha podido leer la semana.' },
    async ({ coachId, log }) => {
      const loaded = await loadProgram(db, coachId, input)
      log.record_id = loaded.program.id
      return weekView(loaded, buildWeekPlan(loaded.rows))
    }))

  server.registerTool('plan_strength_week', {
    title: 'Planificar una semana del programa de fuerza',
    description: 'Cambia una sola semana del programa de fuerza sin tocar la plantilla ni las demás semanas: la descarga de toda la semana (deload: series al X % o ±N por ejercicio y RIR +N; is_deload true hace que el atleta vea «Semana de descarga»; "remove" la quita), la nota de la semana y de cada día para el atleta, y las series, reps, RIR y nota de ejercicios concretos solo esa semana (lo de un ejercicio manda sobre la descarga). En exercises, un campo que no envías se queda como estaba, null lo devuelve a la plantilla y reset true deja el ejercicio como la plantilla. reset_week true devuelve toda la semana a la plantilla antes de aplicar lo demás. Lo ya registrado por el atleta no cambia. Si es la semana en curso o una futura, al atleta le llega un aviso de que su entrenamiento ha cambiado (notifies_athlete). Úsalo cuando el entrenador lo pida y enséñale antes el resultado con dry_run true.',
    inputSchema: z.strictObject({
      ...target,
      reset_week: z.boolean().optional(),
      deload: z.union([
        z.literal('remove'),
        z.strictObject({
          sets: z.strictObject({
            mode: z.enum(['same', 'percent', 'delta']).describe('same: igual; percent: al value %; delta: suma value por ejercicio (negativo para quitar).'),
            value: z.number().optional().describe('percent: de 10 a 300; delta: entero de -20 a 20.'),
          }),
          rir_delta: z.number().min(-5).max(5).default(0).describe('RIR que se suma a todos los ejercicios (en medios).'),
          is_deload: z.boolean().default(true).describe('true: el atleta ve «Semana de descarga». false para una progresión (por ejemplo +1 serie).'),
        }),
      ]).optional().describe('Ajuste de toda la semana. Por ejemplo, descarga: { sets: { mode: "percent", value: 60 }, rir_delta: 1 }.'),
      week_note: z.string().trim().max(MAX_WEEK_NOTE).nullable().optional().describe('Nota de la semana para el atleta; null o vacía la quita.'),
      day_notes: z.array(z.strictObject({
        day_id: z.string().uuid(),
        note: z.string().trim().max(MAX_WEEK_NOTE).nullable().describe('Nota del día esa semana para el atleta; null o vacía la quita.'),
      })).max(14).optional(),
      exercises: z.array(exerciseChange).max(80).optional(),
      dry_run: z.boolean().default(false).describe('true: devuelve el antes y el después sin guardar.'),
    }).refine(oneOfWeekOrDate, weekOrDateMessage),
    annotations: idempotentWriteAnnotations,
  }, (input: Row) => run('plan_strength_week', { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se ha podido planificar la semana.' },
    async ({ coachId, log, today }) => {
      const loaded = await loadProgram(db, coachId, input)
      const { program, week } = loaded
      log.record_id = program.id
      const before = buildWeekPlan(loaded.rows)
      const dayIds = new Set(loaded.days.map((day: Row) => day.id))
      const exerciseIds = new Set(loaded.exercises.map((exercise) => exercise.id))

      // Todo se comprueba antes de escribir nada
      const reset = Boolean(input.reset_week)
      const rows = {
        adjustments: loaded.rows.adjustments.filter((row: Row) => !(reset && row.week_index === week)),
        notes: loaded.rows.notes.filter((row: Row) => !(reset && row.week_index === week)),
        overrides: loaded.rows.overrides.filter((row: Row) => !(reset && row.week_index === week)),
      }
      let adjustmentWrite: Row | 'remove' | null = reset ? 'remove' : null
      if (input.deload === 'remove') adjustmentWrite = 'remove'
      else if (input.deload) {
        const adjustment = {
          setsMode: input.deload.sets.mode,
          setsValue: input.deload.sets.mode === 'same' ? null : input.deload.sets.value ?? null,
          rirDelta: input.deload.rir_delta ?? 0,
          isDeload: input.deload.is_deload ?? true,
        }
        const problem = adjustmentError(adjustment as any)
        if (problem) throw new Error(problem)
        adjustmentWrite = adjustment
      }
      if (adjustmentWrite) {
        rows.adjustments = rows.adjustments.filter((row: Row) => row.week_index !== week)
        if (adjustmentWrite !== 'remove') {
          const { note: _note, ...row } = adjustmentToRow(adjustmentWrite as any)
          rows.adjustments.push({ week_index: week, ...row })
        }
      }

      const noteWrites: Array<{ dayId: string | null; note: string | null }> = []
      if (input.week_note !== undefined) noteWrites.push({ dayId: null, note: input.week_note?.trim() || null })
      for (const item of input.day_notes ?? []) {
        if (!dayIds.has(item.day_id)) throw new Error('Uno de los días no pertenece a este programa.')
        noteWrites.push({ dayId: item.day_id, note: item.note?.trim() || null })
      }
      for (const write of noteWrites) {
        rows.notes = rows.notes.filter((row: Row) => !(row.week_index === week && (row.day_id ?? null) === write.dayId))
        if (write.note) rows.notes.push({ week_index: week, day_id: write.dayId, note: write.note })
      }

      const overrideWrites: Array<{ exerciseId: string; value: Row | null }> = []
      for (const change of input.exercises ?? []) {
        if (!exerciseIds.has(change.exercise_id)) throw new Error('Uno de los ejercicios no pertenece a este programa.')
        const current = change.reset || reset ? null : exerciseOverride(before, week, change.exercise_id)
        const merged = {
          sets: change.sets !== undefined ? change.sets : current?.sets ?? null,
          reps: change.reps !== undefined ? change.reps : current?.reps ?? null,
          rir: change.rir !== undefined ? change.rir : current?.rir ?? null,
          note: change.note !== undefined ? change.note : current?.note ?? null,
        }
        const parsed = parseOverrideInput(merged)
        if (parsed.error) throw new Error(parsed.error)
        const value = isEmptyOverride(parsed.value) ? null : parsed.value
        overrideWrites.push({ exerciseId: change.exercise_id, value })
        rows.overrides = rows.overrides.filter((row: Row) => !(row.week_index === week && row.exercise_id === change.exercise_id))
        if (value) rows.overrides.push({ exercise_id: change.exercise_id, week_index: week, ...value })
      }

      const after = buildWeekPlan(rows)
      const preview = weekView(loaded, after)
      const changes = loaded.exercises
        .map((exercise) => {
          const from = exerciseForWeek(exercise, week, before)
          const to = exerciseForWeek(exercise, week, after)
          return { exercise_id: exercise.id, name: exercise.exercise_name, before: { sets: from.sets, reps: from.reps, rir: from.rir, note: from.note }, after: { sets: to.sets, reps: to.reps, rir: to.rir, note: to.note } }
        })
        .filter((item) => JSON.stringify(item.before) !== JSON.stringify(item.after))
      const result = { ...preview, changes, note: 'La plantilla, las demás semanas y lo que el atleta ya ha registrado no cambian.' }
      if (input.dry_run) return { saved: false, notifies_athlete: false, ...result }

      const fail = () => { throw new Error('No se ha podido guardar la semana. Revisa con get_strength_program_week qué se guardó.') }
      const owner = { coach_id: coachId, client_id: input.client_id, program_id: program.id, week_index: week }
      if (reset) {
        for (const table of ['strength_week_notes', 'strength_exercise_week_overrides']) {
          const { error } = await db.from(table).delete().eq('program_id', program.id).eq('week_index', week)
          if (error) fail()
        }
      }
      if (adjustmentWrite === 'remove') {
        const { error } = await db.from('strength_week_adjustments').delete().eq('program_id', program.id).eq('week_index', week)
        if (error) fail()
      } else if (adjustmentWrite) {
        // La nota del ajuste es del entrenador: si ya había una, se conserva
        const { note: _note, ...row } = adjustmentToRow(adjustmentWrite as any)
        const { error } = await db.from('strength_week_adjustments').upsert({ ...owner, ...row }, { onConflict: 'program_id,week_index' })
        if (error) fail()
      }
      for (const write of noteWrites) {
        let remove = db.from('strength_week_notes').delete().eq('program_id', program.id).eq('week_index', week)
        remove = write.dayId ? remove.eq('day_id', write.dayId) : remove.is('day_id', null)
        const { error } = await remove
        if (error) fail()
        if (write.note) {
          const { error: insertError } = await db.from('strength_week_notes').insert({ ...owner, day_id: write.dayId, note: write.note })
          if (insertError) fail()
        }
      }
      for (const write of overrideWrites) {
        const { error } = write.value
          ? await db.from('strength_exercise_week_overrides').upsert({ ...owner, exercise_id: write.exerciseId, ...write.value }, { onConflict: 'exercise_id,week_index' })
          : await db.from('strength_exercise_week_overrides').delete().eq('exercise_id', write.exerciseId).eq('week_index', week)
        if (error) fail()
      }
      // Aviso al atleta solo si es la semana en curso o una futura, como adjust_strength_week
      return { saved: true, notifies_athlete: shouldNotifyAdjustment(preview.week_end, today), ...result }
    }))
}
