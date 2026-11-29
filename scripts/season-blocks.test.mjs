import test from 'node:test'
import assert from 'node:assert/strict'

const { NO_GROUP, OTHER_GROUPS, catalogGroupOf, groupResolver, sortGroups } = await import('../src/lib/season/muscle-groups.js')
const { blockTemplateError, fillBlock } = await import('../src/lib/season/block-template.js')
const { aggregateStrengthWeeks, loggedSetsFromRows } = await import('../src/lib/season/strength.js')
const { mondayOf } = await import('../src/lib/season/volume.js')

const MUSCLE_GROUPS = [
  { name: 'Pecho', legacy_key: 'pecho', counts_for_volume: true },
  { name: 'Cuádriceps', legacy_key: 'cuádriceps', counts_for_volume: true },
  { name: 'Isquiotibiales', legacy_key: 'femorales', counts_for_volume: true },
  { name: 'Piernas', legacy_key: null, counts_for_volume: false },
]

test('grupo de un ejercicio como en Analítica: catálogo, después clave interna; Piernas no cuenta', () => {
  const groupOf = groupResolver(MUSCLE_GROUPS)
  assert.equal(groupOf({ catalog_group: 'Pecho', muscle_group: 'tríceps' }), 'Pecho', 'solo el grupo principal')
  assert.equal(groupOf({ catalog_group: null, muscle_group: 'femorales' }), 'Isquiotibiales')
  assert.equal(groupOf({ catalog_group: 'Piernas' }), OTHER_GROUPS)
  assert.equal(groupOf({ catalog_group: null, muscle_group: null }), NO_GROUP)
  assert.equal(groupOf({ catalog_group: 'Antebrazo' }), 'Antebrazo', 'un grupo que no está en la tabla cuenta')
  assert.equal(catalogGroupOf({ exercise_catalog: [{ primary_group: 'Pecho' }] }), 'Pecho')
  assert.deepEqual(sortGroups([NO_GROUP, 'Pecho', OTHER_GROUPS, 'Cuádriceps']), ['Pecho', 'Cuádriceps', OTHER_GROUPS, NO_GROUP])
})

test('series por grupo: programado, hecho y días de cada grupo en la semana', () => {
  const weeks = aggregateStrengthWeeks({
    weekStarts: ['2026-11-30'],
    mondayOf,
    planned: [
      { date: '2026-11-30', dayId: 'A', exercises: [{ sets: 4, group: 'Cuádriceps' }, { sets: 3, group: 'Pecho' }, { sets: 2, group: NO_GROUP }] },
      { date: '2026-12-03', dayId: 'B', exercises: [{ sets: 3, group: 'Cuádriceps' }, { sets: 3, group: OTHER_GROUPS }] },
    ],
    loggedSets: [
      { date: '2026-11-30', dayId: 'A', group: 'Cuádriceps' },
      { date: '2026-11-30', dayId: 'A', group: 'Cuádriceps' },
      { date: '2026-11-30', dayId: 'A', group: NO_GROUP },
    ],
  })
  const { groups, planned } = weeks['2026-11-30']
  assert.equal(planned.sets, 15, 'el total incluye los sin grupo y los que no cuentan')
  assert.deepEqual(groups['Cuádriceps'], { planned: 7, done: 2, days: 2, doneDays: 1 })
  assert.deepEqual(groups['Pecho'], { planned: 3, done: 0, days: 1, doneDays: 0 })
  assert.deepEqual(groups[NO_GROUP], { planned: 2, done: 1, days: 1, doneDays: 1 })
  assert.deepEqual(groups[OTHER_GROUPS], { planned: 3, done: 0, days: 1, doneDays: 0 })
})

test('sin grupos en la entrada no se reparte nada (fase 1)', () => {
  const weeks = aggregateStrengthWeeks({ weekStarts: ['2026-11-30'], mondayOf, planned: [{ date: '2026-11-30', exercises: [{ sets: 3 }] }] })
  assert.deepEqual(weeks['2026-11-30'].groups, {})
})

test('cada serie registrada lleva el grupo de su ejercicio', () => {
  const groupOf = groupResolver(MUSCLE_GROUPS)
  const [set] = loggedSetsFromRows(
    [{ performed_at: '2026-11-30T10:00:00Z', rir: 2, training_exercises: { day_id: 'A', muscle_group: 'pecho', exercise_catalog: null } }],
    (date) => date.toISOString().slice(0, 10),
    (exercise) => groupOf({ catalog_group: catalogGroupOf(exercise), muscle_group: exercise?.muscle_group }),
  )
  assert.equal(set.group, 'Pecho')
})

test('plantilla de bloque: el ejemplo de la propuesta (§4.6)', () => {
  const weeks = ['2026-02-02', '2026-02-09', '2026-02-16', '2026-02-23', '2026-03-02', '2026-03-09']
    .map((weekStart, index) => ({ weekStart, weekType: index === 2 ? 'descarga' : 'carga', hasTargets: index === 0 }))
  const filled = fillBlock({
    weeks, startSets: 50, stepSets: 4, rirFrom: 3, rirTo: 1, deloadEvery: 4, deloadPercent: 60, deloadRirPlus: 2,
    groups: { 'Cuádriceps': 12, 'Pecho': 10 },
  })
  assert.deepEqual(filled.map((week) => [week.sets, week.rir, week.deload]), [
    [50, 3, false], [54, 2.5, false], [58, 2, false], [35, 4, true], [62, 1.5, false], [66, 1, false],
  ])
  assert.deepEqual(filled[3].groups, { 'Cuádriceps': 8, 'Pecho': 7 }, 'los grupos bajan como el total (35/50)')
  assert.deepEqual(filled[5].groups, { 'Cuádriceps': 16, 'Pecho': 13 })
  assert.deepEqual(filled.map((week) => week.weekType), ['carga', 'carga', 'carga', 'descarga', 'carga', 'carga'])
  assert.deepEqual(filled.map((week) => week.typeChanges), [false, false, true, true, false, false])
  assert.equal(filled[0].overwrites, true, 'la vista previa marca las semanas con objetivos')
})

test('plantilla sin descargas ni RIR y con datos no válidos', () => {
  const weeks = [{ weekStart: '2026-02-02', weekType: 'test', hasTargets: false }, { weekStart: '2026-02-09', weekType: 'carga', hasTargets: false }]
  const filled = fillBlock({ weeks, startSets: 40, stepSets: -2, rirFrom: null, rirTo: null, deloadEvery: null, deloadPercent: 60, deloadRirPlus: 1 })
  assert.deepEqual(filled.map((week) => [week.sets, week.rir, week.weekType]), [[40, null, 'test'], [38, null, 'carga']])
  const valid = { weekCount: 4, startSets: 50, stepSets: 4, rirFrom: 3, rirTo: 1, deloadEvery: 4, deloadPercent: 60, deloadRirPlus: 2 }
  assert.equal(blockTemplateError(valid), null)
  assert.match(blockTemplateError({ ...valid, rirTo: 1.3 }), /medios/)
  assert.match(blockTemplateError({ ...valid, deloadEvery: 1 }), /2 a 12/)
  assert.match(blockTemplateError({ ...valid, startSets: 0 }), /1 a 1000/)
})
