import test from 'node:test'
import assert from 'node:assert/strict'

const { bestE1rm, keyLiftProgress, keyLiftsError, setE1rm } = await import('../src/lib/season/key-lifts.js')

const SQUAT = 'squat'
const sets = [
  // Antes de la temporada (punto de partida)
  { exerciseId: SQUAT, date: '2026-10-20', weightKg: 120, reps: 5 },
  // Temporada desde el 2 de noviembre
  { exerciseId: SQUAT, date: '2026-11-03', weightKg: 125, reps: 5 },
  { exerciseId: SQUAT, date: '2026-11-17', weightKg: 130, reps: 3 },
  // Semana de test (23 de noviembre)
  { exerciseId: SQUAT, date: '2026-11-25', weightKg: 135, reps: 2 },
  // No cuentan: más de 12 repeticiones, sin carga
  { exerciseId: SQUAT, date: '2026-11-26', weightKg: 100, reps: 15 },
  { exerciseId: SQUAT, date: '2026-11-26', weightKg: 0, reps: 10 },
  { exerciseId: 'bench', date: '2026-11-25', weightKg: 200, reps: 1 },
]

test('e1RM como Analítica: Epley con 1 a 12 repeticiones y algo de carga', () => {
  assert.equal(setE1rm({ weightKg: 100, reps: 10 }), 100 * (1 + 10 / 30))
  assert.equal(setE1rm({ weightKg: 100, reps: 13 }), null)
  assert.equal(setE1rm({ weightKg: 0, reps: 5 }), null)
  assert.equal(setE1rm({ weightKg: 100, reps: 0 }), null)
  assert.deepEqual(bestE1rm(sets, SQUAT, '2026-11-23', '2026-11-29'), { e1rm: 144, date: '2026-11-25', weightKg: 135, reps: 2 })
})

test('progreso: semana objetivo, hasta esa semana y punto de partida', () => {
  const [test1, later] = keyLiftProgress({
    keyLifts: [
      { id: 'k1', exerciseId: SQUAT, weekStart: '2026-11-23', target: 140 },
      { id: 'k2', exerciseId: SQUAT, weekStart: '2026-12-14', target: 150 },
    ],
    sets,
    seasonStart: '2026-11-02',
    today: '2026-11-28',
  })
  assert.equal(test1.timing, 'current')
  assert.deepEqual(test1.inWeek, { e1rm: 144, date: '2026-11-25', weightKg: 135, reps: 2 })
  assert.equal(test1.untilWeek.e1rm, 145.8, '125 × 5 del 3 de noviembre: llegar antes también cuenta')
  assert.equal(test1.baseline.e1rm, 140, '120 × (1 + 5/30)')
  assert.equal(test1.percent, 104)
  assert.equal(test1.status, 'reached')
  assert.equal(later.inWeek, null, 'semana futura')
  assert.equal(later.untilWeek.e1rm, 145.8, 'lo mejor hasta hoy')
  assert.equal(later.status, 'pending')
})

test('una semana pasada sin llegar al objetivo', () => {
  const [missed] = keyLiftProgress({
    keyLifts: [{ id: 'k1', exerciseId: SQUAT, weekStart: '2026-11-16', target: 150 }],
    sets,
    seasonStart: '2026-11-02',
    today: '2026-11-28',
  })
  assert.equal(missed.status, 'missed')
  assert.equal(missed.untilWeek.e1rm, 145.8)
  assert.equal(missed.inWeek.e1rm, 143, '130 × (1 + 3/30)')
  assert.equal(missed.percent, 97)
})

test('como mucho 3 ejercicios, semanas de la temporada y sin repetir', () => {
  const weeks = ['2026-11-02', '2026-11-09', '2026-11-16']
  assert.equal(keyLiftsError([{ exerciseId: 'a', weekStart: '2026-11-16', target: 140 }], weeks), null)
  assert.match(keyLiftsError(['a', 'b', 'c', 'd'].map((exerciseId) => ({ exerciseId, weekStart: '2026-11-16', target: 100 })), weeks), /como mucho 3/)
  assert.match(keyLiftsError([{ exerciseId: 'a', weekStart: '2026-12-07', target: 140 }], weeks), /no es de la temporada/)
  assert.match(keyLiftsError([{ exerciseId: 'a', weekStart: '', target: 140 }], weeks), /tiene 3 semanas/)
  assert.match(keyLiftsError([{ exerciseId: 'a', weekStart: '2026-11-16', target: 0 }], weeks), /1 a 1000/)
  assert.match(keyLiftsError([{ exerciseId: 'a', weekStart: '2026-11-16', target: 100 }, { exerciseId: 'a', weekStart: '2026-11-18', target: 110 }], weeks), /ya tiene objetivo/)
})
