import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildExerciseHistory,
  describeExerciseReference,
  formatReferenceDay,
  formatReferenceMark,
  isBetterSet,
  pickExerciseReference,
} from '../src/lib/training/exercise-reference.js'

// «Última vez» y récord por ejercicio en la pantalla Fuerza del atleta.

const SQUAT = 'cat-squat'
const BENCH = 'cat-bench'

const exercises = [
  { id: 'old-squat', program_id: 'old', catalog_exercise_id: SQUAT },
  { id: 'cur-squat-mon', program_id: 'cur', catalog_exercise_id: SQUAT },
  { id: 'cur-squat-thu', program_id: 'cur', catalog_exercise_id: SQUAT },
  { id: 'cur-bench', program_id: 'cur', catalog_exercise_id: BENCH },
  { id: 'free', program_id: 'cur', catalog_exercise_id: null },
]

const set = (exercise_id, week_index, weight_kg, reps, performed_at) => ({ exercise_id, week_index, weight_kg, reps, performed_at })

test('una serie mejor tiene más kg y, con los mismos kg, más reps', () => {
  assert.equal(isBetterSet({ kg: 85, reps: 3 }, { kg: 80, reps: 10 }), true)
  assert.equal(isBetterSet({ kg: 80, reps: 9 }, { kg: 80, reps: 8 }), true)
  assert.equal(isBetterSet({ kg: 80, reps: 8 }, { kg: 80, reps: 8 }), false)
})

test('cada sesión se queda con su mejor serie y van de la más reciente a la más antigua', () => {
  const history = buildExerciseHistory({
    exercises,
    sets: [
      set('old-squat', 1, 80, 8, '2026-09-01T10:00:00Z'),
      set('old-squat', 1, '82.5', 6, '2026-09-01T10:05:00Z'),
      set('old-squat', 2, 85, 5, '2026-09-08T10:00:00Z'),
      // Sin reps, sin kg, sin fecha o sin catálogo: no cuentan
      set('old-squat', 3, 100, null, '2026-09-15T10:00:00Z'),
      set('old-squat', 3, null, 5, '2026-09-15T10:00:00Z'),
      set('old-squat', 3, 100, 5, null),
      set('free', 1, 50, 10, '2026-09-15T10:00:00Z'),
    ],
  })
  assert.deepEqual(Object.keys(history), [SQUAT])
  assert.deepEqual(history[SQUAT].map(s => [s.week, s.kg, s.reps, s.date]), [
    [2, 85, 5, '2026-09-08T10:00:00Z'],
    [1, 82.5, 6, '2026-09-01T10:05:00Z'],
  ])
})

test('la sala cuenta por día y ejercicio del catálogo', () => {
  const history = buildExerciseHistory({
    exercises,
    sets: [],
    studioSets: [
      { catalog_exercise_id: BENCH, performed_at: '2026-10-01T10:00:00Z', load_kg: 60, reps: 8 },
      { catalog_exercise_id: BENCH, performed_at: '2026-10-01T10:00:00Z', load_kg: 65, reps: 5 },
      { catalog_exercise_id: BENCH, performed_at: '2026-10-03T10:00:00Z', load_kg: 62.5, reps: 6 },
      { catalog_exercise_id: BENCH, performed_at: '2026-10-04T10:00:00Z', load_kg: null, reps: 6 },
    ],
  })
  assert.deepEqual(history[BENCH].map(s => [s.date.slice(0, 10), s.kg, s.reps, s.programId]), [
    ['2026-10-03', 62.5, 6, null],
    ['2026-10-01', 65, 5, null],
  ])
})

const history = buildExerciseHistory({
  exercises,
  sets: [
    set('old-squat', 1, 90, 3, '2026-09-01T10:00:00Z'),
    set('old-squat', 4, 80, 8, '2026-09-22T10:00:00Z'),
    set('cur-squat-mon', 1, 82.5, 8, '2026-10-06T10:00:00Z'),
    set('cur-squat-thu', 1, 75, 10, '2026-10-09T10:00:00Z'),
    set('cur-squat-mon', 2, 85, 8, '2026-10-13T10:00:00Z'),
    set('cur-squat-mon', 3, 87.5, 8, '2026-10-20T10:00:00Z'),
  ],
})

test('semana 1 de un programa nuevo: la última vez viene del programa anterior', () => {
  const fresh = buildExerciseHistory({ exercises, sets: [set('old-squat', 1, 90, 3, '2026-09-01T10:00:00Z'), set('old-squat', 4, 80, 8, '2026-09-22T10:00:00Z')] })
  assert.deepEqual(pickExerciseReference(fresh[SQUAT], { programId: 'cur', exerciseId: 'cur-squat-mon', week: 1 }), {
    last: { kg: 80, reps: 8, date: '2026-09-22T10:00:00Z' },
    record: { kg: 90, reps: 3, date: '2026-09-01T10:00:00Z' },
  })
})

test('no cuenta la propia sesión ni las semanas siguientes del programa abierto', () => {
  // Lunes de la semana 2: lo último es el jueves de la semana 1, aunque ya haya semana 3
  assert.deepEqual(pickExerciseReference(history[SQUAT], { programId: 'cur', exerciseId: 'cur-squat-mon', week: 2 }), {
    last: { kg: 75, reps: 10, date: '2026-10-09T10:00:00Z' },
    record: { kg: 90, reps: 3, date: '2026-09-01T10:00:00Z' },
  })
  // Jueves de la semana 2: el lunes de esa misma semana sí cuenta
  assert.equal(pickExerciseReference(history[SQUAT], { programId: 'cur', exerciseId: 'cur-squat-thu', week: 2 }).last.kg, 85)
})

test('sin récord aparte cuando la última vez es lo mejor', () => {
  const best = buildExerciseHistory({ exercises, sets: [set('old-squat', 1, 70, 8, '2026-09-01T10:00:00Z'), set('old-squat', 2, 80, 8, '2026-09-08T10:00:00Z')] })
  assert.deepEqual(pickExerciseReference(best[SQUAT], { programId: 'cur', exerciseId: 'cur-squat-mon', week: 1 }), {
    last: { kg: 80, reps: 8, date: '2026-09-08T10:00:00Z' },
    record: null,
  })
})

test('sin sesiones anteriores no hay referencia', () => {
  assert.equal(pickExerciseReference(undefined, { programId: 'cur', exerciseId: 'cur-bench', week: 1 }), null)
  assert.equal(pickExerciseReference(history[SQUAT], { programId: 'cur', exerciseId: 'cur-squat-mon', week: 1 })?.last.kg, 80)
  const onlyMine = buildExerciseHistory({ exercises, sets: [set('cur-squat-mon', 1, 80, 8, '2026-10-06T10:00:00Z')] })
  assert.equal(pickExerciseReference(onlyMine[SQUAT], { programId: 'cur', exerciseId: 'cur-squat-mon', week: 1 }), null)
})

test('ejercicios sin peso: cuentan las reps', () => {
  const dips = buildExerciseHistory({ exercises, sets: [set('old-squat', 1, 0, 12, '2026-09-01T10:00:00Z'), set('old-squat', 2, 0, 10, '2026-09-08T10:00:00Z')] })
  assert.deepEqual(pickExerciseReference(dips[SQUAT], { programId: 'cur', exerciseId: 'cur-squat-mon', week: 1 }), {
    last: { kg: 0, reps: 10, date: '2026-09-08T10:00:00Z' },
    record: { kg: 0, reps: 12, date: '2026-09-01T10:00:00Z' },
  })
})

test('cifras como se escriben en España, y sin peso solo las reps', () => {
  assert.equal(formatReferenceMark({ kg: 92.5, reps: 3 }), '92,5 kg × 3')
  assert.equal(formatReferenceMark({ kg: 100, reps: 5 }), '100 kg × 5')
  assert.equal(formatReferenceMark({ kg: 0, reps: 12 }), '12 reps')
})

test('el día va corto y en la zona del espacio', () => {
  const now = Date.parse('2026-12-06T10:00:00Z')
  assert.equal(formatReferenceDay('2026-11-21T10:00:00Z', { now }), '21 nov')
  // 23:30 UTC ya es el día siguiente en Madrid, y el mismo en Canarias
  assert.equal(formatReferenceDay('2026-11-21T23:30:00Z', { now }), '22 nov')
  assert.equal(formatReferenceDay('2026-11-21T23:30:00Z', { now, timeZone: 'Atlantic/Canary' }), '21 nov')
  // Hace casi un año o más: mes y año
  assert.equal(formatReferenceDay('2025-12-10T10:00:00Z', { now }), 'dic 2025')
  assert.equal(formatReferenceDay('2026-09-01T10:00:00Z', { now }), '1 sept')
  // Zona rara: no rompe
  assert.equal(formatReferenceDay('2026-11-21T10:00:00Z', { now, timeZone: 'Nada/Nada' }), '21 nov')
  assert.equal(formatReferenceDay('no es fecha', { now }), '')
})

test('textos de la línea', () => {
  const now = Date.parse('2026-12-06T10:00:00Z')
  assert.equal(describeExerciseReference(null), null)
  assert.deepEqual(
    describeExerciseReference({ last: { kg: 80, reps: 8, date: '2026-11-21T10:00:00Z' }, record: { kg: 92.5, reps: 3, date: '2026-09-01T10:00:00Z' } }, { now }),
    { last: '80 kg × 8', lastDay: '21 nov', record: '92,5 kg × 3' },
  )
  assert.deepEqual(
    describeExerciseReference({ last: { kg: 0, reps: 10, date: '2026-11-28T10:00:00Z' }, record: null }, { now }),
    { last: '10 reps', lastDay: '28 nov', record: null },
  )
})
