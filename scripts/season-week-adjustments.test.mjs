import test from 'node:test'
import assert from 'node:assert/strict'

const {
  adjustExercise, adjustedTotals, adjustmentError, adjustmentFor, adjustmentFromRow, adjustmentIndex, adjustmentToRow, describeAdjustment,
  shouldNotifyAdjustment,
} = await import('../src/lib/training/week-adjustments.js')
const { aggregateStrengthWeeks } = await import('../src/lib/season/strength.js')
const { mondayOf } = await import('../src/lib/season/volume.js')

const deload = { setsMode: 'percent', setsValue: 60, rirDelta: 1, note: null }

test('descarga al 60 % y RIR +1: se redondea y nunca baja de 1 serie', () => {
  assert.deepEqual(adjustExercise({ sets: 5, rir: 2 }, deload), { sets: 3, rir: 3 })
  assert.deepEqual(adjustExercise({ sets: 4, rir: 1.5 }, deload), { sets: 2, rir: 2.5 }, '2,4 → 2')
  assert.deepEqual(adjustExercise({ sets: 1, rir: null }, deload), { sets: 1, rir: null }, 'sin RIR sigue sin él')
  assert.deepEqual(adjustExercise({ sets: 3, rir: 9.5 }, deload), { sets: 2, rir: 10 }, 'el RIR no pasa de 10')
  assert.deepEqual(adjustExercise({ sets: null, rir: '2' }, deload), { sets: null, rir: 3 })
  assert.deepEqual(adjustExercise({ sets: 4, rir: 2 }, null), { sets: 4, rir: 2 }, 'sin ajuste no cambia')
})

test('progresión: +1 serie por ejercicio y quitar sin bajar de 1', () => {
  assert.deepEqual(adjustExercise({ sets: 3, rir: 2 }, { setsMode: 'delta', setsValue: 1, rirDelta: 0 }), { sets: 4, rir: 2 })
  assert.deepEqual(adjustExercise({ sets: 2, rir: 2 }, { setsMode: 'delta', setsValue: -3, rirDelta: -1 }), { sets: 1, rir: 1 })
})

test('en una superserie cada ejercicio recibe el mismo ajuste y las rondas siguen cuadrando', () => {
  const superset = [{ sets: 3, rir: 2 }, { sets: 3, rir: 2 }]
  const adjusted = superset.map((exercise) => adjustExercise(exercise, deload))
  assert.deepEqual(adjusted, [{ sets: 2, rir: 3 }, { sets: 2, rir: 3 }])
  assert.deepEqual(adjustedTotals([...superset, { sets: 4, rir: 1 }], deload), { sets: 6, rir: 2.7 }, '(2·3 + 2·3 + 2·2) / 6')
})

test('validación, filas y textos', () => {
  assert.equal(adjustmentError(deload), null)
  assert.match(adjustmentError({ setsMode: 'percent', setsValue: 5, rirDelta: 0 }), /10 a 300/)
  assert.match(adjustmentError({ setsMode: 'delta', setsValue: 1.5, rirDelta: 0 }), /1 a 20/)
  assert.match(adjustmentError({ setsMode: 'same', setsValue: null, rirDelta: 0 }), /no cambia nada/)
  assert.match(adjustmentError({ setsMode: 'same', setsValue: null, rirDelta: 0.3 }), /medios/)
  assert.deepEqual(adjustmentToRow({ setsMode: 'same', setsValue: 50, rirDelta: 1, note: '  ' }), { sets_mode: 'same', sets_value: null, rir_delta: 1, note: null })
  const index = adjustmentIndex([{ program_id: 'p1', week_index: 7, sets_mode: 'percent', sets_value: '60.0', rir_delta: '1.0', note: 'Descarga' }])
  assert.deepEqual(adjustmentFor(index, 'p1', 7), { setsMode: 'percent', setsValue: 60, rirDelta: 1, note: 'Descarga' })
  assert.equal(adjustmentFor(index, 'p1', 6), null)
  assert.equal(adjustmentFromRow(null), null)
  assert.equal(describeAdjustment(deload), 'Series al 60 % · RIR +1')
  assert.equal(describeAdjustment({ setsMode: 'delta', setsValue: -1, rirDelta: -0.5 }), '−1 serie por ejercicio · RIR −0,5')
})

test('la temporada anota los ajustes de cada semana', () => {
  const weeks = aggregateStrengthWeeks({
    weekStarts: ['2026-11-30'],
    mondayOf,
    planned: [
      { date: '2026-11-30', programName: 'Fuerza 5x5', exercises: [{ sets: 3, rir: 3 }], adjustment: 'Series al 60 % · RIR +1' },
      { date: '2026-12-02', programName: 'Fuerza 5x5', exercises: [{ sets: 2, rir: 3 }], adjustment: 'Series al 60 % · RIR +1' },
    ],
  })
  assert.deepEqual(weeks['2026-11-30'].adjustments, ['«Fuerza 5x5»: Series al 60 % · RIR +1'])
  assert.equal(weeks['2026-11-30'].planned.sets, 5)
})

test('se avisa al atleta solo si el ajuste es de la semana en curso o de una futura', () => {
  assert.equal(shouldNotifyAdjustment('2026-12-06', '2026-12-06'), true, 'domingo de la semana en curso')
  assert.equal(shouldNotifyAdjustment('2026-12-13', '2026-12-06'), true, 'semana futura')
  assert.equal(shouldNotifyAdjustment('2026-11-29', '2026-12-06'), false, 'semana pasada')
  assert.equal(shouldNotifyAdjustment(null, '2026-12-06'), false)
})
