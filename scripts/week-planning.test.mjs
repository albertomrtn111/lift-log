import test from 'node:test'
import assert from 'node:assert/strict'

const {
  DELOAD_PRESET, athleteExerciseNotes, buildWeekPlan, dayNote, exerciseForWeek, formatRir, isDeloadWeek, isEmptyOverride,
  overrideFromRow, parseOverrideInput, weekHasChanges, weekNote,
} = await import('../src/lib/training/week-planning.js')
const { adjustmentFromRow, adjustmentToRow } = await import('../src/lib/training/week-adjustments.js')

const squat = { id: 'e1', sets: 4, reps: '5', rir: '2' }
const row = { id: 'e2', sets: 3, reps: '8-10', rir: null }

const plan = buildWeekPlan({
  adjustments: [{ program_id: 'p1', week_index: 4, sets_mode: 'percent', sets_value: '60.0', rir_delta: '1.0', is_deload: true, note: 'solo coach' }],
  notes: [
    { week_index: 4, day_id: null, note: ' Semana suave ' },
    { week_index: 4, day_id: 'd1', note: 'Calienta bien' },
    { week_index: 2, day_id: 'd1', note: '   ' },
  ],
  overrides: [
    { exercise_id: 'e1', week_index: 4, sets: 3, reps: null, rir: null, note: 'Sin cinturón' },
    { exercise_id: 'e1', week_index: 3, sets: null, reps: '3', rir: '1.5', note: null },
  ],
})

test('sin nada en la semana, lo de la plantilla', () => {
  const week1 = exerciseForWeek(squat, 1, plan)
  assert.deepEqual({ sets: week1.sets, reps: week1.reps, rir: week1.rir, note: week1.note }, { sets: 4, reps: '5', rir: 2, note: null })
  assert.deepEqual(week1.changed, { sets: false, reps: false, rir: false })
  assert.equal(weekHasChanges(plan, 1), false)
  assert.equal(weekHasChanges(plan, 2), false, 'una nota vacía no cuenta')
})

test('descarga: el ajuste a toda la semana y lo concreto del ejercicio manda', () => {
  const squatWeek4 = exerciseForWeek(squat, 4, plan)
  assert.equal(squatWeek4.sets, 3, 'el override (3) gana al 60 % (2)')
  assert.equal(squatWeek4.rir, 3, 'RIR +1 de la descarga')
  assert.equal(squatWeek4.note, 'Sin cinturón')
  assert.deepEqual(squatWeek4.changed, { sets: true, reps: false, rir: true })
  const rowWeek4 = exerciseForWeek(row, 4, plan)
  assert.deepEqual([rowWeek4.sets, rowWeek4.rir, rowWeek4.reps], [2, null, '8-10'], '3 × 60 % = 1,8 → 2; sin RIR sigue sin él')
  assert.equal(isDeloadWeek(plan, 4), true)
  assert.equal(isDeloadWeek(plan, 3), false)
  assert.equal(weekHasChanges(plan, 4), true)
})

test('solo una semana: reps y RIR de un ejercicio sin tocar las demás', () => {
  const week3 = exerciseForWeek(squat, 3, plan)
  assert.deepEqual([week3.sets, week3.reps, week3.rir], [4, '3', 1.5])
  assert.equal(weekHasChanges(plan, 3), true)
  assert.deepEqual([exerciseForWeek(squat, 5, plan).reps, exerciseForWeek(squat, 5, plan).rir], ['5', 2])
})

test('notas de semana y de día', () => {
  assert.equal(weekNote(plan, 4), 'Semana suave')
  assert.equal(dayNote(plan, 4, 'd1'), 'Calienta bien')
  assert.equal(dayNote(plan, 4, 'd2'), null)
  assert.equal(dayNote(plan, 2, 'd1'), null)
  assert.equal(athleteExerciseNotes('Tempo 3-1-1', 'Sin cinturón'), 'Tempo 3-1-1\nEsta semana: Sin cinturón')
  assert.equal(athleteExerciseNotes('', 'Sin cinturón'), 'Esta semana: Sin cinturón')
  assert.equal(athleteExerciseNotes('Tempo', null), 'Tempo')
})

test('lo que escribe el entrenador: vacío es plantilla, comas y límites', () => {
  assert.deepEqual(parseOverrideInput({ sets: '3', reps: ' 6-8 ', rir: '1,5', note: '' }).value, { sets: 3, reps: '6-8', rir: 1.5, note: null })
  assert.equal(isEmptyOverride(parseOverrideInput({ sets: '', reps: '  ', rir: null }).value), true)
  assert.match(parseOverrideInput({ sets: '0' }).error, /1 a 30/)
  assert.match(parseOverrideInput({ sets: '2.5' }).error, /1 a 30/)
  assert.match(parseOverrideInput({ rir: '1,3' }).error, /medios/)
  assert.match(parseOverrideInput({ reps: 'x'.repeat(21) }).error, /20 caracteres/)
  assert.deepEqual(overrideFromRow({ exercise_id: 'e1', week_index: '2', sets: null, reps: '', rir: '2.0', note: null }), { exerciseId: 'e1', week: 2, sets: null, reps: null, rir: 2, note: null })
  assert.equal(formatRir(1.5), '1,5')
  assert.equal(formatRir(null), '')
})

test('el ajuste de semana lleva si es descarga, sin cambiar las filas antiguas', () => {
  assert.equal(DELOAD_PRESET.isDeload, true)
  assert.deepEqual(adjustmentToRow(DELOAD_PRESET), { sets_mode: 'percent', sets_value: 60, rir_delta: 1, note: null, is_deload: true })
  assert.equal(adjustmentFromRow({ sets_mode: 'same', rir_delta: 1, is_deload: false }).isDeload, false)
  assert.equal('isDeload' in adjustmentFromRow({ sets_mode: 'same', rir_delta: 1 }), false)
  // Los ajustes ya leídos ({ week, ... }) también valen para el índice
  const fromRead = buildWeekPlan({ adjustments: [{ week: 2, setsMode: 'delta', setsValue: 1, rirDelta: 0 }] })
  assert.equal(exerciseForWeek(row, 2, fromRead).sets, 4)
})

test('resumen en texto de las semanas con cambios (NextIA y MCP)', async () => {
  const { describeWeekChanges, describeWeekForCoach } = await import('../src/lib/training/week-planning.js')
  const lines = describeWeekChanges(plan, [{ ...squat, day_id: 'd1', exercise_name: 'Sentadilla' }, { ...row, day_id: 'd1', exercise_name: 'Remo' }], [{ id: 'd1', name: 'Día A' }], 5)
  assert.deepEqual(lines, [
    'S3: Sentadilla: 4 series · 3 reps · RIR 1,5',
    'S4: Semana de descarga · Series al 60 % · RIR +1. Nota: Semana suave. Día A: Calienta bien. Sentadilla: 3 series · 5 reps · RIR 3 (nota: Sin cinturón)',
  ])
  assert.equal(describeWeekForCoach(plan, 1), null)
})
