import assert from 'node:assert/strict'
import { registerStrengthWeekTools } from './strength-weeks.ts'
import { outputSchemas } from './output-schemas.ts'

const coach = '22222222-2222-4222-8222-222222222222'
const client = '11111111-1111-4111-8111-111111111111'
const program = '44444444-4444-4444-8444-444444444444'
const dayA = '55555555-5555-4555-8555-555555555555'
const dayB = '66666666-6666-4666-8666-666666666666'
const squat = '77777777-7777-4777-8777-777777777771'
const row = '77777777-7777-4777-8777-777777777772'
const bench = '77777777-7777-4777-8777-777777777773'

// Programa de 4 semanas desde el lunes 2 de noviembre: la semana 3 va del 16 al 22.
function fixture(extra: Record<string, any[]> = {}) {
  const tables: Record<string, any[]> = {
    training_programs: [{ id: program, coach_id: coach, client_id: client, name: 'Fuerza 5x5', status: 'active', weeks: 4, effective_from: '2026-11-02' }],
    training_days: [{ id: dayA, program_id: program, name: 'Día A', order_index: 1 }, { id: dayB, program_id: program, name: 'Día B', order_index: 2 }],
    training_exercises: [
      { id: squat, program_id: program, day_id: dayA, exercise_name: 'Sentadilla', sets: 5, reps: '5', rir: 2, order_index: 1, superset_key: null },
      { id: row, program_id: program, day_id: dayA, exercise_name: 'Remo', sets: 3, reps: '8-10', rir: null, order_index: 2, superset_key: null },
      { id: bench, program_id: program, day_id: dayB, exercise_name: 'Press banca', sets: 4, reps: '6', rir: 1.5, order_index: 1, superset_key: null },
    ],
    strength_day_week_skips: [],
    strength_week_adjustments: [],
    strength_week_notes: [],
    strength_exercise_week_overrides: [],
    ...extra,
  }
  const writes: any[] = []
  const db = {
    from(table: string) {
      let action: 'select' | 'insert' | 'delete' | 'upsert' = 'select'
      let payload: any = null
      let conflict: string[] = []
      const filters: Array<(item: any) => boolean> = []
      const matched = () => (tables[table] ?? []).filter((item) => filters.every((filter) => filter(item)))
      const execute = () => {
        if (action === 'insert') {
          tables[table].push({ ...payload })
          writes.push({ table, action, row: payload })
          return { data: [payload], error: null }
        }
        if (action === 'upsert') {
          const existing = tables[table].find((item) => conflict.every((key) => item[key] === payload[key]))
          if (existing) Object.assign(existing, payload)
          else tables[table].push({ ...payload })
          writes.push({ table, action, row: payload })
          return { data: [payload], error: null }
        }
        const rows = matched()
        if (action === 'delete') {
          tables[table] = tables[table].filter((item) => !rows.includes(item))
          writes.push({ table, action, count: rows.length })
        }
        return { data: rows, error: null }
      }
      const query: any = {
        select() { return query }, order() { return query },
        insert(value: any) { action = 'insert'; payload = value; return query },
        upsert(value: any, options: any) { action = 'upsert'; payload = value; conflict = String(options.onConflict).split(','); return query },
        delete() { action = 'delete'; return query },
        eq(key: string, value: unknown) { filters.push((item) => item[key] === value); return query },
        is(key: string, value: unknown) { filters.push((item) => (item[key] ?? null) === value); return query },
        in(key: string, values: unknown[]) { filters.push((item) => values.includes(item[key])); return query },
        maybeSingle() { const { data, error } = execute(); return Promise.resolve({ data: data?.[0] ?? null, error }) },
        then(resolve: any) { return Promise.resolve(execute()).then(resolve) },
      }
      return query
    },
  }
  const tools = new Map<string, any>()
  registerStrengthWeekTools({ registerTool: (name: string, config: any, run: any) => tools.set(name, { config, run }) }, db, {
    resolveCoach: async () => ({ coachId: coach, timeZone: 'Europe/Madrid' }),
    requireClient: async (_db: any, space: string, id: string) => { if (space !== coach || id !== client) throw new Error('Cliente no encontrado en el espacio del entrenador.') },
    jsonResult: (data: any) => ({ data }), toolError: (message: string) => ({ error: message }), audit() {},
  })
  const parse = (name: string, input: any) => tools.get(name).config.inputSchema.parse(input)
  async function run(name: string, input: any) {
    const result = await tools.get(name).run(parse(name, input))
    if (result.data) outputSchemas[name].parse(JSON.parse(JSON.stringify(result.data)))
    return result
  }
  return { run, parse, tables, writes }
}

const exerciseOf = (data: any, id: string) => data.days.flatMap((day: any) => day.exercises).find((exercise: any) => exercise.exercise_id === id)

Deno.test('plan_strength_week previews a deload week with notes and one exercise, and saves only when asked', async () => {
  const { run, writes, tables } = fixture()
  const input = {
    client_id: client, program_id: program, date: '2026-11-18',
    deload: { sets: { mode: 'percent', value: 60 }, rir_delta: 1 },
    week_note: 'Semana suave',
    day_notes: [{ day_id: dayA, note: 'Calienta bien la cadera' }],
    exercises: [{ exercise_id: squat, sets: 3, note: 'Sin cinturón' }],
  }
  const preview = await run('plan_strength_week', { ...input, dry_run: true })
  assert.equal(preview.data.saved, false)
  assert.equal(writes.length, 0)
  assert.equal(preview.data.week, 3)
  assert.equal(preview.data.is_deload, true)
  assert.equal(preview.data.adjustment.description, 'Series al 60 % · RIR +1')
  assert.equal(preview.data.week_note, 'Semana suave')
  assert.equal(preview.data.days[0].note, 'Calienta bien la cadera')
  assert.deepEqual(exerciseOf(preview.data, squat).this_week, { sets: 3, reps: '5', rir: 3 }, 'lo del ejercicio (3) manda sobre el 60 % (3 también) y RIR +1')
  assert.deepEqual(exerciseOf(preview.data, row).this_week, { sets: 2, reps: '8-10', rir: null })
  assert.deepEqual(exerciseOf(preview.data, bench).this_week, { sets: 2, reps: '6', rir: 2.5 })
  assert.equal(preview.data.changes.length, 3)

  const saved = await run('plan_strength_week', input)
  assert.equal(saved.data.saved, true)
  assert.deepEqual(tables.strength_week_adjustments.map((item) => [item.week_index, item.sets_mode, item.sets_value, item.rir_delta, item.is_deload]), [[3, 'percent', 60, 1, true]])
  assert.deepEqual(tables.strength_week_notes.map((item) => [item.week_index, item.day_id, item.note]), [[3, null, 'Semana suave'], [3, dayA, 'Calienta bien la cadera']])
  assert.deepEqual(tables.strength_exercise_week_overrides.map((item) => [item.exercise_id, item.week_index, item.sets, item.reps, item.rir, item.note]), [[squat, 3, 3, null, null, 'Sin cinturón']])
  assert.ok(tables.strength_exercise_week_overrides.every((item) => item.coach_id === coach && item.client_id === client && item.program_id === program))

  // Otra semana sigue como la plantilla
  const week2 = await run('get_strength_program_week', { client_id: client, program_id: program, week: 2 })
  assert.deepEqual(exerciseOf(week2.data, squat).this_week, { sets: 5, reps: '5', rir: 2 })
  assert.deepEqual(week2.data.weeks_with_changes, [3])
})

Deno.test('fields left out stay, null goes back to the template and reset clears the exercise', async () => {
  const { run, tables } = fixture({
    strength_exercise_week_overrides: [{ exercise_id: squat, program_id: program, week_index: 2, sets: 4, reps: '3', rir: 1, note: 'Pesado' }],
  })
  await run('plan_strength_week', { client_id: client, program_id: program, week: 2, exercises: [{ exercise_id: squat, rir: null }] })
  assert.deepEqual(tables.strength_exercise_week_overrides.map((item) => [item.sets, item.reps, item.rir, item.note]), [[4, '3', null, 'Pesado']])
  const view = await run('get_strength_program_week', { client_id: client, program_id: program, week: 2 })
  assert.deepEqual(exerciseOf(view.data, squat).this_week, { sets: 4, reps: '3', rir: 2 })
  assert.deepEqual(exerciseOf(view.data, squat).changed, { sets: true, reps: true, rir: false })

  await run('plan_strength_week', { client_id: client, program_id: program, week: 2, exercises: [{ exercise_id: squat, reset: true }] })
  assert.equal(tables.strength_exercise_week_overrides.length, 0)
})

Deno.test('remove the deload, clear notes and reset the whole week', async () => {
  const { run, tables } = fixture({
    strength_week_adjustments: [{ program_id: program, week_index: 4, sets_mode: 'percent', sets_value: 50, rir_delta: 2, is_deload: true, note: 'del coach' }],
    strength_week_notes: [{ program_id: program, week_index: 4, day_id: null, note: 'Descarga' }, { program_id: program, week_index: 4, day_id: dayB, note: 'Técnica' }],
    strength_exercise_week_overrides: [{ exercise_id: bench, program_id: program, week_index: 4, sets: 2, reps: null, rir: null, note: null }],
  })
  await run('plan_strength_week', { client_id: client, program_id: program, week: 4, deload: 'remove', week_note: null })
  assert.equal(tables.strength_week_adjustments.length, 0)
  assert.deepEqual(tables.strength_week_notes.map((item) => item.note), ['Técnica'])

  await run('plan_strength_week', { client_id: client, program_id: program, week: 4, reset_week: true })
  assert.equal(tables.strength_week_notes.length + tables.strength_exercise_week_overrides.length, 0)
})

Deno.test('a progression is not a deload, and bad input saves nothing', async () => {
  const { run, writes, tables } = fixture()
  const progression = await run('plan_strength_week', { client_id: client, program_id: program, week: 2, deload: { sets: { mode: 'delta', value: 1 }, is_deload: false } })
  assert.equal(progression.data.is_deload, false)
  assert.equal(exerciseOf(progression.data, squat).this_week.sets, 6)
  writes.length = 0

  assert.match((await run('plan_strength_week', { client_id: client, program_id: program, week: 9, week_note: 'x' })).error, /semana 1 a la 4/)
  assert.match((await run('plan_strength_week', { client_id: client, program_id: program, week: 1, deload: { sets: { mode: 'same' } } })).error, /no cambia nada/)
  assert.match((await run('plan_strength_week', { client_id: client, program_id: program, week: 1, exercises: [{ exercise_id: squat, rir: 1.3 }] })).error, /medios/)
  assert.match((await run('plan_strength_week', { client_id: client, program_id: program, week: 1, exercises: [{ exercise_id: '99999999-9999-4999-8999-999999999999', sets: 2 }] })).error, /no pertenece/)
  assert.equal(writes.length, 0)
  assert.equal(tables.strength_week_notes.length, 0)
})
