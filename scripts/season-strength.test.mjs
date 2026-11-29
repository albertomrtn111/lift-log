import test from 'node:test'
import assert from 'node:assert/strict'

const {
  aggregateStrengthWeeks, loggedSetsFromRows, prescribedLoad, rirStatus, strengthWeekWarnings, validRir,
} = await import('../src/lib/season/strength.js')
const {
  aggregateSeasonVolume, formatAmount, mondayOf, normalizeTargetValue, parseTargetInput, strengthTarget,
  targetAmount, targetColumn, targetInputValue,
} = await import('../src/lib/season/volume.js')

const WEEK = '2026-11-30'
const NEXT = '2026-12-07'

// Día A: superserie C1/C2 de 3 series cada una (cuentan las 6) + sentadilla 4 × RIR 1
const dayA = [
  { sets: 4, rir: 1 },
  { sets: 3, rir: 2, superset_key: 'C' },
  { sets: 3, rir: 2, superset_key: 'C' },
]
// Día B: un ejercicio sin RIR (no cuenta para el RIR, sí para las series)
const dayB = [{ sets: 5, rir: 3 }, { sets: 2, rir: null }]

test('series prescritas: cada ejercicio de una superserie cuenta sus series', () => {
  assert.deepEqual(prescribedLoad(dayA), { sets: 10, rirWeighted: 4 + 6 + 6, rirSets: 10 })
  assert.deepEqual(prescribedLoad(dayB), { sets: 7, rirWeighted: 15, rirSets: 5 })
  assert.deepEqual(prescribedLoad([{ sets: null, rir: 2 }, { sets: 0, rir: 1 }]), { sets: 0, rirWeighted: 0, rirSets: 0 })
  assert.deepEqual(prescribedLoad([{ sets: 3, rir: '1.5' }]), { sets: 3, rirWeighted: 4.5, rirSets: 3 })
})

test('programado: sesiones, series y RIR pesado por series; solo los días del calendario', () => {
  const weeks = aggregateStrengthWeeks({
    weekStarts: [WEEK, NEXT],
    mondayOf,
    planned: [
      { date: '2026-11-30', dayId: 'A', programName: 'Fuerza 5x5', exercises: dayA },
      { date: '2026-12-02', dayId: 'B', programName: 'Fuerza 5x5', exercises: dayB },
      // Semana siguiente: el día B quitado por el coach ya no llega aquí
      { date: '2026-12-07', dayId: 'A', programName: 'Fuerza 5x5', exercises: dayA },
    ],
  })
  assert.deepEqual(weeks[WEEK].planned, { sessions: 2, sets: 17, rir: 2.1 }, '(16 + 15) / 15 = 2,07')
  assert.deepEqual(weeks[WEEK].programNames, ['Fuerza 5x5'])
  assert.deepEqual(weeks[NEXT].planned, { sessions: 1, sets: 10, rir: 1.6 })
})

test('hecho: series por su fecha real y sesión marcada o con series, sin contar dos veces', () => {
  const weeks = aggregateStrengthWeeks({
    weekStarts: [WEEK, NEXT],
    mondayOf,
    completed: [
      // Día A marcado el lunes; sus series del lunes y del martes son la misma sesión
      { date: '2026-11-30', dayId: 'A' },
      // Día C marcado sin ninguna serie registrada: cuenta
      { date: '2026-12-04', dayId: 'C' },
    ],
    loggedSets: [
      { date: '2026-11-30', dayId: 'A', rir: 1 },
      { date: '2026-11-30', dayId: 'A', rir: 2 },
      { date: '2026-12-01', dayId: 'A', rir: null },
      // Día B sin marcar, con series: cuenta como sesión
      { date: '2026-12-02', dayId: 'B', rir: 3, estimated: true },
      { date: '2026-12-02', dayId: 'B', rir: 3 },
      // Serie del día A registrada el lunes siguiente: cuenta en su fecha real
      { date: '2026-12-07', dayId: 'A', rir: 0 },
    ],
  })
  assert.deepEqual(weeks[WEEK].done, { sessions: 3, sets: 5, rir: 2.3 }, 'A + C + B; RIR (1 + 2 + 3 + 3) / 4 = 2,25')
  assert.equal(weeks[WEEK].doneEstimated, 1)
  assert.deepEqual(weeks[NEXT].done, { sessions: 1, sets: 1, rir: 0 })
})

test('sin día del programa, las series se agrupan por fecha', () => {
  const weeks = aggregateStrengthWeeks({
    weekStarts: [WEEK],
    mondayOf,
    completed: [{ date: '2026-11-30' }],
    loggedSets: [{ date: '2026-11-30' }, { date: '2026-12-01' }, { date: '2026-12-01' }],
  })
  assert.equal(weeks[WEEK].done.sessions, 2)
  assert.equal(weeks[WEEK].done.rir, null, 'sin RIR registrado')
})

test('series registradas con el criterio de Analítica: solo con fecha real, en el día local', () => {
  const madrid = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' })
  const sets = loggedSetsFromRows([
    { performed_at: '2026-11-29T23:30:00Z', rir: 2, performed_at_estimated: false, training_exercises: { day_id: 'A' } },
    { performed_at: null, rir: 1, training_exercises: { day_id: 'A' } },
    { performed_at: '2026-10-20T10:00:00Z', rir: null, performed_at_estimated: true, training_exercises: [{ day_id: 'B' }] },
  ], (date) => madrid.format(date))
  assert.deepEqual(sets, [
    { date: '2026-11-30', dayId: 'A', rir: 2, estimated: false },
    { date: '2026-10-20', dayId: 'B', rir: null, estimated: true },
  ])
})

test('la temporada junta cardio y fuerza con las tres medidas', () => {
  const volume = aggregateSeasonVolume({
    weekStarts: [WEEK],
    plannedCardio: [{ date: '2026-12-01', discipline: 'run', minutes: 45, km: 9 }],
    plannedStrength: [{ date: '2026-11-30', dayId: 'A', programName: 'Fuerza 5x5', exercises: dayA }],
    doneCardio: [],
    stravaActivities: [],
    doneStrength: [{ date: '2026-11-30', dayId: 'A' }],
    loggedStrengthSets: [{ date: '2026-11-30', dayId: 'A', rir: 1 }, { date: '2026-11-30', dayId: 'A', rir: 2 }],
  })
  const strength = volume[WEEK].strength
  assert.deepEqual(strength.planned, { minutes: 0, km: 0, sessions: 1, sets: 10, rir: 1.6 })
  assert.deepEqual(strength.done, { minutes: 0, km: 0, sessions: 1, sets: 2, rir: 1.5 })
  assert.deepEqual(strength.programNames, ['Fuerza 5x5'])
  assert.deepEqual(volume[WEEK].run.planned, { minutes: 45, km: 9, sessions: 1 })
})

test('lectura del RIR: 0,5 de margen, más alto es más suave', () => {
  assert.equal(rirStatus(null, 2), 'none')
  assert.equal(rirStatus(1.5, null), 'empty')
  assert.equal(rirStatus(1.5, 2), 'ok')
  assert.equal(rirStatus(1.5, 1), 'ok')
  assert.equal(rirStatus(1.5, 2.3), 'low', 'más lejos del fallo: ámbar')
  assert.equal(rirStatus(2, 1.2), 'high', 'más cerca del fallo: violeta')
})

test('avisos por orden de importancia y como mucho dos', () => {
  const programNames = ['Fuerza 5x5']
  assert.deepEqual(strengthWeekWarnings({
    weekType: 'descarga', target: { sessions: 2, sets: 32, rir: 3 }, planned: { sessions: 3, sets: 54, rir: 2 }, programNames,
  }).map((warning) => warning.kind), ['deload', 'rir'], 'descarga con el programa igual; las series no se repiten')
  assert.equal(strengthWeekWarnings({
    weekType: 'carga', target: { sessions: 3, sets: 58, rir: 1.5 }, planned: { sessions: 3, sets: 54, rir: 2 }, programNames,
  }).length, 0, '54 de 58 es el 93 % y RIR a 0,5')
  const [sets] = strengthWeekWarnings({
    weekType: 'carga', target: { sessions: 3, sets: 70, rir: null }, planned: { sessions: 3, sets: 54, rir: 2 }, programNames,
  })
  assert.deepEqual(sets, { kind: 'sets', message: '«Fuerza 5x5» tiene 54 series esta semana y la temporada pide 70.' })
  assert.deepEqual(strengthWeekWarnings({
    weekType: 'carga', target: { sessions: 3, sets: null, rir: null }, planned: { sessions: 0, sets: 0, rir: null },
  }), [{ kind: 'no_program', message: 'Sin programa de fuerza esta semana: la temporada pide 3 sesiones.' }])
  assert.equal(strengthWeekWarnings({
    weekType: 'descarga', target: { sessions: 2, sets: null, rir: null }, planned: { sessions: 3, sets: 30, rir: 2 },
  })[0].message, 'Semana de descarga: hay 3 sesiones de fuerza y la temporada pide 2.')
  assert.equal(strengthWeekWarnings({
    weekType: 'carga', target: null, planned: { sessions: 3, sets: 30, rir: 2 },
  }).length, 0, 'sin objetivo no hay avisos')
})

test('objetivo de fuerza: columnas, entrada del coach y redondeo', () => {
  const row = { target_sessions: 3, target_sets: 58, target_rir: 1.5 }
  assert.deepEqual(strengthTarget(row), { sessions: 3, sets: 58, rir: 1.5 })
  assert.equal(targetAmount(row, 'sets'), 58)
  assert.equal(targetColumn('rir'), 'target_rir')
  assert.equal(parseTargetInput('58', 'sets'), 58)
  assert.ok(Number.isNaN(parseTargetInput('58,5', 'sets')))
  assert.equal(parseTargetInput('1,5', 'rir'), 1.5)
  assert.equal(parseTargetInput('0', 'rir'), 0)
  assert.ok(Number.isNaN(parseTargetInput('1,3', 'rir')), 'el RIR va en medios')
  assert.ok(Number.isNaN(parseTargetInput('11', 'rir')))
  assert.equal(targetInputValue(1.5, 'rir'), '1,5')
  assert.equal(formatAmount(58, 'sets'), '58 series')
  assert.equal(formatAmount(1.5, 'rir'), 'RIR 1,5')
  assert.equal(normalizeTargetValue(57.6, 'sets'), 58)
  assert.equal(normalizeTargetValue(1.25, 'rir'), null)
  assert.equal(validRir(2.5), 2.5)
})
