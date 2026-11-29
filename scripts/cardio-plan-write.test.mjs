import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { CardioPlanError, prepareCardioPlan, toLegacyBlocks, validateCardioPlanV2 } from '../src/lib/cardio/plan-write.js'
import { cardioPlanInput, findV1Blocks, readCardioPlan } from '../src/lib/cardio/plan-model.js'
import { buildCardioSessionView, cardioViewToText } from '../src/lib/cardio/session-view.js'
import {
  analyzeCardioStructure, calculateCardioStructureTotals, cardioSessionMetrics, hasRenderableCardioBlocks, prepareCardioSessionPlan,
  resolveCardioPlanForDisplay, summarizeCardioStructure,
} from '../src/lib/cardio/structure.js'
import { cardioPlanInputFromSession, mergeCardioPlanEdit } from './legacy/mcp-cardio-plan-0.27.js'

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/cardio/${name}.json`, import.meta.url), 'utf8'))
const v2Examples = fixture('v2-examples')
const v1Rows = fixture('v1-rows')
const example = (key) => v2Examples.find((item) => item.key === key).row

let counter = 0
const makeId = (prefix) => `${prefix}-t${++counter}`

/** Lo que enviaría el editor para un ejemplo: sin estimate, context, blocks ni version. */
function draftOf(row) {
  const { estimate: _estimate, context: _context, blocks: _blocks, version: _version, mode: _mode, ...structure } = row.structure
  return { structure, customName: row.name }
}

function saved(row, prepared) {
  return { ...row, ...prepared.columns }
}

const viewText = (row) => cardioViewToText(buildCardioSessionView(cardioPlanInput(row)))

// Contexto de un atleta con umbrales (pulso Friel con LTHR 170 y ritmo umbral 4:30/km).
const context = { zones: { hr: [145, 153, 162, 170], pace: [348, 308, 286, 267] }, easy_pace_s_per_km: 328, captured_at: '2026-11-28' }

test('the five design examples keep their totals and the saved row shows what the draft showed (test 2)', () => {
  const expected = {
    'umbral-3x3': { km: 13, min: 71.9, metrics: '≈ 13 km · ≈ 1 h 10 min' },
    'series-2x5x400': { km: null, min: 50.2, metrics: '4 km + 25 min por tiempo · ≈ 50 min' },
    'rodaje-45': { km: null, min: 45, metrics: '45 min' },
    'hyrox-simulacion': { km: null, min: null, metrics: '8 km de carrera + 8 estaciones' },
    'emom-estaciones': { km: null, min: 25, metrics: '3 estaciones · 25 min' },
  }
  for (const [key, totals] of Object.entries(expected)) {
    const row = example(key)
    const prepared = prepareCardioPlan(draftOf(row), { context: null, makeId })
    const stored = saved(row, prepared)
    assert.equal(prepared.version, 2, key)
    assert.equal(stored.target_distance_km, totals.km, key)
    assert.equal(stored.target_duration_min, totals.min, key)
    assert.equal(stored.target_pace, null, key)
    assert.equal(buildCardioSessionView(stored).metricsText, totals.metrics, key)
    // La vista del borrador preparado es la de la fila guardada (y la del fichero del diseño).
    assert.equal(viewText(stored), viewText(row), key)
    assert.deepEqual(cardioSessionMetrics(stored), {
      distanceKm: totals.km, durationMin: totals.min,
      distanceStatus: cardioSessionMetrics(stored).distanceStatus, durationStatus: cardioSessionMetrics(stored).durationStatus,
    }, key)
  }
})

test('target_* follows exact > planned > estimated > empty, and a partial total is never stored', () => {
  const umbral = example('umbral-3x3')
  const declared = prepareCardioPlan(draftOf(umbral), { context: null, makeId })
  assert.equal(declared.totals.distance.status, 'declared')
  assert.deepEqual(declared.columns.structure.declared, { distance_m: 13000, duration_s: null })
  assert.equal(declared.totals.duration.status, 'estimated')

  const { declared: _declared, ...withoutDeclared } = draftOf(umbral).structure
  const partial = prepareCardioPlan({ structure: withoutDeclared }, { context: null, makeId })
  assert.equal(partial.columns.target_distance_km, null)
  assert.equal(partial.estimate.distance_status, 'partial')
  assert.equal(partial.estimate.distance_m, 9600)
  assert.ok(!('declared' in partial.columns.structure))

  // Con umbrales: el calentamiento y la vuelta a la calma se estiman con el ritmo suave (≈ 14,7 km),
  // pero sigue mandando el previsto del entrenador.
  const withContext = prepareCardioPlan(draftOf(umbral), { context, makeId })
  assert.equal(withContext.estimate.distance_status, 'estimated')
  assert.equal(Math.round(withContext.estimate.distance_m / 100) / 10, 14.7)
  assert.equal(withContext.columns.target_distance_km, 13)
  assert.deepEqual(withContext.columns.structure.context, context)
  // 13 km frente a ≈ 14,7 km: menos de un 15 %, sin aviso.
  assert.ok(!withContext.warnings.some((line) => /se aleja/.test(line)))
  assert.ok(prepareCardioPlan({ ...draftOf(umbral), structure: { ...draftOf(umbral).structure, declared: { distance_m: 11000 } } }, { context, makeId }).warnings.some((line) => /se aleja más de un 15 %/.test(line)))
  const estimated = prepareCardioPlan({ structure: withoutDeclared }, { context, makeId })
  assert.equal(estimated.columns.target_distance_km, 14.722)

  const hyrox = prepareCardioPlan(draftOf(example('hyrox-simulacion')), { context: null, makeId })
  assert.equal(hyrox.columns.target_distance_km, null)
  assert.equal(hyrox.columns.target_duration_min, null)
  assert.equal(hyrox.estimate.run_distance_m, 8000)
  assert.equal(hyrox.estimate.station_distance_m, 2480)
  assert.equal(cardioSessionMetrics(saved(example('hyrox-simulacion'), hyrox)).distanceKm, null)
  // Con umbrales se estiman el calentamiento y la vuelta a la calma; las estaciones siguen sin tiempo.
  const hyroxWithContext = prepareCardioPlan(draftOf(example('hyrox-simulacion')), { context, makeId })
  assert.equal(hyroxWithContext.estimate.distance_status, 'estimated')
  assert.equal(hyroxWithContext.columns.target_duration_min, null)
  const planned = prepareCardioPlan({ ...draftOf(example('hyrox-simulacion')), targetDurationMin: 90 }, { context: null, makeId })
  assert.equal(planned.columns.target_duration_min, 90)
  assert.equal(buildCardioSessionView(saved(example('hyrox-simulacion'), planned)).totals.duration.text, '≈ 1 h 30 min')
})

test('a planned total that contradicts an exact one is refused; one that matches is dropped', () => {
  const rodaje = draftOf(example('rodaje-45'))
  assert.throws(() => prepareCardioPlan({ ...rodaje, targetDurationMin: 50 }, { context: null, makeId }), /suman 45 min y el tiempo previsto dice 50 min/)
  const same = prepareCardioPlan({ ...rodaje, targetDurationMin: 45 }, { context: null, makeId })
  assert.ok(!('declared' in same.columns.structure))
  assert.equal(same.totals.duration.status, 'exact')
  const { declared: _declared, ...open } = draftOf(example('umbral-3x3')).structure
  assert.throws(() => prepareCardioPlan({ structure: open, targetDistanceKm: 5 }, { context: null, makeId }), /ya suman 9,6 km; la distancia prevista \(5 km\) no puede ser menor/)
  assert.throws(() => prepareCardioPlan({ ...draftOf(example('umbral-3x3')), targetDistanceKm: 14 }, { context: null, makeId }), /escrita dos veces/)
})

test('validation explains the problem next to the step that causes it (§4.4)', () => {
  const plan = { sport: 'hybrid', sections: [
    { id: 'sec-a', kind: 'main', items: [
      { id: 'st-a', type: 'active', duration: { type: 'distance' } },
      { id: 'st-b', type: 'rest', duration: { type: 'distance', value: 200 } },
      { id: 'st-c', type: 'station', duration: { type: 'reps', value: 10 } },
      { id: 'rep-a', type: 'repeat', times: 0, items: [] },
      { id: 'rep-b', type: 'repeat', format: 'emom', times: 4, items: [{ id: 'rep-c', type: 'repeat', times: 2, items: [{ type: 'active', duration: { type: 'time', value: 30 } }] }] },
      { id: 'rep-d', type: 'repeat', format: 'amrap', items: [{ type: 'active', duration: { type: 'time', value: 30 } }] },
      { id: 'rep-e', type: 'repeat', times: 2, interval_scope: 'round', items: [{ id: 'rep-f', type: 'repeat', times: 2, items: [{ id: 'rep-g', type: 'repeat', times: 2, items: [{ type: 'active', duration: { type: 'time', value: 30 } }] }] }] },
    ] },
    { id: 'sec-b', kind: 'warmup', items: [{ type: 'active', duration: { type: 'time', value: 60 }, targets: [{ type: 'pace', min: '4:2x' }] }] },
  ] }
  const issues = validateCardioPlanV2(plan)
  const messages = (id) => issues.filter((issue) => issue.id === id).map((issue) => issue.message)
  assert.deepEqual(messages('st-a'), ['Este paso necesita cuánto dura: distancia, tiempo o libre.'])
  assert.deepEqual(messages('st-b'), ['Un descanso parado no lleva distancia. Si es en movimiento, elige Recuperar.'])
  assert.deepEqual(messages('st-c'), ['Escribe qué ejercicio es la estación.'])
  assert.deepEqual(messages('rep-a'), ['Las veces van de 1 a 100.', 'Una repetición necesita al menos un paso dentro.'])
  assert.deepEqual(messages('rep-b'), ['Indica cada cuánto empieza (EMOM).'])
  assert.deepEqual(messages('rep-c'), ['En un EMOM o un AMRAP no se pueden meter repeticiones.'])
  assert.deepEqual(messages('rep-d'), ['Indica el tiempo límite (AMRAP).'])
  assert.deepEqual(messages('rep-e'), ['Hacer todo en el mismo minuto solo vale en un EMOM.'])
  assert.deepEqual(messages('rep-g'), ['Solo se puede meter una repetición dentro de otra una vez.'])
  assert.deepEqual(messages('sec-b'), ['Solo hay un calentamiento y va el primero.'])
  assert.ok(issues.some((issue) => issue.message === 'Escribe el ritmo o el tiempo como m:ss (por ejemplo 4:30).'))
  assert.equal(issues.find((issue) => issue.id === 'st-b').where, 'Parte principal › paso 2')
  assert.equal(issues.find((issue) => issue.id === 'rep-c').where, 'Parte principal › repetición 5 › repetición 1')
  assert.throws(() => prepareCardioPlan({ structure: plan }), (error) => error instanceof CardioPlanError && error.issues.length === issues.length)

  const many = { sport: 'run', sections: [{ kind: 'main', items: Array.from({ length: 61 }, () => ({ type: 'active', duration: { type: 'time', value: 60 } })) }] }
  assert.ok(validateCardioPlanV2(many).some((issue) => issue.message === 'La sesión tiene demasiados pasos (máximo 60).'))
  const expanded = { sport: 'run', sections: [{ kind: 'main', items: [{ type: 'repeat', times: 100, items: [
    { type: 'repeat', times: 5, items: [{ type: 'active', duration: { type: 'time', value: 10 } }] },
  ] }] }] }
  assert.throws(() => prepareCardioPlan({ structure: expanded }), /máximo 400/)
  assert.deepEqual(validateCardioPlanV2({ sections: [] }).map((issue) => issue.message), ['Añade al menos un bloque con un paso.'])
})

test('times and paces written as m:ss are read as seconds and ranges are sorted', () => {
  const prepared = prepareCardioPlan({ structure: { sport: 'run', sessionType: 'series', sections: [{ kind: 'main', items: [
    { type: 'repeat', times: 3, skip_last_recovery: true, items: [
      { type: 'active', duration: { type: 'distance', value: 1000 }, targets: [{ type: 'pace', min: '4:28', max: '4:24', per_m: 1000 }] },
      { type: 'recovery', duration: { type: 'time', value: 90 } },
    ] },
  ] }] } }, { context: null, makeId })
  const target = prepared.columns.structure.sections[0].items[0].items[0].targets[0]
  assert.deepEqual([target.min, target.max], [264, 268])
  assert.equal(buildCardioSessionView(prepared.columns).mainSetText, '3 × 1 km a 4:24–4:28/km')
})

test('merge by id keeps unknown keys of the steps that stay, drops removed steps and keeps aiPlan', () => {
  const row = example('series-2x5x400')
  const first = prepareCardioPlan(draftOf(row), { context: null, makeId })
  const stored = structuredClone(first.columns.structure)
  stored.aiPlan = { week: 3 }
  stored.sections[1].items[0].items[0].items[0].watch_id = 'w-1'
  stored.sections[1].items[0].garmin = { repeat: true }
  stored.sections[2].items[0].watch_id = 'w-cooldown'
  stored.estimate = { stale: true }
  const draft = structuredClone(draftOf(row))
  draft.structure.sections[1].items[0].items[0].items[0].targets = [{ type: 'time', min: 80, max: 82 }]
  draft.structure.sections.pop()
  draft.structure.sections[0].items.push({ type: 'active', duration: { type: 'time', value: 120 } })
  const next = prepareCardioPlan(draft, { previous: { structure: stored, planned_structure: stored }, context: null, makeId })
  const structure = next.columns.structure
  assert.deepEqual(structure.aiPlan, { week: 3 })
  assert.equal(structure.sections[1].items[0].items[0].items[0].watch_id, 'w-1')
  assert.deepEqual(structure.sections[1].items[0].items[0].items[0].targets, [{ type: 'time', min: 80, max: 82 }])
  assert.deepEqual(structure.sections[1].items[0].garmin, { repeat: true })
  assert.ok(!JSON.stringify(structure).includes('w-cooldown'))
  assert.equal(structure.sections.length, 2)
  assert.match(structure.sections[0].items[1].id, /^st-t\d+$/)
  assert.notEqual(structure.estimate.stale, true)
  assert.deepEqual(next.columns.planned_structure, structure)
  // Ids repetidos: el segundo recibe uno nuevo.
  const twice = prepareCardioPlan({ structure: { sport: 'run', sections: [{ id: 'a', kind: 'main', items: [
    { id: 'x', type: 'active', duration: { type: 'time', value: 60 } }, { id: 'x', type: 'active', duration: { type: 'time', value: 60 } },
  ] }] } }, { context: null, makeId })
  const ids = twice.columns.structure.sections[0].items.map((item) => item.id)
  assert.equal(new Set(ids).size, 2)
  assert.equal(ids[0], 'x')
})

test('storage fields come from the taxonomy and the instructions are written as they are', () => {
  const swim = prepareCardioPlan({ structure: { sport: 'swim', sessionType: 'series', pool_length_m: 25, sections: [{ kind: 'main', items: [
    { type: 'repeat', times: 10, interval_s: 105, items: [{ type: 'active', duration: { type: 'distance', value: 110 } }] },
  ] }] }, description: '  Salidas cómodas  ', coachNotes: 'Lleva gorro' }, { context: null, makeId })
  assert.equal(swim.columns.activity_type, 'Natación')
  assert.equal(swim.columns.training_type, 'swim')
  assert.equal(swim.columns.description, 'Salidas cómodas')
  assert.equal(swim.columns.structure.notes, 'Lleva gorro')
  assert.equal(swim.columns.structure.pool_length_m, 25)
  assert.ok(swim.warnings.some((line) => /múltiplo del largo de la piscina/.test(line)))
  assert.equal(swim.columns.target_duration_min, 17.5)
  const other = prepareCardioPlan({ structure: { sport: 'other', sections: [{ kind: 'main', items: [{ type: 'other', duration: { type: 'time', value: 3600 } }] }] }, customName: 'Pádel' }, { context: null, makeId })
  assert.equal(other.columns.activity_type, 'Pádel')
  assert.equal(other.columns.training_type, 'other')
  assert.throws(() => prepareCardioPlan({ structure: { sport: 'bike', sessionType: 'tirada_larga', sections: [{ kind: 'main', items: [{ type: 'active', duration: { type: 'time', value: 60 } }] }] } }), /no es un tipo de sesión de bici/)
  const long = 'Calentamiento suave y luego vuelta a la calma.'
  assert.ok(prepareCardioPlan({ ...draftOf(example('rodaje-45')), description: long }, { context: null, makeId }).warnings.some((line) => /ya ve los pasos/.test(line)))
})

test('v1 blocks and free text keep going through the frozen path, with the category keys', () => {
  const row = v1Rows.find((item) => item.key === 'umbral-3x3').row
  const structure = row.structure
  const frozen = prepareCardioSessionPlan({ structure, description: 'Indicación', targetDistanceKm: 13 })
  const prepared = prepareCardioPlan({ structure, description: 'Indicación', targetDistanceKm: 13 })
  assert.equal(prepared.version, 1)
  assert.deepEqual(prepared.columns.structure.blocks, frozen.structure.blocks)
  assert.equal(prepared.columns.target_distance_km, frozen.target_distance_km)
  assert.equal(prepared.columns.activity_type, 'Running')
  const text = prepareCardioPlan({ structure: { mode: 'free_text', sport: 'bike', sessionType: 'rodaje' }, description: '2 h de fondo', targetDurationMin: 120 })
  assert.equal(text.source, 'text')
  assert.equal(text.columns.planned_structure, null)
  assert.deepEqual(text.columns.structure, { mode: 'free_text', sport: 'bike', sessionType: 'rodaje', trainingType: 'bike', description: '2 h de fondo', blocks: [] })
  assert.equal(text.columns.activity_type, 'Bicicleta')
  assert.equal(text.columns.target_duration_min, 120)
  assert.throws(() => prepareCardioPlan({ structure: { mode: 'free_text' }, description: ' ' }), /obligatorio/)
})

test('the v1 shadow passes isNativeBlock and keeps the totals when the plan fits in v1 (test 5)', () => {
  for (const { key, row } of v1Rows) {
    const input = cardioPlanInput(row)
    const read = readCardioPlan(input)
    const original = findV1Blocks(input).holders[0]
    const prepared = prepareCardioPlan({ structure: { sport: read.plan.sport, sessionType: read.plan.sessionType, sections: read.plan.sections } }, { context: null, makeId })
    assert.equal(hasRenderableCardioBlocks(prepared.columns.structure), true, key)
    assert.deepEqual(calculateCardioStructureTotals(prepared.columns.structure), calculateCardioStructureTotals(original), key)
  }
  for (const { key, row } of v2Examples.filter((item) => item.row.structure.version === 2)) {
    const prepared = prepareCardioPlan(draftOf(row), { context: null, makeId })
    assert.equal(hasRenderableCardioBlocks(prepared.columns.structure), true, key)
    assert.deepEqual(prepared.columns.structure.blocks, toLegacyBlocks(readCardioPlan(cardioPlanInput(saved(row, prepared))).plan, { context: null }), key)
  }
})

test('the shadow is readable by MCP 0.27.0 and by the frozen v1 path after a rollback (§6.4)', () => {
  // Lo que se perdería al editar con la versión antigua (se rehace desde la sombra):
  const losses = {
    'umbral-3x3': 'nada de la estructura; el total previsto pasa a ser un objetivo escrito',
    'series-2x5x400': 'la repetición dentro de otra (pasa a 2 series de 5 seguidas) y el descanso entre series queda como bloque por tiempo',
    'rodaje-45': 'nada',
    'hyrox-simulacion': 'ejercicios, cargas y alturas pasan a texto; la versión antigua no puede volver a guardarla porque las estaciones no tienen cifras',
    'emom-estaciones': 'el EMOM pasa a un solo bloque de 12 min con su texto',
  }
  for (const [key, loss] of Object.entries(losses)) {
    const row = example(key)
    const session = saved(row, prepareCardioPlan(draftOf(row), { context: null, makeId }))
    assert.ok(resolveCardioPlanForDisplay(session), `${key}: ${loss}`)
    assert.ok(summarizeCardioStructure(session.planned_structure), key)
    assert.deepEqual(analyzeCardioStructure(session.planned_structure).errors, [], key)
    const legacy = cardioPlanInputFromSession(session)
    assert.equal(legacy.planning_mode, 'structured', key)
    assert.ok(legacy.blocks.length > 0, key)
    // La versión antigua vuelve a guardar la sombra (y la degrada a v1), salvo el Hyrox.
    if (key === 'hyrox-simulacion') {
      assert.throws(() => mergeCardioPlanEdit(session, {}), /objetivo medible/)
    } else {
      const edited = mergeCardioPlanEdit(session, {})
      assert.equal(edited.structure.version, undefined, `${key}: vuelve a v1 desde la sombra`)
      assert.ok(hasRenderableCardioBlocks(edited.structure), key)
    }
    assert.doesNotThrow(() => prepareCardioSessionPlan({ structure: session.planned_structure, description: session.description || undefined }), key)
  }
})
