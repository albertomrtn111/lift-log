import assert from 'node:assert/strict'
import { outputSchemas } from './output-schemas.ts'
import { buildSeasonView, normalizeWeekChanges, phasesToDates, previewTarget, registerSeasonTools } from './season.ts'

const coach = '22222222-2222-4222-8222-222222222222'
const client = '11111111-1111-4111-8111-111111111111'
const seasonId = '66666666-6666-4666-8666-666666666666'
const version = '2026-10-15T10:00:00.123456+00:00'

// Hoy (Europe/Madrid) es el viernes 16 de octubre: la semana 1 es la actual y la 2, futura.
const season = {
  id: seasonId, name: 'Maratón', status: 'active', start_date: '2026-10-12', end_date: '2026-10-25', primary_unit: 'time',
  disciplines: ['strength', 'run', 'bike'], notes: null, updated_at: version, target_event: { id: 'event-1', title: 'Maratón de Valencia', event_date: '2026-12-06' },
  season_phases: [{ name: 'Base', phase_type: 'base', start_date: '2026-10-12', end_date: '2026-10-25', focus: null, sort_order: 0 }],
  season_weeks: [
    { id: 'w2', week_start: '2026-10-19', week_type: 'descarga', notes: 'Suave', season_week_targets: [{ discipline: 'run', target_minutes: 120, target_km: null, target_sessions: null }] },
    { id: 'w1', week_start: '2026-10-12', week_type: 'carga', notes: null, season_week_targets: [
      { discipline: 'run', target_minutes: 180, target_km: null, target_sessions: null },
      { discipline: 'strength', target_minutes: null, target_km: null, target_sessions: 2 },
    ] },
  ],
}

// Con el interruptor de la fase 1 apagado (lo que hay en producción hasta el final de las fases); strength: true para probar la fase 1.
function fixture(tables: Record<string, any[]>, rpc: (name: string, args: any) => { data: any; error: any } = () => ({ data: null, error: null }), options = { strength: false }) {
  const calls: any[] = []
  const writes: any[] = []
  const db = {
    from(table: string) {
      let result = [...tables[table] ?? []]
      const filter = (test: (row: any) => boolean) => { result = result.filter(test); return query }
      const query: any = {
        select() { return query }, order() { return query }, limit() { return query },
        upsert(row: any, options: any) { writes.push({ table, op: 'upsert', row, options }); return query },
        delete() { writes.push({ table, op: 'delete' }); return query },
        eq: (field: string, value: any) => filter((row) => !(field in row) || row[field] === value),
        gte: (field: string, value: any) => filter((row) => !(field in row) || row[field] >= value),
        lte: (field: string, value: any) => filter((row) => !(field in row) || row[field] <= value),
        in: (field: string, values: any[]) => filter((row) => values.includes(row[field])),
        range: (from: number, to: number) => { result = result.slice(from, to + 1); return query },
        maybeSingle: () => Promise.resolve({ data: result[0] ?? null, error: null }),
        then: (resolve: any) => Promise.resolve({ data: result, error: null }).then(resolve),
      }
      return query
    },
    rpc(name: string, args: any) { calls.push({ name, args }); return Promise.resolve(rpc(name, args)) },
  }
  const tools = new Map<string, any>()
  registerSeasonTools({ registerTool: (name: string, config: any, run: any) => tools.set(name, { config, run }) }, db, {
    resolveCoach: async () => ({ coachId: coach, timeZone: 'Europe/Madrid' }),
    requireClient: async () => ({}),
    jsonResult: (data: any) => ({ data }), toolError: (message: string) => ({ error: message }), audit() {},
    now: () => new Date('2026-10-15T23:30:00Z'),
  }, options)
  const parse = (name: string, input: any) => tools.get(name).config.inputSchema.parse(input)
  async function run(name: string, input: any) {
    const result = await tools.get(name).run(parse(name, input))
    if (result.data) outputSchemas[name].parse(JSON.parse(JSON.stringify(result.data)))
    return result
  }
  return { run, parse, calls, writes }
}

Deno.test('phases and week changes are translated from week numbers to Mondays and validated', () => {
  assert.deepEqual(phasesToDates([
    { name: 'Específico', phase_type: 'especifico', from_week: 3, to_week: 4 },
    { name: 'Base', phase_type: 'base', from_week: 1, to_week: 2, focus: 'Aeróbico' },
  ], '2026-10-12', 4), [
    { name: 'Base', phase_type: 'base', start_date: '2026-10-12', end_date: '2026-10-25', focus: 'Aeróbico' },
    { name: 'Específico', phase_type: 'especifico', start_date: '2026-10-26', end_date: '2026-11-08', focus: null },
  ])
  assert.throws(() => phasesToDates([{ name: 'A', phase_type: 'base', from_week: 1, to_week: 2 }, { name: 'B', phase_type: 'taper', from_week: 2, to_week: 3 }], '2026-10-12', 4), /solaparse/)
  assert.throws(() => phasesToDates([{ name: 'A', phase_type: 'base', from_week: 1, to_week: 5 }], '2026-10-12', 4), /tiene 4/)

  assert.deepEqual(normalizeWeekChanges([
    { week_number: 2, week_type: 'descarga', targets: { run: 120, bike: null } },
    { week_start: '2026-11-02', notes: null },
  ], '2026-10-12', 4, ['run', 'bike']), [
    { week_start: '2026-10-19', week_number: 2, week_type: 'descarga', targets: [{ discipline: 'run', value: 120 }, { discipline: 'bike', value: null }] },
    { week_start: '2026-11-02', week_number: 4, notes: null },
  ])
  assert.throws(() => normalizeWeekChanges([{ week_start: '2026-10-14' }], '2026-10-12', 4, ['run']), /lunes: 2026-10-12/)
  assert.throws(() => normalizeWeekChanges([{ week_number: 5 }], '2026-10-12', 4, ['run']), /fuera de la temporada/)
  assert.throws(() => normalizeWeekChanges([{ week_number: 1, targets: { swim: 30 } }], '2026-10-12', 4, ['run']), /swim no está/)
  assert.throws(() => normalizeWeekChanges([{ week_number: 1 }, { week_start: '2026-10-12' }], '2026-10-12', 4, ['run']), /dos veces/)
})

Deno.test('the season view orders weeks and disciplines and only adds past and current weeks to date', () => {
  // Con el interruptor apagado (vuelta atrás): la fuerza solo en sesiones
  const OFF = { strength: false }
  const view = buildSeasonView(season, null, '2026-10-16', {}, OFF)
  assert.deepEqual(view.season.disciplines, ['run', 'bike', 'strength'])
  assert.equal(view.season.current_week_number, 1)
  assert.deepEqual(view.measures, { run: 'minutes', bike: 'minutes', strength: 'sessions' })
  assert.deepEqual(view.weeks.map((week) => [week.week_number, week.week_start, week.timing, week.week_type, week.phase]), [
    [1, '2026-10-12', 'current', 'carga', 'Base'],
    [2, '2026-10-19', 'future', 'descarga', 'Base'],
  ])
  assert.deepEqual(view.weeks[0].disciplines, { run: { target: 180 }, bike: { target: null }, strength: { target: 2 } })
  assert.deepEqual(view.totals.run, { measure: 'minutes', target_total: 300, target_to_date: 180 })
  assert.deepEqual(view.phases[0], { name: 'Base', phase_type: 'base', start_date: '2026-10-12', end_date: '2026-10-25', focus: null, from_week: 1, to_week: 2 })
  assert.deepEqual(buildSeasonView(season, null, '2026-10-16', { from_date: '2026-10-19' }, OFF).weeks.map((week) => week.week_number), [2])
  // Encendido (lo que está en producción desde el despliegue final): sesiones, series y RIR
  assert.deepEqual(buildSeasonView(season, null, '2026-10-16', {}, { strength: true }).weeks[0].disciplines.strength,
    { target: 2, sets: { target: null }, rir: { target: null } })
})

Deno.test('get_season_plan compares targets with planned and done volume like the app', async () => {
  const { run } = fixture({
    season_plans: [season],
    client_events: [{ id: 'event-1', title: 'Maratón de Valencia', event_date: '2026-12-06', event_type: 'race', priority: 'A', status: 'planned' }],
    cardio_sessions: [
      // Programada y hecha con datos reales.
      { id: 'c1', scheduled_date: '2026-10-13', activity_type: 'Running', training_type: 'Rodaje', structure: null, planned_structure: null, target_duration_min: 60, target_distance_km: null, is_completed: true, actual_duration_min: 55, actual_distance_km: 10, source_provider: null, strava_activity_id: 's1' },
      // Importación de Strava sin plan: no cuenta como programada.
      { id: 'c2', scheduled_date: '2026-10-14', activity_type: 'Running', training_type: null, structure: null, planned_structure: {}, target_duration_min: 30, target_distance_km: null, is_completed: true, actual_duration_min: 30, actual_distance_km: 5, source_provider: 'strava', strava_activity_id: null },
    ],
    strava_activities: [
      { id: 's1', start_date_local: '2026-10-13T08:00:00', sport_type: 'Run', activity_type: 'Run', distance_meters: 10000, moving_time_seconds: 3300, cardio_session_id: 'c1', matched_planned_session_id: null, is_deleted: false },
      { id: 's2', start_date_local: '2026-10-15T09:00:00', sport_type: 'Ride', activity_type: 'Ride', distance_meters: 40000, moving_time_seconds: 5400, cardio_session_id: null, matched_planned_session_id: null, is_deleted: false },
      { id: 's3', start_date_local: '2026-10-16T09:00:00', sport_type: 'Ride', activity_type: 'Ride', distance_meters: 20000, moving_time_seconds: 3600, cardio_session_id: null, matched_planned_session_id: null, is_deleted: true },
    ],
    scheduled_strength_sessions: [
      { id: 'st1', program_id: 'p1', day_id: 'd1', scheduled_date: '2026-10-12', is_completed: true },
      { id: 'st2', program_id: 'p1', day_id: 'd2', scheduled_date: '2026-10-15', is_completed: false },
    ],
    training_programs: [{ id: 'p1', name: 'Fuerza', status: 'active', weeks: 4, effective_from: '2026-10-12', created_at: '2026-10-01', training_days: [
      { id: 'd1', name: 'A', order_index: 0, default_weekday: 1 }, { id: 'd2', name: 'B', order_index: 1, default_weekday: 4 },
    ] }],
  })
  const { data } = await run('get_season_plan', { client_id: client })
  assert.equal(data.season.id, seasonId)
  assert.equal(data.season.target_event.title, 'Maratón de Valencia')
  assert.deepEqual(data.weeks[0].disciplines, {
    run: { target: 180, planned: 60, done: 85 },
    bike: { target: null, planned: 0, done: 90 },
    strength: { target: 2, planned: 2, done: 1 },
  })
  assert.deepEqual(data.weeks[1].disciplines.strength, { target: null, planned: 2, done: 0 })
  assert.deepEqual(data.totals.run, { measure: 'minutes', target_total: 300, target_to_date: 180, planned_total: 60, done_to_date: 85 })
  assert.equal(data.upcoming_events.length, 1)
})

Deno.test('get_season_plan without an active season returns the history and the possible target events', async () => {
  const { run } = fixture({ season_plans: [{ ...season, status: 'archived' }], client_events: [] })
  const { data } = await run('get_season_plan', { client_id: client })
  assert.equal(data.season, null)
  assert.equal(data.seasons.length, 1)
  assert.match(data.note, /create_season_plan/)
})

const createInput = {
  client_id: client, name: 'Temporada 2027', start_date: '2026-10-12', weeks: 4, disciplines: ['run', 'strength'],
  base_targets: { run: 180, strength: 2 },
  week_changes: [{ week_number: 2, targets: { run: 210 } }, { week_number: 4, week_type: 'descarga', notes: 'Recuperar', targets: { run: 120, strength: null } }],
  phases: [{ name: 'Base', phase_type: 'base', from_week: 1, to_week: 4 }],
}

Deno.test('create_season_plan dry_run shows the whole season without saving', async () => {
  const { run, calls } = fixture({ season_plans: [season] })
  const { data } = await run('create_season_plan', { ...createInput, dry_run: true })
  assert.equal(data.saved, false)
  assert.equal(calls.length, 0)
  assert.equal(data.season.end_date, '2026-11-08')
  assert.deepEqual(data.weeks.map((week: any) => [week.week_type, week.disciplines.run.target, week.disciplines.strength.target]), [
    ['carga', 180, 2], ['carga', 210, 2], ['carga', 180, 2], ['descarga', 120, null],
  ])
  assert.equal(data.weeks[3].notes, 'Recuperar')
  assert.deepEqual(data.totals.run.target_total, 690)
  assert.match(data.warnings[0], /replace_active/)
})

Deno.test('create_season_plan sends one atomic payload with dates instead of week numbers', async () => {
  const { run, calls } = fixture({}, () => ({ data: { id: seasonId, name: 'Temporada 2027', status: 'active', start_date: '2026-10-12', end_date: '2026-11-08', updated_at: version, week_count: 4, target_count: 7, phase_count: 1, archived_season_ids: [] }, error: null }))
  const { data } = await run('create_season_plan', createInput)
  assert.equal(data.created, true)
  assert.equal(data.target_count, 7)
  assert.equal(calls[0].name, 'create_nexttrain_season_plan')
  assert.deepEqual(calls[0].args.p_payload, {
    name: 'Temporada 2027', start_date: '2026-10-12', weeks: 4, primary_unit: 'time', disciplines: ['run', 'strength'],
    target_event_id: null, notes: null, status: 'active', replace_active: false,
    base_targets: [{ discipline: 'run', value: 180 }, { discipline: 'strength', value: 2 }],
    week_changes: [
      { week_start: '2026-10-19', week_number: 2, targets: [{ discipline: 'run', value: 210 }] },
      { week_start: '2026-11-02', week_number: 4, week_type: 'descarga', notes: 'Recuperar', targets: [{ discipline: 'run', value: 120 }, { discipline: 'strength', value: null }] },
    ],
    phases: [{ name: 'Base', phase_type: 'base', start_date: '2026-10-12', end_date: '2026-11-08', focus: null }],
  })
})

Deno.test('create_season_plan rejects bad dates and disciplines before calling SQL', async () => {
  const { run, calls } = fixture({})
  assert.match((await run('create_season_plan', { ...createInput, start_date: '2026-10-14' })).error, /lunes de esa semana: 2026-10-12/)
  assert.match((await run('create_season_plan', { ...createInput, base_targets: { bike: 60 } })).error, /bike no está/)
  assert.equal(calls.length, 0)
  const conflict = fixture({}, () => ({ data: null, error: { code: 'P0001', message: 'Este atleta ya tiene una temporada activa. Archívala o usa replace_active.' } }))
  assert.match((await conflict.run('create_season_plan', createInput)).error, /replace_active/)
  const internal = fixture({}, () => ({ data: null, error: { code: '23505', message: 'duplicate key' } }))
  assert.equal((await internal.run('create_season_plan', createInput)).error, 'No se ha podido crear la temporada. No se guardó ningún cambio.')
})

Deno.test('update_season_weeks previews before and after and saves only the changed weeks', async () => {
  const tables = { season_plans: [season] }
  const preview = await fixture(tables).run('update_season_weeks', {
    client_id: client, season_id: seasonId, expected_updated_at: version, dry_run: true,
    weeks: [{ week_number: 2, week_type: 'carga', notes: null, targets: { run: 200, bike: 90 } }],
  })
  assert.deepEqual(preview.data.before[0].disciplines, { run: { target: 120 }, bike: { target: null }, strength: { target: null } })
  assert.deepEqual(preview.data.after[0].disciplines, { run: { target: 200 }, bike: { target: 90 }, strength: { target: null } })
  assert.equal(preview.data.after[0].week_type, 'carga')
  assert.equal(preview.data.after[0].notes, null)

  const { run, calls } = fixture(tables, () => ({ data: { id: seasonId, name: 'Maratón', status: 'active', updated_at: '2026-10-16T08:00:00+00:00', target_count: 4 }, error: null }))
  const { data } = await run('update_season_weeks', { client_id: client, season_id: seasonId, expected_updated_at: version, weeks: [{ week_start: '2026-10-19', targets: { run: null } }] })
  assert.deepEqual(data.changed_weeks, [2])
  assert.deepEqual(calls[0].args.p_payload, { expected_updated_at: version, week_changes: [{ week_start: '2026-10-19', week_number: 2, targets: [{ discipline: 'run', value: null }] }] })

  const stale = await fixture(tables).run('update_season_weeks', { client_id: client, season_id: seasonId, expected_updated_at: '2026-10-01T00:00:00Z', weeks: [{ week_number: 1 }] })
  assert.equal(stale.error, 'La temporada cambió; vuelve a leer get_season_plan.')
})

Deno.test('update_season_plan previews the effects of shortening and removing disciplines', async () => {
  const { run, calls, parse } = fixture({ season_plans: [season] })
  assert.throws(() => parse('update_season_plan', { client_id: client, season_id: seasonId, expected_updated_at: version }))
  const { data } = await run('update_season_plan', {
    client_id: client, season_id: seasonId, expected_updated_at: version, dry_run: true, weeks: 1, disciplines: ['run', 'bike'],
    phases: [{ name: 'Base', phase_type: 'base', from_week: 1, to_week: 1 }],
  })
  assert.equal(calls.length, 0)
  assert.deepEqual(data.effects, { removed_disciplines: ['strength'], removed_targets: 2, added_weeks: 0, removed_weeks: 1, new_end_date: '2026-10-18' })
  assert.deepEqual(data.changes.phases, [{ name: 'Base', phase_type: 'base', start_date: '2026-10-12', end_date: '2026-10-18', focus: null }])

  const saved = fixture({ season_plans: [season] }, () => ({ data: { id: seasonId, name: 'Maratón', status: 'archived', start_date: '2026-10-12', end_date: '2026-10-25', disciplines: ['run'], updated_at: version, week_count: 2, target_count: 2, phase_count: 1, removed_weeks: 0, removed_targets: 1 }, error: null }))
  const result = await saved.run('update_season_plan', { client_id: client, season_id: seasonId, expected_updated_at: version, status: 'archived', target_event_id: null })
  assert.deepEqual(saved.calls[0].args.p_payload, { expected_updated_at: version, replace_active: false, target_event_id: null, status: 'archived' })
  assert.equal(result.data.updated, true)
})

// ---------------------------------------------------------------------------
// Fuerza con series y RIR (NXT-190)
// ---------------------------------------------------------------------------

// Programa de dos días: A (lunes) con una superserie C1/C2 y B (jueves). Hoy es el jueves 15 (Madrid el 16 a las 00:30).
const strengthSeason = {
  ...season,
  disciplines: ['strength'],
  season_phases: [{ name: 'Fuerza', phase_type: 'construccion', start_date: '2026-10-12', end_date: '2026-10-25', focus: null, strength_focus: 'fuerza', sort_order: 0 }],
  season_weeks: [
    { id: 'w1', week_start: '2026-10-12', week_type: 'carga', notes: null, season_week_targets: [
      { discipline: 'strength', target_minutes: null, target_km: null, target_sessions: 2, target_sets: 18, target_rir: 2 },
    ] },
    { id: 'w2', week_start: '2026-10-19', week_type: 'descarga', notes: null, season_week_targets: [
      { discipline: 'strength', target_minutes: null, target_km: null, target_sessions: 2, target_sets: 10, target_rir: 3 },
    ] },
  ],
}

const strengthTables = () => ({
  season_plans: [strengthSeason],
  client_events: [],
  cardio_sessions: [],
  strava_activities: [],
  scheduled_strength_sessions: [
    // A marcada el lunes; B sin marcar pero con series el jueves
    { id: 'st1', program_id: 'p1', day_id: 'd1', scheduled_date: '2026-10-12', is_completed: true },
  ],
  training_programs: [{ id: 'p1', name: 'Fuerza 5x5', status: 'active', weeks: 4, effective_from: '2026-10-12', created_at: '2026-10-01', training_days: [
    { id: 'd1', name: 'A', order_index: 0, default_weekday: 1 }, { id: 'd2', name: 'B', order_index: 1, default_weekday: 4 },
  ] }],
  training_exercises: [
    { id: 'e1', program_id: 'p1', day_id: 'd1', sets: 4, rir: 1 },
    { id: 'e2', program_id: 'p1', day_id: 'd1', sets: 3, rir: 2 },
    { id: 'e3', program_id: 'p1', day_id: 'd1', sets: 3, rir: 2 },
    { id: 'e4', program_id: 'p1', day_id: 'd2', sets: 5, rir: 3 },
    { id: 'e5', program_id: 'p1', day_id: 'd2', sets: 2, rir: null },
  ],
  training_exercise_sets: [
    { id: 's1', exercise_id: 'e1', rir: 1, performed_at: '2026-10-12T17:00:00Z', performed_at_estimated: false },
    { id: 's2', exercise_id: 'e1', rir: 2, performed_at: '2026-10-12T17:05:00Z', performed_at_estimated: false },
    // 23:30 UTC del jueves es ya el viernes en Madrid: cuenta en su día local, sigue siendo la semana 1
    { id: 's3', exercise_id: 'e4', rir: 3, performed_at: '2026-10-15T22:30:00Z', performed_at_estimated: false },
    // Sin fecha real: no cuenta (criterio de Analítica)
    { id: 's4', exercise_id: 'e4', rir: 0, performed_at: null, performed_at_estimated: false },
  ],
  strength_day_week_skips: [
    // El coach quitó el día B en la semana 2
    { id: 'k1', coach_id: coach, client_id: client, program_id: 'p1', day_id: 'd2', week_index: 2, reason: null, created_at: '2026-10-10T00:00:00Z' },
  ],
})

const ON = { strength: true }
const ok = () => ({ data: null, error: null })

Deno.test('with the phase 1 switch off, strength stays in sessions and the new columns are not read', async () => {
  const { run, parse } = fixture(strengthTables())
  const { data } = await run('get_season_plan', { client_id: client })
  assert.deepEqual(data.weeks[0].disciplines.strength, { target: 2, planned: 2, done: 1 }, 'solo la sesión marcada: las series no cuentan')
  assert.deepEqual(data.weeks[1].disciplines.strength, { target: 2, planned: 1, done: 0 }, 'el día B quitado no cuenta (arreglo)')
  assert.equal(data.weeks[1].warnings, undefined)
  assert.equal(data.totals.strength.sets, undefined)
  assert.throws(() => parse('update_season_weeks', { client_id: client, season_id: seasonId, expected_updated_at: version, weeks: [{ week_number: 1, targets: { strength: { sets: 58 } } }] }))
  assert.throws(() => parse('get_week_progress', { client_id: client }), 'la herramienta no existe todavía')
})

Deno.test('get_season_plan reads strength sessions, sets and RIR like Planificación', async () => {
  const { run } = fixture(strengthTables(), ok, ON)
  const { data } = await run('get_season_plan', { client_id: client })
  const [first, second] = data.weeks
  assert.deepEqual(first.disciplines.strength, {
    target: 2, planned: 2, done: 2,
    sets: { target: 18, planned: 17, done: 3 },
    rir: { target: 2, planned: 2.1, done: 2 },
    programs: ['Fuerza 5x5'],
    // Sin grupos en los ejercicios: todo va a «Sin grupo» (fase 2)
    muscle_groups: { sin_grupo: { planned: 17, done: 3, days: 2 } },
  })
  assert.equal(first.strength_focus, 'fuerza')
  assert.equal(first.warnings, undefined, '17 de 18 series y RIR a 0,1: dentro')
  // Semana 2: solo el día A (B quitado), descarga con 10 series de 10 pedidas pero RIR 1,6 frente a 3
  assert.deepEqual(second.disciplines.strength.sets, { target: 10, planned: 10, done: 0 })
  assert.equal(second.disciplines.strength.planned, 1)
  assert.deepEqual(second.warnings, ['El RIR programado es 1,6 y la temporada pide 3.'])
  assert.deepEqual(data.totals.strength.sets, { target_total: 28, target_to_date: 18, planned_total: 27, done_to_date: 3 })
  assert.equal(data.phases[0].strength_focus, 'fuerza')
})

Deno.test('get_week_progress answers how the week is going with the same numbers', async () => {
  const { run } = fixture(strengthTables(), ok, ON)
  const { data } = await run('get_week_progress', { client_id: client, date: '2026-10-14' })
  assert.equal(data.week_start, '2026-10-12')
  assert.equal(data.timing, 'current')
  assert.deepEqual(data.season, {
    id: seasonId, name: 'Maratón', primary_unit: 'time', week_number: 1, total_weeks: 2, week_type: 'carga', notes: null, phase: 'Fuerza', strength_focus: 'fuerza',
  })
  assert.deepEqual(data.disciplines.strength.sessions, { target: 2, planned: 2, done: 2 })
  assert.deepEqual(data.disciplines.strength.sets, { target: 18, planned: 17, done: 3 })
  assert.deepEqual(data.disciplines.strength.percent_of_target, { sets_planned: 94, sets_done: 17 })
  assert.deepEqual(data.warnings, [])

  const outside = await run('get_week_progress', { client_id: client, date: '2026-11-02' })
  // Fuera de la temporada: lo programado sigue saliendo (semana 4 del programa), sin objetivo ni avisos
  assert.match(outside.data.season.note, /fuera de la temporada/)
  assert.deepEqual(outside.data.disciplines.strength.sessions, { target: null, planned: 2, done: 0 })
  assert.deepEqual(outside.data.warnings, [])
})

Deno.test('strength targets accept a number (sessions) or {sessions, sets, rir} and preview like SQL', async () => {
  assert.deepEqual(previewTarget('strength', 'time', { discipline: 'strength', target_sessions: 3, target_sets: 54, target_rir: 2 }, 2),
    { discipline: 'strength', target_minutes: null, target_km: null, target_sessions: 2, target_sets: 54, target_rir: 2 }, 'un número son sesiones')
  assert.deepEqual(previewTarget('strength', 'time', { discipline: 'strength', target_sessions: 3, target_sets: 54, target_rir: 2 }, { sets: 58, rir: null }),
    { discipline: 'strength', target_minutes: null, target_km: null, target_sessions: 3, target_sets: 58, target_rir: null })
  assert.equal(previewTarget('strength', 'time', { discipline: 'strength', target_sessions: 3 }, { sessions: null }), null, 'sin medidas se borra')
  assert.deepEqual(previewTarget('run', 'distance', undefined, 42.24), { discipline: 'run', target_minutes: null, target_km: 42.2, target_sessions: null, target_sets: null, target_rir: null })

  const { run, parse, calls } = fixture({ season_plans: [strengthSeason] }, () => ({ data: { id: seasonId, name: 'Maratón', status: 'active', updated_at: version, target_count: 2 }, error: null }), ON)
  assert.throws(() => parse('update_season_weeks', { client_id: client, season_id: seasonId, expected_updated_at: version, weeks: [{ week_number: 1, targets: { strength: { rir: 1.3 } } }] }))
  assert.throws(() => parse('update_season_weeks', { client_id: client, season_id: seasonId, expected_updated_at: version, weeks: [{ week_number: 1, targets: { strength: {} } }] }))
  const preview = await run('update_season_weeks', {
    client_id: client, season_id: seasonId, expected_updated_at: version, dry_run: true,
    weeks: [{ week_number: 1, targets: { strength: { sets: 58, rir: 1.5 } } }],
  })
  assert.deepEqual(preview.data.before[0].disciplines.strength, { target: 2, sets: { target: 18 }, rir: { target: 2 } })
  assert.deepEqual(preview.data.after[0].disciplines.strength, { target: 2, sets: { target: 58 }, rir: { target: 1.5 } })
  await run('update_season_weeks', { client_id: client, season_id: seasonId, expected_updated_at: version, weeks: [{ week_number: 1, targets: { strength: { sets: 58, rir: 1.5 } } }] })
  assert.deepEqual(calls[0].args.p_payload.week_changes, [{ week_start: '2026-10-12', week_number: 1, targets: [{ discipline: 'strength', value: { sets: 58, rir: 1.5 } }] }])

  const created = await fixture({ season_plans: [] }, ok, ON).run('create_season_plan', {
    ...createInput, dry_run: true, base_targets: { run: 180, strength: { sessions: 3, sets: 50, rir: 2 } },
    week_changes: [{ week_number: 4, week_type: 'descarga', targets: { strength: { sets: 30, rir: 3 } } }],
    phases: [{ name: 'Base', phase_type: 'base', strength_focus: 'hipertrofia', from_week: 1, to_week: 4 }],
  })
  assert.deepEqual(created.data.weeks.map((week: any) => [week.disciplines.strength.target, week.disciplines.strength.sets.target, week.disciplines.strength.rir.target]),
    [[3, 50, 2], [3, 50, 2], [3, 50, 2], [3, 30, 3]])
  assert.equal(created.data.phases[0].strength_focus, 'hipertrofia')
  assert.deepEqual(created.data.totals.strength.sets, { target_total: 180, target_to_date: 50 })
})

// ---------------------------------------------------------------------------
// Series por grupo muscular (NXT-191)
// ---------------------------------------------------------------------------

const groupTables = () => {
  const tables: Record<string, any[]> = strengthTables()
  tables.muscle_groups = [
    { name: 'Pecho', legacy_key: 'pecho', counts_for_volume: true },
    { name: 'Cuádriceps', legacy_key: 'cuádriceps', counts_for_volume: true },
    { name: 'Piernas', legacy_key: null, counts_for_volume: false },
  ]
  // d1: e1 cuádriceps (catálogo), e2 pecho (clave interna), e3 sin grupo; d2: e4 piernas (no cuenta), e5 cuádriceps
  const groups: Record<string, Row> = {
    e1: { muscle_group: null, exercise_catalog: { primary_group: 'Cuádriceps' } },
    e2: { muscle_group: 'pecho', exercise_catalog: null },
    e3: { muscle_group: null, exercise_catalog: null },
    e4: { muscle_group: null, exercise_catalog: { primary_group: 'Piernas' } },
    e5: { muscle_group: 'cuádriceps', exercise_catalog: null },
  }
  tables.training_exercises = tables.training_exercises.map((exercise) => ({ ...exercise, ...groups[exercise.id] }))
  tables.season_plans = [{
    ...strengthSeason,
    season_weeks: strengthSeason.season_weeks.map((week) => ({
      ...week, season_week_muscle_targets: week.id === 'w1' ? [{ muscle_group: 'Cuádriceps', target_sets: 9 }, { muscle_group: 'Pecho', target_sets: 4 }] : [],
    })),
  }]
  return tables
}
type Row = Record<string, any>

Deno.test('get_season_plan and get_week_progress give sets per muscle group like Analítica', async () => {
  const { run } = fixture(groupTables(), ok, ON)
  const { data } = await run('get_season_plan', { client_id: client })
  assert.deepEqual(data.weeks[0].disciplines.strength.muscle_groups, {
    'Pecho': { target: 4, planned: 3, done: 0, days: 1 },
    'Cuádriceps': { target: 9, planned: 6, done: 2, days: 2 },
    otros_grupos: { planned: 5, done: 1, days: 1 },
    sin_grupo: { planned: 3, done: 0, days: 1 },
  })
  // Semana 2: solo el día A (B quitado), sin objetivos por grupo
  assert.deepEqual(data.weeks[1].disciplines.strength.muscle_groups, {
    'Pecho': { target: null, planned: 3, done: 0, days: 1 },
    'Cuádriceps': { target: null, planned: 4, done: 0, days: 1 },
    sin_grupo: { planned: 3, done: 0, days: 1 },
  })
  const week = await run('get_week_progress', { client_id: client, date: '2026-10-12' })
  assert.deepEqual(week.data.disciplines.strength.muscle_groups['Cuádriceps'], { target: 9, planned: 6, done: 2, days: 2 })
})

Deno.test('muscle_targets are written per week, previewed and spread from base_muscle_targets', async () => {
  const { run, calls } = fixture({ season_plans: [groupTables().season_plans[0]] }, () => ({ data: { id: seasonId, name: 'Maratón', status: 'active', updated_at: version, target_count: 2 }, error: null }), ON)
  const preview = await run('update_season_weeks', {
    client_id: client, season_id: seasonId, expected_updated_at: version, dry_run: true,
    weeks: [{ week_number: 1, muscle_targets: { 'Cuádriceps': 12, 'Pecho': null, 'Glúteos': 8 } }],
  })
  assert.deepEqual(preview.data.after[0].disciplines.strength.muscle_groups, { 'Cuádriceps': { target: 12 }, 'Glúteos': { target: 8 } })
  await run('update_season_weeks', { client_id: client, season_id: seasonId, expected_updated_at: version, weeks: [{ week_number: 2, muscle_targets: { 'Pecho': 10 } }] })
  assert.deepEqual(calls[0].args.p_payload.week_changes, [{ week_start: '2026-10-19', week_number: 2, muscle_targets: [{ group: 'Pecho', sets: 10 }] }])

  const created = fixture({}, () => ({ data: { id: seasonId, name: 'T', status: 'active', start_date: '2026-10-12', end_date: '2026-10-25', updated_at: version, week_count: 2, target_count: 2, phase_count: 0 }, error: null }), ON)
  await created.run('create_season_plan', {
    client_id: client, name: 'T', start_date: '2026-10-12', weeks: 2, disciplines: ['strength'],
    base_muscle_targets: { 'Cuádriceps': 12, 'Pecho': 10 },
    week_changes: [{ week_number: 2, week_type: 'descarga', muscle_targets: { 'Cuádriceps': 6 } }],
  })
  assert.deepEqual(created.calls[0].args.p_payload.week_changes, [
    { week_start: '2026-10-12', week_number: 1, muscle_targets: [{ group: 'Cuádriceps', sets: 12 }, { group: 'Pecho', sets: 10 }] },
    { week_start: '2026-10-19', week_number: 2, week_type: 'descarga', muscle_targets: [{ group: 'Pecho', sets: 10 }, { group: 'Cuádriceps', sets: 6 }] },
  ])
})

Deno.test('muscle targets need the phase switch, a strength season and a volume group', async () => {
  const off = fixture({ season_plans: [strengthSeason] })
  assert.throws(() => off.parse('update_season_weeks', { client_id: client, season_id: seasonId, expected_updated_at: version, weeks: [{ week_number: 1, muscle_targets: { 'Pecho': 10 } }] }))
  const on = fixture({ season_plans: [season] }, ok, ON)
  assert.throws(() => on.parse('update_season_weeks', { client_id: client, season_id: seasonId, expected_updated_at: version, weeks: [{ week_number: 1, muscle_targets: { 'Piernas': 10 } }] }))
  assert.throws(() => normalizeWeekChanges([{ week_number: 1, muscle_targets: { 'Pecho': 10 } }], '2026-10-12', 2, ['run']), /no tiene fuerza/)
})

// ---------------------------------------------------------------------------
// Ajuste de semana del programa (NXT-192)
// ---------------------------------------------------------------------------

const adjustTables = () => {
  const tables: Record<string, any[]> = strengthTables()
  // El programa con sus días y ejercicios, como lo devuelve la consulta anidada
  tables.training_programs = tables.training_programs.map((program) => ({
    ...program,
    training_days: program.training_days.map((day: Row) => ({
      ...day, training_exercises: tables.training_exercises.filter((exercise) => exercise.day_id === day.id)
        .map((exercise, index) => ({ ...exercise, exercise_name: `Ejercicio ${exercise.id}`, order_index: index, superset_key: exercise.id === 'e2' || exercise.id === 'e3' ? 'C' : null })),
    })),
  }))
  tables.strength_week_adjustments = [{ id: 'a1', program_id: 'p1', client_id: client, week_index: 2, sets_mode: 'percent', sets_value: 60, rir_delta: 1, note: null }]
  // Las herramientas piden el programa por uuid
  return JSON.parse(JSON.stringify(tables).replaceAll('"p1"', `"${PROGRAM}"`))
}
const PROGRAM = '77777777-7777-4777-8777-777777777777'

Deno.test('adjust_strength_week previews before and after and saves only when asked', async () => {
  const { run, writes } = fixture(adjustTables(), ok, ON)
  const preview = await run('adjust_strength_week', {
    client_id: client, program_id: PROGRAM, week: 1, sets: { mode: 'percent', value: 60 }, rir_delta: 1, dry_run: true,
  })
  assert.equal(preview.data.saved, false)
  assert.equal(writes.length, 0)
  assert.deepEqual(preview.data.totals, { before: { sets: 17, rir: 2.1 }, after: { sets: 10, rir: 3.1 } }, '4→2, 3→2, 3→2, 5→3, 2→1')
  // Día A: un ejercicio suelto y una superserie (B1 y B2) con el mismo ajuste en cada ejercicio
  assert.deepEqual(preview.data.exercises.filter((exercise: Row) => exercise.day === 'A').map((exercise: Row) => [exercise.block, exercise.sets_before, exercise.sets_after]), [['A', 4, 2], ['B1', 3, 2], ['B2', 3, 2]])
  assert.equal(preview.data.adjustment.description, 'Series al 60 % · RIR +1')
  assert.deepEqual(preview.data.season_week, { week_type: 'carga', strength_target: { sessions: 2, sets: 18, rir: 2 } })

  assert.equal(preview.data.notifies_athlete, false, 'una vista previa no avisa')
  const saved = await run('adjust_strength_week', { client_id: client, program_id: PROGRAM, date: '2026-10-14', sets: { mode: 'delta', value: -1 }, note: 'Viaje' })
  assert.equal(saved.data.saved, true)
  assert.equal(saved.data.notifies_athlete, true, 'semana en curso (hoy es el 16 de octubre en Madrid)')
  assert.deepEqual(writes[0], {
    table: 'strength_week_adjustments', op: 'upsert', options: { onConflict: 'program_id,week_index' },
    row: { coach_id: coach, client_id: client, program_id: PROGRAM, week_index: 1, sets_mode: 'delta', sets_value: -1, rir_delta: 0, note: 'Viaje' },
  })
  assert.match((await run('adjust_strength_week', { client_id: client, program_id: PROGRAM, week: 1, sets: { mode: 'same' } })).error, /no cambia nada/)
  assert.match((await run('adjust_strength_week', { client_id: client, program_id: PROGRAM, week: 9, sets: { mode: 'percent', value: 50 } })).error, /semana 1 a la 4/)
})

Deno.test('remove_strength_week_adjustment and the season see the adjustment', async () => {
  const { run, writes } = fixture(adjustTables(), ok, ON)
  const removed = await run('remove_strength_week_adjustment', { client_id: client, program_id: PROGRAM, week: 2 })
  assert.equal(removed.data.removed, true)
  assert.equal(removed.data.notifies_athlete, true, 'semana futura')
  assert.equal(removed.data.previous_adjustment.description, 'Series al 60 % · RIR +1')
  assert.deepEqual(writes, [{ table: 'strength_week_adjustments', op: 'delete' }])
  const nothing = await run('remove_strength_week_adjustment', { client_id: client, program_id: PROGRAM, week: 3 })
  assert.equal(nothing.data.had_adjustment, false)

  // Semana 2 de la temporada (semana 2 del programa): solo el día A, ajustado al 60 % y RIR +1
  const plan = await run('get_season_plan', { client_id: client })
  assert.deepEqual(plan.data.weeks[1].disciplines.strength.sets, { target: 10, planned: 6, done: 0 })
  assert.deepEqual(plan.data.weeks[1].disciplines.strength.adjustments, ['«Fuerza 5x5»: Series al 60 % · RIR +1'])
  assert.deepEqual(plan.data.weeks[1].disciplines.strength.rir, { target: 3, planned: 2.7, done: null })
  // Ya no hay aviso de descarga (6 no pasa de 10); ahora se queda corto
  assert.deepEqual(plan.data.weeks[1].warnings, ['«Fuerza 5x5» tiene 6 series esta semana y la temporada pide 10.'])
})

Deno.test('with the switch off the adjustment tools still exist (NXT-196: they work without a season)', async () => {
  const { run, writes } = fixture(adjustTables())
  const saved = await run('adjust_strength_week', { client_id: client, program_id: PROGRAM, week: 1, sets: { mode: 'percent', value: 60 }, rir_delta: 1, is_deload: true })
  assert.equal(saved.data.saved, true)
  assert.equal(writes[0].row.is_deload, true)
})

// ---------------------------------------------------------------------------
// Levantamientos clave y revisión del bloque (NXT-193)
// ---------------------------------------------------------------------------

const SQUAT = '88888888-8888-4888-8888-888888888888'
const BENCH = '99999999-9999-4999-8999-999999999999'

const keyLiftTables = () => {
  const tables: Record<string, any[]> = strengthTables()
  tables.training_exercises = tables.training_exercises.map((exercise) => ({ ...exercise, catalog_exercise_id: exercise.id === 'e1' ? SQUAT : null }))
  tables.training_exercise_sets = [
    { id: 's1', exercise_id: 'e1', rir: 1, weight_kg: 100, reps: 5, performed_at: '2026-10-12T17:00:00Z', performed_at_estimated: false },
    { id: 's2', exercise_id: 'e1', rir: 2, weight_kg: 105, reps: 3, performed_at: '2026-10-12T17:05:00Z', performed_at_estimated: false },
    { id: 's3', exercise_id: 'e4', rir: 3, weight_kg: 60, reps: 8, performed_at: '2026-10-15T22:30:00Z', performed_at_estimated: false },
  ]
  tables.exercise_catalog = [{ id: SQUAT, name: 'Sentadilla' }, { id: BENCH, name: 'Press banca' }]
  tables.season_plans = [{ ...strengthSeason, season_key_lifts: [{ id: 'k1', season_week_id: 'w2', catalog_exercise_id: SQUAT, target_e1rm: 125, note: null, exercise_catalog: { name: 'Sentadilla' } }] }]
  return tables
}

Deno.test('get_season_plan gives the key lifts with the best e1RM like Analítica', async () => {
  const { run } = fixture(keyLiftTables(), ok, ON)
  const { data } = await run('get_season_plan', { client_id: client })
  assert.deepEqual(data.key_lifts, [{
    exercise_id: SQUAT, exercise: 'Sentadilla', week_number: 2, week_start: '2026-10-19', target_e1rm: 125, note: null,
    status: 'pending', percent: 93, best_in_week: null,
    best_until_week: { e1rm: 116.7, date: '2026-10-12', weight_kg: 100, reps: 5 }, baseline: null,
  }])
})

Deno.test('update_season_key_lifts previews and replaces the list in one SQL call', async () => {
  const { run, calls } = fixture(keyLiftTables(), () => ({ data: 1, error: null }), ON)
  const preview = await run('update_season_key_lifts', {
    client_id: client, dry_run: true,
    key_lifts: [{ exercise_id: SQUAT, week_number: 2, target_e1rm: 130 }, { exercise_id: BENCH, week_start: '2026-10-21', target_e1rm: 90 }],
  })
  assert.equal(calls.length, 0)
  assert.deepEqual(preview.data.before, [{ exercise_id: SQUAT, exercise: 'Sentadilla', week_number: 2, target_e1rm: 125 }])
  assert.deepEqual(preview.data.after.map((lift: Row) => [lift.exercise, lift.week_number, lift.target_e1rm]), [['Sentadilla', 2, 130], ['Press banca', 2, 90]])
  await run('update_season_key_lifts', { client_id: client, key_lifts: [{ exercise_id: BENCH, week_number: 1, target_e1rm: 90, note: 'Test' }] })
  assert.equal(calls[0].name, 'nexttrain_season_replace_key_lifts')
  assert.deepEqual(calls[0].args.p_key_lifts, [{ exercise_id: BENCH, week_start: '2026-10-12', target_e1rm: 90, note: 'Test' }])
  const four = ['a', 'b', 'c', 'd'].map((letter, index) => ({ exercise_id: `${index}${SQUAT.slice(1)}`, week_number: 1, target_e1rm: 100 }))
  assert.match((await run('update_season_key_lifts', { client_id: client, key_lifts: four })).error, /como mucho 3/)
  assert.match((await run('update_season_key_lifts', { client_id: client, key_lifts: [{ exercise_id: SQUAT, week_number: 5, target_e1rm: 100 }] })).error, /no es de la temporada/)
})

Deno.test('review_strength_block summarises the current block for the next one', async () => {
  const { run } = fixture(keyLiftTables(), ok, ON)
  const { data } = await run('review_strength_block', { client_id: client })
  assert.deepEqual(data.block, { name: 'Fuerza', phase_type: 'construccion', strength_focus: 'fuerza', from_week: 1, to_week: 2 })
  assert.deepEqual(data.weeks.map((week: Row) => [week.week_number, week.timing, week.strength.sets.planned]), [[1, 'current', 17], [2, 'future', 10]])
  assert.deepEqual(data.summary.sets, { target_total: 28, planned_total: 27, planned_past: 0, done_past: 0, adherence_percent: null })
  assert.deepEqual(data.summary.program_fit, [{ week_number: 2, warnings: ['El RIR programado es 1,6 y la temporada pide 3.'] }])
  assert.deepEqual(data.e1rm_trend, [{ exercise_id: SQUAT, exercise: 'Sentadilla', weeks: [{ week_number: 1, best_e1rm: 116.7 }, { week_number: 2, best_e1rm: null }] }])
  assert.equal(data.key_lifts[0].status, 'pending')
  assert.match((await run('review_strength_block', { client_id: client, phase: 'Base' })).error, /No hay ninguna fase «Base»/)
})

Deno.test('with the switch off there are no key lift tools', () => {
  const { parse } = fixture(keyLiftTables())
  assert.throws(() => parse('review_strength_block', { client_id: client }))
  assert.throws(() => parse('update_season_key_lifts', { client_id: client, key_lifts: [] }))
})
