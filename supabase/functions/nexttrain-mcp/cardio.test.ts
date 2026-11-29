import assert from 'node:assert/strict'
import { registerCardioTools } from './cardio.ts'
import { outputSchemas } from './output-schemas.ts'
import { buildCardioSessionView, cardioViewToLines } from '../../../src/lib/cardio/session-view.js'
import { cardioPlanInput } from '../../../src/lib/cardio/plan-model.js'

const client = '11111111-1111-4111-8111-111111111111'
const coach = '22222222-2222-4222-8222-222222222222'
const sessionId = '33333333-3333-4333-8333-333333333333'
const foreign = '44444444-4444-4444-8444-444444444444'
const skiErgId = '55555555-5555-4555-8555-555555555555'
const updated = '2026-10-15T10:00:00.123456+00:00'

const v2Examples: Array<{ key: string; row: any }> = JSON.parse(await Deno.readTextFile(new URL('../../../scripts/fixtures/cardio/v2-examples.json', import.meta.url)))

function legacySession() {
  return { id: sessionId, client_id: client, coach_id: coach,
    updated_at: updated, name: 'Series antiguas', activity_type: 'Running', training_type: 'series', scheduled_date: '2026-10-15',
    description: 'Original', target_distance_km: 4.75, target_duration_min: 20.5, coach_notes: null, notes: null,
    structure: { mode: 'structured', trainingType: 'series', aiPlan: { block: 'b1' }, blocks: [{ id: 'original', type: 'intervals', description: '4×1000', sets: 4,
      workDistance: 1, workDuration: 4, restDistance: 0.25, restDuration: 1.5, restType: 'active', restAfterLastRep: false }] },
    planned_structure: null,
    is_completed: true, actual_distance_km: 4.9, actual_duration_min: 22, feedback_notes: 'Buen entreno', strava_activity_id: foreign }
}

function fixture({ thresholds = null as any } = {}) {
  const state: any = { writes: [], race: false, sessions: [legacySession()],
    thresholds: thresholds ? [{ client_id: client, ...thresholds }] : [],
    catalog: [{ id: skiErgId, name: 'SkiErg', is_active: true }, { id: '66666666-6666-4666-8666-666666666666', name: 'Remoergómetro', is_active: true }],
    aliases: [], catalogReads: 0 }
  const db = { from(table: string) {
    const filters: any[] = []
    let update: any, insert: any
    const source = () => table === 'athlete_thresholds' ? state.thresholds
      : table === 'exercise_catalog' ? (state.catalogReads += 1, state.catalog)
        : table === 'exercise_catalog_aliases' ? state.aliases : state.sessions
    const query: any = {
      select() { return query }, eq(key: string, value: any) { filters.push([key, value]); return query },
      is(key: string, value: any) { filters.push([key, value]); return query },
      update(value: any) { update = value; return query }, insert(value: any) { insert = value; return query },
      single() { return query.maybeSingle() },
      then(resolve: any) { return Promise.resolve({ data: source().filter((row: any) => filters.every(([key, value]) => row[key] === value)), error: null }).then(resolve) },
      maybeSingle() {
        if (state.race && update) state.sessions[0].updated_at = '2026-10-15T11:00:00Z'
        let row = source().find((row: any) => filters.every(([key, value]) => row[key] === value))
        if (insert) { row = { id: foreign, updated_at: updated, ...insert }; state.sessions.push(row); state.writes.push(insert) }
        if (update && row) { Object.assign(row, update); state.writes.push(update) }
        return Promise.resolve({ data: row ? structuredClone(row) : null, error: null })
      },
    }
    return query
  } }
  const registered = new Map<string, any>()
  registerCardioTools({ registerTool(name: string, config: any, run: any) { registered.set(name, { config, run }) } }, db, {
    resolveCoach: async (_db: any, id?: string) => { if (id && id !== coach) throw new Error('Espacio no autorizado'); return { coachId: coach } },
    requireClient: async (_db: any, space: string, id: string) => { if (space !== coach || id !== client) throw new Error('Cliente no autorizado') },
    jsonResult: (data: any) => ({ data }), toolError: (error: string) => ({ error }), audit() {},
    now: () => new Date('2026-11-28T10:00:00Z'),
  })
  return { state, async run(name: string, value: any) {
    const tool = registered.get(name)
    const result = await tool.run(tool.config.inputSchema.parse(value))
    // Lo que se devuelve con éxito debe cumplir el outputSchema que el SDK valida.
    if (result.data) outputSchemas[name].parse(JSON.parse(JSON.stringify(result.data)))
    return result
  } }
}

/** Entrada del MCP para un ejemplo del diseño (§3.4): sin estimate, context, blocks ni version. */
function exampleInput(key: string) {
  const { row } = v2Examples.find((item) => item.key === key)!
  const { sport, sessionType, description, declared, pool_length_m, sections } = row.structure
  return { name: row.name, planning_mode: 'structured', sport, ...(sessionType ? { session_type: sessionType } : {}), description,
    ...(declared ? { declared } : {}), ...(pool_length_m ? { pool_length_m } : {}), sections }
}

function webView(row: any) {
  return cardioViewToLines(buildCardioSessionView(cardioPlanInput(row, { audience: 'athlete' })))
}

Deno.test('creation needs a mode or a plan, and quick stays as free text', async () => {
  const { run, state } = fixture()
  const input = { client_id: client, name: 'Rodaje', scheduled_date: '2026-10-16', description: 'Rodaje fácil' }
  assert.match((await run('schedule_cardio_session', input)).error, /planning_mode/)
  const { data } = await run('schedule_cardio_session', { ...input, planning_mode: 'quick' })
  assert.equal(data.session.planned_structure, undefined)
  assert.equal(state.sessions[1].planned_structure, null)
  assert.equal(state.sessions[1].structure.mode, 'free_text')
  assert.equal(state.sessions[1].structure.sport, 'run')
  assert.equal(data.stored_version, 1)
  assert.deepEqual(data.athlete_view, ['Carrera', 'Rodaje', 'Rodaje fácil'])
  assert.equal(state.writes.length, 1)
  await assert.rejects(() => run('schedule_cardio_session', { ...input, planning_mode: 'quick', scheduled_date: '2026-02-30' }))
})

Deno.test('read of an old session exposes steps with ids, the athlete view and an optimistic version', async () => {
  const { run } = fixture()
  const { data } = await run('get_cardio_session', { client_id: client, session_id: sessionId })
  assert.equal(data.stored_version, 1)
  assert.equal(data.editable_plan.planning_mode, 'structured')
  const repeat = data.editable_plan.sections[0].items[0]
  assert.equal(repeat.type, 'repeat')
  assert.equal(repeat.times, 4)
  assert.equal(repeat.skip_last_recovery, true)
  assert.deepEqual(repeat.items[0].duration, { type: 'distance', value: 1000 })
  assert.deepEqual(repeat.items[1].duration, { type: 'distance', value: 250 })
  assert.ok(!('aiPlan' in data.editable_plan))
  assert.ok(data.athlete_view.includes('4 veces:'))
  assert.equal(data.totals.metrics_text, '4,8 km · 21 min')
  assert.equal(data.expected_updated_at, updated)
  assert.ok(!('structure' in data.session))
})

Deno.test('preview is read-only and old blocks become steps with all active recoveries', async () => {
  const { run, state } = fixture()
  const result = await run('preview_cardio_session', { client_id: client, planning_mode: 'structured', blocks: [
    { type: 'intervals', repetitions: 4, distance_per_rep_m: 1000, duration_per_rep_seconds: 240,
      recovery_seconds: 90, recovery_distance_m: 250, recovery_type: 'active' },
  ] })
  assert.equal(result.data.totals.target_distance_km, 4.75)
  assert.equal(result.data.totals.target_duration_min, 20.5)
  assert.equal(result.data.stored_version, 2)
  assert.equal(result.data.saved, false)
  assert.equal(state.writes.length, 0)
})

Deno.test('editing repetitions moves the session to steps in place, keeps aiPlan and never touches results or Strava', async () => {
  const { run, state } = fixture()
  const read = await run('get_cardio_session', { client_id: client, session_id: sessionId })
  const before = webView(state.sessions[0])
  // Sin cambios: misma vista para el atleta, ya en el formato nuevo.
  const same = await run('update_cardio_session', { client_id: client, session_id: sessionId, expected_updated_at: updated, ...read.data.editable_plan })
  assert.equal(same.data.stored_version, 2)
  assert.deepEqual(same.data.athlete_view, before)
  assert.deepEqual(state.sessions[0].structure.aiPlan, { block: 'b1' })
  const sections = structuredClone(same.data.editable_plan.sections)
  sections[0].items[0].times = 5
  const { data } = await run('update_cardio_session', { client_id: client, session_id: sessionId, expected_updated_at: state.sessions[0].updated_at, sections })
  assert.equal(data.session.id, sessionId)
  assert.equal(data.session.target_distance_km, 6)
  assert.equal(data.session.target_duration_min, 26)
  assert.equal(data.session.actual_distance_km, 4.9)
  assert.equal(data.session.actual_duration_min, 22)
  assert.equal(data.session.is_completed, true)
  assert.equal(state.sessions[0].strava_activity_id, foreign)
  assert.equal(state.sessions[0].feedback_notes, 'Buen entreno')
  assert.equal(state.sessions.length, 1)
  for (const write of state.writes) {
    assert.ok(!('is_completed' in write))
    assert.ok(!('actual_distance_km' in write))
  }
})

Deno.test('get then update with the unchanged editable plan leaves the same stored JSON and keeps unknown keys of kept steps', async () => {
  const { run, state } = fixture({ thresholds: { run_lthr: 170, run_threshold_pace_sec: 270, hr_zone_method: 'friel_lthr' } })
  const created = await run('schedule_cardio_session', { client_id: client, scheduled_date: '2026-12-03', ...exampleInput('umbral-3x3') })
  const row = state.sessions[1]
  assert.ok(row.structure.context.easy_pace_s_per_km > 0)
  assert.deepEqual(created.data.athlete_view, webView(row))
  // Claves que el esquema no conoce (de la web o de versiones futuras) en un paso que sigue.
  row.structure.sections[1].items[0].items[0].garmin_step = 7
  row.planned_structure = structuredClone(row.structure)
  const stored = structuredClone(row.structure)
  const read = await run('get_cardio_session', { client_id: client, session_id: foreign })
  assert.ok(!JSON.stringify(read.data.editable_plan).includes('garmin_step'))
  assert.ok(!('context' in read.data.editable_plan) && !('estimate' in read.data.editable_plan))
  const again = await run('update_cardio_session', { client_id: client, session_id: foreign, expected_updated_at: row.updated_at, ...read.data.editable_plan })
  assert.deepEqual(state.sessions[1].structure, stored)
  assert.deepEqual(again.data.athlete_view, created.data.athlete_view)
  // Quitar la recuperación: el paso que sigue conserva su clave y el que desaparece se va.
  const sections = structuredClone(read.data.editable_plan.sections)
  sections[1].items[0].items.pop()
  await run('update_cardio_session', { client_id: client, session_id: foreign, expected_updated_at: state.sessions[1].updated_at, sections })
  const work = state.sessions[1].structure.sections[1].items[0].items
  assert.equal(work.length, 1)
  assert.equal(work[0].garmin_step, 7)
})

Deno.test('the five design examples are created by the MCP with the totals of the design', async () => {
  const { run, state } = fixture()
  const expected: Record<string, [number | null, number | null, string]> = {
    'umbral-3x3': [13, 71.9, '≈ 13 km · ≈ 1 h 10 min'],
    'series-2x5x400': [null, 50.2, '4 km + 25 min por tiempo · ≈ 50 min'],
    'rodaje-45': [null, 45, '45 min'],
    'hyrox-simulacion': [null, null, '8 km de carrera + 8 estaciones'],
    'emom-estaciones': [null, 25, '3 estaciones · 25 min'],
  }
  for (const [key, [km, min, metrics]] of Object.entries(expected)) {
    const preview = await run('preview_cardio_session', { client_id: client, ...exampleInput(key) })
    const { data } = await run('schedule_cardio_session', { client_id: client, scheduled_date: '2026-12-03', ...exampleInput(key) })
    assert.equal(data.session.target_distance_km, km, key)
    assert.equal(data.session.target_duration_min, min, key)
    assert.equal(data.totals.metrics_text, metrics, key)
    // La vista previa es la vista de la fila que escribe el MCP, y la de la web.
    assert.deepEqual(preview.data.athlete_view, data.athlete_view, key)
    assert.deepEqual(data.athlete_view, webView(state.sessions.at(-1)), key)
    assert.equal(state.sessions.at(-1).structure.version, 2)
    assert.ok(state.sessions.at(-1).structure.blocks.length > 0)
  }
})

Deno.test('a Hyrox preset brings the standard loads, links the catalogue and leaves partial totals empty', async () => {
  const { run, state } = fixture()
  const preview = await run('preview_cardio_session', { client_id: client, preset: { key: 'hyrox_simulation', division: 'open', category: 'women' } })
  assert.equal(preview.data.suggested_name, 'Simulación Hyrox (Open)')
  assert.ok(preview.data.athlete_view.includes('- Empuje de trineo · 50 m · 102 kg'))
  assert.ok(preview.data.athlete_view.includes('- Wall balls · 100 rep · 4 kg a 2,7 m'))
  assert.ok(preview.data.warnings.some((line: string) => /Cargas estándar de Hyrox/.test(line)))
  const stations = preview.data.editable_plan.sections[1].items.filter((item: any) => item.type === 'station')
  assert.equal(stations.length, 8)
  assert.equal(stations[0].exercise.catalog_id, skiErgId)
  assert.equal(stations[7].exercise.catalog_id, null)
  const { data } = await run('schedule_cardio_session', { client_id: client, name: 'Simulación', scheduled_date: '2026-12-05',
    preset: { key: 'hyrox_simulation', division: 'doubles', category: 'mixed' } })
  const row = state.sessions.at(-1)
  assert.equal(row.activity_type, 'Híbrido')
  assert.equal(row.training_type, 'hybrid')
  assert.equal(row.target_distance_km, null)
  assert.equal(row.target_duration_min, null)
  assert.ok(data.athlete_view.includes('- Empuje de trineo · 50 m · 152 kg'))
  assert.equal(data.totals.metrics_text, '8 km de carrera + 8 estaciones')
  assert.match((await run('preview_cardio_session', { client_id: client, preset: { key: 'hyrox_simulation', division: 'open', category: 'mixed' } })).error, /Dobles/)
})

Deno.test('a planned total cannot contradict an exact total and only counts when the steps are not exact', async () => {
  const { run } = fixture()
  const base = { client_id: client, ...exampleInput('rodaje-45') }
  assert.match((await run('preview_cardio_session', { ...base, target_duration_min: 50 })).error, /suman 45 min/)
  const partial = await run('preview_cardio_session', { ...exampleInput('umbral-3x3'), client_id: client, declared: undefined, target_distance_km: 13.5 })
  assert.equal(partial.data.totals.target_distance_km, 13.5)
  assert.equal(partial.data.editable_plan.declared.distance_m, 13500)
  const bad = await run('preview_cardio_session', { client_id: client, planning_mode: 'structured', sections: [{ kind: 'main', items: [
    { type: 'rest', duration: { type: 'distance', value: 200 } },
    { type: 'repeat', format: 'emom', times: 4, items: [{ type: 'station', duration: { type: 'reps', value: 10 } }] },
  ] }] })
  assert.match(bad.error, /descanso parado no lleva distancia/)
  assert.match(bad.error, /Indica cada cuánto empieza/)
  assert.match(bad.error, /qué ejercicio es la estación/)
})

Deno.test('athlete thresholds give the easy pace estimate and the zone figures, the same as the web', async () => {
  const { run, state } = fixture({ thresholds: { run_lthr: 170, run_threshold_pace_sec: 270, hr_zone_method: 'friel_lthr' } })
  const { data } = await run('schedule_cardio_session', { client_id: client, scheduled_date: '2026-12-03', ...exampleInput('rodaje-45') })
  const context = state.sessions.at(-1).structure.context
  assert.deepEqual(context.zones.hr, [145, 153, 162, 170])
  assert.equal(context.captured_at, '2026-11-28')
  assert.match(data.totals.metrics_text, /^≈ \d+,\d km · 45 min$/)
  assert.ok(data.athlete_view.some((line: string) => line.includes('zona 2 de pulso (145–152 ppm)')))
  assert.equal(data.session.target_duration_min, 45)
})

Deno.test('switching to quick removes the steps and stale derived targets', async () => {
  const { run, state } = fixture()
  assert.match((await run('update_cardio_session', { client_id: client, session_id: sessionId, expected_updated_at: updated, planning_mode: 'quick' })).error, /description/)
  const { data } = await run('update_cardio_session', { client_id: client, session_id: sessionId, expected_updated_at: updated,
    planning_mode: 'quick', description: '40 min suaves', target_duration_min: 40 })
  assert.equal(state.sessions[0].planned_structure, null)
  assert.deepEqual(state.sessions[0].structure.blocks, [])
  assert.deepEqual(state.sessions[0].structure.aiPlan, { block: 'b1' })
  assert.equal(data.session.target_distance_km, null)
  assert.equal(data.session.target_duration_min, 40)
  assert.equal(data.editable_plan.planning_mode, 'quick')
})

Deno.test('name, date, instructions and notes edits keep the plan as it is', async () => {
  const { run, state } = fixture()
  const original = structuredClone(state.sessions[0].structure)
  const { data } = await run('update_cardio_session', { client_id: client, session_id: sessionId, expected_updated_at: updated,
    coach_notes: 'Hidratarse', scheduled_date: '2026-10-17', description: 'Sesión clave' })
  assert.deepEqual(state.sessions[0].structure.blocks, original.blocks)
  assert.equal(state.sessions[0].structure.mode, 'structured')
  assert.equal(state.sessions[0].structure.version, undefined)
  assert.equal(data.session.target_distance_km, 4.75)
  assert.equal(data.session.coach_notes, 'Hidratarse')
  assert.equal(data.session.scheduled_date, '2026-10-17')
  assert.equal(data.session.date, '2026-10-17')
  assert.ok(data.athlete_view.includes('Indicaciones: Sesión clave'))
})

Deno.test('foreign scope, stale versions and a concurrent edit cannot write', async () => {
  const { run, state } = fixture()
  assert.ok((await run('get_cardio_session', { client_id: foreign, session_id: sessionId })).error)
  assert.ok((await run('get_cardio_session', { client_id: client, session_id: sessionId, coach_id: foreign })).error)
  assert.ok((await run('get_cardio_session', { client_id: client, session_id: foreign })).error)
  assert.ok((await run('update_cardio_session', { client_id: client, session_id: sessionId, expected_updated_at: '2026-10-14T10:00:00Z', name: 'Wrong' })).error)
  state.race = true
  assert.ok((await run('update_cardio_session', { client_id: client, session_id: sessionId, expected_updated_at: updated, name: 'Wrong' })).error)
  assert.equal(state.writes.length, 0)
  await assert.rejects(() => run('update_cardio_session', { client_id: client, session_id: sessionId, expected_updated_at: updated, is_completed: false }))
})
