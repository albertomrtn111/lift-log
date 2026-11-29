import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { cardioPlanInput, normalizeCardioPlanV2, readCardioPlan } from '../src/lib/cardio/plan-model.js'
import {
  cardioPlanMetrics, chooseTotal, computePlanEstimate, isEasyStep, legacyTotalsLookAutomatic, resolveCardioTotals,
} from '../src/lib/cardio/plan-totals.js'
import { analyzeCardioStructure, cardioSessionMetrics } from '../src/lib/cardio/structure.js'

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/cardio/${name}.json`, import.meta.url), 'utf8'))
const v1Rows = Object.fromEntries(fixture('v1-rows').map(({ key, row }) => [key, row]))
const v2Rows = Object.fromEntries(fixture('v2-examples').map(({ key, row }) => [key, row]))
const textRows = Object.fromEntries(fixture('text-rows').map(({ key, row }) => [key, row]))
const planOf = (row) => readCardioPlan(cardioPlanInput(row)).plan
const estimateOf = (row, context) => computePlanEstimate(planOf(row), context)
// Contexto de un atleta con umbrales (anonimizado): zonas de pulso y de ritmo y su ritmo suave.
const CONTEXT = { zones: { hr: [135, 149, 158, 166], pace: [345, 310, 288, 269] }, easy_pace_s_per_km: 330, captured_at: '2026-11-28' }
const plan = (sport, items, extra = {}) => normalizeCardioPlanV2({ mode: 'structured', version: 2, sport, sections: [{ kind: 'main', items }], ...extra })

test('ejemplo 1, Umbral 3 × 3 km: los totales del diseño', () => {
  const estimate = estimateOf(v2Rows['umbral-3x3'])
  const { estimate: stored } = v2Rows['umbral-3x3'].structure
  for (const key of Object.keys(stored)) assert.deepEqual(estimate[key], stored[key], key)
  assert.deepEqual(cardioSessionMetrics(v2Rows['umbral-3x3']), { distanceKm: 13, durationMin: 71.9, distanceStatus: 'declared', durationStatus: 'estimated' })
  // Sin el previsto, la distancia es parcial y no cuenta como total.
  const row = structuredClone(v2Rows['umbral-3x3'])
  delete row.structure.declared
  assert.deepEqual(cardioSessionMetrics(row), { distanceKm: null, durationMin: 71.9, distanceStatus: 'partial', durationStatus: 'estimated' })
  // Con los umbrales del atleta, el calentamiento y la vuelta a la calma se estiman con su ritmo suave.
  const withContext = estimateOf(v2Rows['umbral-3x3'], CONTEXT)
  assert.equal(withContext.distance_status, 'estimated')
  assert.equal(Math.round(withContext.distance_m / 100) / 10, 14.7)
  assert.deepEqual(withContext.basis, ['step_pace', 'athlete_easy_pace', 'declared'])
  row.structure.context = CONTEXT
  row.structure.declared = { distance_m: 13000 }
  assert.equal(cardioSessionMetrics(row).distanceKm, 13, 'sigue mandando el previsto')
})

test('ejemplo 2, Series 2 × (5 × 400 m)', () => {
  const estimate = estimateOf(v2Rows['series-2x5x400'])
  // 15 min + 2 × (5 × 85 s + 4 × 60 s) + 180 s + 10 min
  assert.equal(estimate.duration_s, 900 + 2 * (5 * 85 + 4 * 60) + 180 + 600)
  assert.equal(estimate.duration_status, 'estimated')
  assert.equal(estimate.distance_m, 4000)
  assert.equal(estimate.distance_status, 'partial')
  assert.equal(estimate.distance_missing_s, 1500)
  const withContext = estimateOf(v2Rows['series-2x5x400'], CONTEXT)
  assert.equal(withContext.distance_status, 'estimated')
  assert.equal(withContext.distance_m, 4000 + Math.round(1500 / 330 * 1000))
})

test('ejemplo 3, Rodaje 45 min: tiempo exacto y distancia solo con contexto', () => {
  const estimate = estimateOf(v2Rows['rodaje-45'])
  assert.equal(estimate.duration_s, 2700)
  assert.equal(estimate.duration_status, 'exact')
  assert.equal(estimate.distance_m, null)
  assert.equal(estimate.distance_status, 'none')
  const withContext = estimateOf(v2Rows['rodaje-45'], CONTEXT)
  assert.equal(withContext.distance_m, 8182)
  assert.equal(withContext.distance_status, 'estimated')
})

test('ejemplo 4, simulación Hyrox: las estaciones no suman km y nada parcial pasa por total', () => {
  const estimate = estimateOf(v2Rows['hyrox-simulacion'])
  assert.equal(estimate.run_distance_m, 8000)
  assert.equal(estimate.station_count, 8)
  assert.equal(estimate.station_distance_m, 2480)
  assert.equal(estimate.distance_m, 8000)
  assert.equal(estimate.distance_status, 'partial')
  assert.equal(estimate.distance_missing_s, 900)
  assert.equal(estimate.duration_status, 'partial')
  assert.deepEqual(estimate.duration_missing, { steps: 8, stations: 8, open: 0 })
  assert.deepEqual(cardioSessionMetrics(v2Rows['hyrox-simulacion']), { distanceKm: null, durationMin: null, distanceStatus: 'partial', durationStatus: 'partial' })
  // «1 km · ritmo de competición» es un trabajo sin dato: no se estima con el ritmo suave.
  const withContext = estimateOf(v2Rows['hyrox-simulacion'], CONTEXT)
  assert.equal(withContext.duration_status, 'partial')
  assert.equal(withContext.distance_status, 'estimated')
  assert.equal(withContext.distance_m, 8000 + Math.round(900 / 330 * 1000))
  // Con un total previsto, ese manda.
  const declared = structuredClone(v2Rows['hyrox-simulacion'])
  declared.structure.declared = { duration_s: 5400 }
  assert.deepEqual(cardioSessionMetrics(declared), { distanceKm: null, durationMin: 90, distanceStatus: 'partial', durationStatus: 'declared' })
})

test('ejemplo 5, EMOM alternando: 8 + 12 + 5 = 25 min exactos', () => {
  const estimate = estimateOf(v2Rows['emom-estaciones'])
  assert.equal(estimate.duration_s, 1500)
  assert.equal(estimate.duration_status, 'exact')
  assert.equal(estimate.station_count, 3, 'en un EMOM cada estación cuenta una vez')
  assert.equal(estimate.distance_status, 'none')
  const round = structuredClone(v2Rows['emom-estaciones'])
  round.structure.sections[1].items[0].interval_scope = 'round'
  assert.equal(estimateOf(round).duration_s, 480 + 360 + 300, 'todo en el mismo minuto: 6 × 60 s')
})

test('salida cada, AMRAP, por tiempo, descansos y estaciones', () => {
  const swim = plan('swim', [{ type: 'repeat', times: 10, interval_s: 105, items: [{ type: 'active', duration: { type: 'distance', value: 100 } }] }])
  assert.deepEqual([computePlanEstimate(swim).duration_s, computePlanEstimate(swim).duration_status], [1050, 'exact'])
  assert.deepEqual([computePlanEstimate(swim).distance_m, computePlanEstimate(swim).distance_status], [1000, 'exact'])

  const amrap = plan('hybrid', [{ type: 'repeat', format: 'amrap', time_cap_s: 1200, items: [
    { type: 'station', exercise: { name: 'Empuje de trineo' }, duration: { type: 'distance', value: 25 } },
    { type: 'active', duration: { type: 'distance', value: 400 } },
  ] }])
  const amrapEstimate = computePlanEstimate(amrap)
  assert.deepEqual([amrapEstimate.duration_s, amrapEstimate.duration_status], [1200, 'exact'])
  assert.equal(amrapEstimate.distance_status, 'none', 'no se sabe cuántas rondas salen')
  assert.equal(amrapEstimate.station_count, 1)
  assert.equal(amrapEstimate.station_distance_m, 0)

  const forTime = plan('hybrid', [{ type: 'repeat', format: 'for_time', times: 3, time_cap_s: 1500, items: [
    { type: 'station', exercise: { name: 'Burpees' }, duration: { type: 'reps', value: 10 } },
  ] }])
  assert.equal(computePlanEstimate(forTime).station_count, 3)
  assert.equal(computePlanEstimate(forTime).duration_status, 'none')

  const rest = plan('run', [{ type: 'repeat', times: 4, skip_last_recovery: true, items: [
    { type: 'active', duration: { type: 'distance', value: 1000 }, targets: [{ type: 'time', min: 240, max: 240 }] },
    { type: 'rest', duration: { type: 'time', value: 90 } },
  ] }])
  assert.deepEqual(computePlanEstimate(rest), {
    distance_m: 4000, distance_status: 'exact', distance_missing_s: 0, distance_missing_open: 0,
    duration_s: 4 * 240 + 3 * 90, duration_status: 'exact', duration_missing: { steps: 0, stations: 0, open: 0 },
    station_count: 0, station_distance_m: 0, basis: [],
  })

  const open = plan('run', [{ type: 'active', duration: { type: 'distance', value: 5000 } }, { type: 'active', duration: { type: 'open' } }])
  const openEstimate = computePlanEstimate(open)
  assert.equal(openEstimate.distance_status, 'partial')
  assert.equal(openEstimate.distance_missing_open, 1)
  assert.deepEqual(openEstimate.duration_missing, { steps: 1, stations: 0, open: 1 })
})

test('en bici no se usa el ritmo suave: solo la velocidad', () => {
  const bike = plan('bike', [{ type: 'active', duration: { type: 'time', value: 3600 }, targets: [{ type: 'zone', metric: 'hr', min: 2, max: 2 }] }])
  assert.equal(computePlanEstimate(bike, CONTEXT).distance_status, 'none')
  const fast = plan('bike', [{ type: 'active', duration: { type: 'time', value: 3600 }, targets: [{ type: 'speed', min: 28, max: 32 }] }])
  assert.deepEqual([computePlanEstimate(fast).distance_m, computePlanEstimate(fast).distance_status], [30000, 'estimated'])
})

test('qué es un paso suave (diseño §4.1)', () => {
  const step = (type, targets = [], label) => ({ id: 's', type, duration: { type: 'time', value: 600 }, targets, ...(label ? { label } : {}) })
  assert.ok(isEasyStep(step('active'), { sectionKind: 'warmup' }))
  assert.ok(isEasyStep(step('active'), { sectionKind: 'cooldown' }))
  assert.ok(isEasyStep(step('recovery'), { sectionKind: 'main' }))
  assert.ok(isEasyStep(step('active', [{ type: 'zone', metric: 'hr', min: 1, max: 2 }])))
  assert.ok(isEasyStep(step('active', [{ type: 'zone', metric: 'pace', min: 2, max: 2 }])))
  assert.ok(!isEasyStep(step('active', [{ type: 'zone', metric: 'hr', min: 3, max: 3 }])))
  assert.ok(isEasyStep(step('active', [{ type: 'hr', max: 145 }]), { context: CONTEXT }), 'techo por debajo del final de su zona 2')
  assert.ok(isEasyStep(step('active', [{ type: 'hr', max: 149 }]), { context: CONTEXT }))
  assert.ok(!isEasyStep(step('active', [{ type: 'hr', max: 150 }]), { context: CONTEXT }))
  assert.ok(!isEasyStep(step('active', [{ type: 'hr', max: 145 }])), 'sin contexto no se puede situar')
  assert.ok(isEasyStep(step('active', [{ type: 'text', text: 'trote suave' }])))
  assert.ok(isEasyStep(step('active', [], 'Regenerativo')))
  assert.ok(!isEasyStep(step('active', [{ type: 'text', text: 'ritmo de competición' }])))
  assert.ok(!isEasyStep(step('active')), 'un trabajo sin dato no es suave')
  assert.ok(!isEasyStep(step('station'), { sectionKind: 'warmup' }))
  assert.ok(!isEasyStep(step('rest'), { sectionKind: 'warmup' }))
})

test('qué cifra cuenta como total (diseño §4.3)', () => {
  assert.deepEqual(chooseTotal(10000, 'exact', 13000), { value: 10000, status: 'exact', computed: 'exact' })
  assert.deepEqual(chooseTotal(9600, 'partial', 13000), { value: 13000, status: 'declared', computed: 'partial' })
  assert.deepEqual(chooseTotal(13100, 'estimated', 13000), { value: 13000, status: 'declared', computed: 'estimated' })
  assert.deepEqual(chooseTotal(13100, 'estimated', null), { value: 13100, status: 'estimated', computed: 'estimated' })
  assert.deepEqual(chooseTotal(9600, 'partial', null), { value: null, status: 'partial', computed: 'partial' })
  assert.deepEqual(chooseTotal(null, 'none', 0), { value: null, status: 'none', computed: 'none' })
})

test('filas v1: target_* cuentan como previsto si el cálculo no es exacto', () => {
  assert.deepEqual(cardioSessionMetrics(v1Rows['umbral-3x3']), { distanceKm: 13, durationMin: 71.9, distanceStatus: 'declared', durationStatus: 'estimated' })
  assert.deepEqual(cardioSessionMetrics(v1Rows['series-mcp-joined']), { distanceKm: 7.75, durationMin: 38.5, distanceStatus: 'exact', durationStatus: 'exact' })
  assert.deepEqual(cardioSessionMetrics(v1Rows['hibrido-estaciones']), { distanceKm: null, durationMin: 46, distanceStatus: 'none', durationStatus: 'exact' })
  assert.deepEqual(cardioSessionMetrics(v1Rows['natacion-6x100']), { distanceKm: 1.1, durationMin: null, distanceStatus: 'exact', durationStatus: 'partial' })
})

test('filas v1: una suma parcial guardada por el editor antiguo no pasa por total', () => {
  // Fartlek: 10,6 km es la parte conocida de los bloques (faltan las recuperaciones por tiempo).
  assert.ok(legacyTotalsLookAutomatic(cardioPlanInput(v1Rows['fartlek-calentamiento'])))
  assert.deepEqual(cardioSessionMetrics(v1Rows['fartlek-calentamiento']), { distanceKm: null, durationMin: null, distanceStatus: 'partial', durationStatus: 'partial' })
  assert.ok(legacyTotalsLookAutomatic(cardioPlanInput(v1Rows['rodaje-rectas'])))
  assert.equal(cardioSessionMetrics(v1Rows['rodaje-rectas']).distanceKm, null)
  // Un total escrito por el entrenador (13 km frente a 9,6 conocidos) sí cuenta.
  assert.ok(!legacyTotalsLookAutomatic(cardioPlanInput(v1Rows['umbral-3x3'])))
  assert.ok(!legacyTotalsLookAutomatic(cardioPlanInput(v1Rows['series-indicacion-larga'])))
})

test('texto libre y filas vacías: las cifras escritas a mano, tal cual', () => {
  assert.deepEqual(cardioSessionMetrics(textRows['texto-libre']), { distanceKm: 9, durationMin: 50, distanceStatus: 'exact', durationStatus: 'exact' })
  assert.deepEqual(cardioSessionMetrics(textRows['strava-bici-vacia']), { distanceKm: null, durationMin: null, distanceStatus: 'none', durationStatus: 'none' })
  const input = cardioPlanInput(textRows['texto-libre-bloques-antiguos'])
  const totals = resolveCardioTotals(readCardioPlan(input), input)
  assert.equal(totals.estimate, null)
  assert.equal(totals.distance.value, 1400)
})

test('prueba 5 (lectura): al pasar de v1 a pasos se mantienen los totales completos de siempre', () => {
  for (const [key, row] of Object.entries(v1Rows)) {
    const input = cardioPlanInput(row)
    const holder = Array.isArray(input.planned_structure?.blocks) && input.planned_structure.blocks.length ? input.planned_structure : input.structure
    const old = analyzeCardioStructure(holder)
    const estimate = computePlanEstimate(readCardioPlan(input).plan, null)
    if (old.distanceComplete) {
      assert.ok(['exact', 'estimated'].includes(estimate.distance_status), `${key}: distancia`)
      assert.equal(estimate.distance_m, Math.round(old.distanceKm * 1000), `${key}: distancia`)
    }
    if (old.durationComplete) {
      assert.ok(['exact', 'estimated'].includes(estimate.duration_status), `${key}: tiempo`)
      assert.ok(Math.abs(estimate.duration_s / 60 - old.durationMin) < 0.1, `${key}: tiempo`)
    }
  }
})

test('cardioPlanMetrics redondea como antes: km a metros y min a una décima', () => {
  const row = { structure: { mode: 'structured', blocks: [{ type: 'continuous', distance: 7.05, duration: 41.3333 }] } }
  assert.deepEqual(cardioPlanMetrics(cardioPlanInput(row)), { distanceKm: 7.05, durationMin: 41.3, distanceStatus: 'exact', durationStatus: 'exact' })
  // El elemento del calendario (con distance_km) sigue funcionando.
  assert.deepEqual(cardioSessionMetrics({ structure: { mode: 'free_text' }, distance_km: 5, duration_minutes: 30 }), { distanceKm: 5, durationMin: 30, distanceStatus: 'exact', durationStatus: 'exact' })
})
