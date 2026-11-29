import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  cardioDraftFromInput, cardioListItem, cardioPlanOutput, editableCardioPlan, prepareMcpCardioPlan, requestedSport, storedCardioVersion,
} from '../supabase/functions/nexttrain-mcp/cardio-plan.js'
import { cardioPlanInput } from '../src/lib/cardio/plan-model.js'
import { buildCardioSessionView, cardioViewToLines } from '../src/lib/cardio/session-view.js'
import { calculateCardioStructureTotals, hasRenderableCardioBlocks } from '../src/lib/cardio/structure.js'

// Entrada y salida del plan de cardio del MCP 0.28.0 (diseño §8): el MCP
// prepara con plan-write.js y enseña con session-view.js, como la web.

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/cardio/${name}.json`, import.meta.url), 'utf8'))
const v2Examples = fixture('v2-examples')
const v1Rows = fixture('v1-rows')

/** Lo que haría la herramienta: entrada → borrador → columnas (sin contexto de umbrales). */
function save(input, { current = null, name = 'Sesión' } = {}) {
  const existing = current ? editableCardioPlan(current) : null
  const { draft, notices } = cardioDraftFromInput(input, { existing, name: input.name ?? current?.name ?? name })
  const prepared = prepareMcpCardioPlan(draft, { previous: current, context: current ? undefined : null })
  return { row: { id: current?.id ?? 'nueva', name: input.name ?? current?.name ?? name, ...(current ?? {}), ...prepared.columns }, prepared, notices }
}

const webLines = (row) => cardioViewToLines(buildCardioSessionView(cardioPlanInput(row, { audience: 'athlete' })))

const swimBlocks = [
  { type: 'warmup', description: '300 m suaves', distance_m: 300 },
  { type: 'intervals', description: '4×50 m técnica', repetitions: 4, distance_per_rep_m: 50, recovery_seconds: 25 },
  { type: 'intervals', description: '4×200 m aeróbico', repetitions: 4, distance_per_rep_m: 200, recovery_seconds: 40, target_rpe: '4-5' },
  { type: 'intervals', description: '2×50 m pull buoy', repetitions: 2, distance_per_rep_m: 50 },
  { type: 'cooldown', description: '100 m suaves', distance_m: 100 },
]

const running = { planning_mode: 'structured', activity_type: 'Running', blocks: [
  { type: 'warmup', description: '2 km suaves', distance_m: 2000, duration_min: 12 },
  { type: 'intervals', description: '4×1000 m', repetitions: 4, distance_per_rep_m: 1000, duration_per_rep_seconds: 240,
    recovery_distance_m: 250, recovery_seconds: 90, recovery_type: 'active' },
  { type: 'cooldown', description: '1 km suave', distance_m: 1000, duration_min: 6 },
] }

test('quick swimming keeps the description and never creates a planned structure', () => {
  const { row } = save({ planning_mode: 'quick', activity_type: 'Natación', training_type: 'Swim',
    description: '300 m + 4×50 m + 4×200 m + 2×50 m + 100 m', target_distance_km: 1.5, target_duration_min: 35 })
  assert.equal(row.structure.mode, 'free_text')
  assert.equal(row.structure.sport, 'swim')
  assert.equal(row.planned_structure, null)
  assert.equal(row.target_distance_km, 1.5)
  assert.equal(row.activity_type, 'Natación')
  assert.equal(storedCardioVersion(row), 1)
  assert.throws(() => save({ planning_mode: 'quick', description: 'Suave', blocks: swimBlocks }), /no admite pasos ni bloques/)
  assert.throws(() => save({ planning_mode: 'quick', description: 'Suave', target_pace: '5:00' }), /ritmo en description/)
  assert.throws(() => save({ description: 'Suave' }), /planning_mode/)
})

test('old swimming blocks become steps in v2 with the same metres and without copying labels', () => {
  const { row, prepared } = save({ planning_mode: 'structured', activity_type: 'Natación', target_distance_km: 1.5, blocks: swimBlocks })
  assert.equal(row.structure.version, 2)
  assert.equal(row.structure.sport, 'swim')
  assert.equal(prepared.estimate.distance_m, 1500)
  assert.equal(prepared.estimate.distance_status, 'exact')
  // 1,5 km coincide con lo exacto: no queda como previsto.
  assert.equal(row.target_distance_km, 1.5)
  assert.ok(!('declared' in row.structure))
  assert.equal(calculateCardioStructureTotals(row.structure).distanceKm, 1.5)
  assert.equal(hasRenderableCardioBlocks(row.planned_structure), true)
  // La descripción de la sesión ya no es la de los bloques unidas, ni la etiqueta se copia en la nota.
  assert.equal(row.description, '')
  assert.ok(!JSON.stringify(row.structure.sections).includes('Calentamiento: '))
  assert.ok(webLines(row).some((line) => line.includes('4×200 m aeróbico')))
})

test('a planned distance that contradicts the exact sum is refused before saving', () => {
  assert.throws(() => save({ planning_mode: 'structured', activity_type: 'Natación', target_distance_km: 1.5,
    blocks: [{ type: 'intervals', description: '4×200 m', repetitions: 4, distance_per_rep_m: 200 }] }), /suman 800 m y la distancia prevista dice 1500 m/)
  assert.throws(() => save({ planning_mode: 'quick', description: 'Nadar', target_distance_m: 1500, target_distance_km: 15 }), /no coinciden/)
  const metres = save({ planning_mode: 'quick', activity_type: 'Natación', description: 'Nadar', target_distance_m: 1500 })
  assert.equal(metres.row.target_distance_km, 1.5)
})

test('ambiguous old intervals are still refused', () => {
  assert.throws(() => save({ planning_mode: 'structured', activity_type: 'Natación', blocks: [{ type: 'intervals', description: '4×200 m', repetitions: 4 }] }), /distance_per_rep_m/)
  assert.throws(() => save({ planning_mode: 'structured', blocks: [{ type: 'intervals', repetitions: 4, distance_per_rep_m: 200, recovery_type: 'passive', recovery_distance_m: 50 }] }), /pausa parada/)
})

test('MCP and web count the same active recovery metres and minutes', () => {
  const { row, prepared } = save(running)
  assert.equal(row.target_distance_km, 7.75)
  assert.equal(row.target_duration_min, 38.5)
  assert.equal(prepared.totals.distance.status, 'exact')
  assert.equal(buildCardioSessionView(row).metricsText, '7,8 km · 39 min')
  const finalRest = save({ ...running, blocks: running.blocks.map((block) => (block.type === 'intervals' ? { ...block, recovery_after_last_rep: true } : block)) })
  assert.equal(finalRest.row.target_distance_km, 8)
  assert.equal(finalRest.row.target_duration_min, 40)
  assert.throws(() => save({ ...running, target_distance_km: 7 }), /suman 7,8 km/)
})

test('passive pauses, timed active recovery without pace and with pace', () => {
  const blocks = [{ type: 'intervals', description: 'Series', repetitions: 4, distance_per_rep_m: 1000, duration_per_rep_seconds: 240, recovery_seconds: 90 }]
  const passive = save({ planning_mode: 'structured', blocks: [{ ...blocks[0], recovery_type: 'passive' }] })
  assert.equal(passive.row.target_distance_km, 4)
  assert.equal(passive.row.target_duration_min, 20.5)
  // Sin tipo, una recuperación por tiempo no se da por parada (como en la lectura de v1).
  const active = save({ planning_mode: 'structured', blocks: [{ ...blocks[0], recovery_type: 'active' }] })
  assert.equal(active.row.target_distance_km, null)
  assert.equal(active.prepared.estimate.distance_status, 'partial')
  assert.equal(active.prepared.estimate.distance_m, 4000)
  const paced = save({ planning_mode: 'structured', blocks: [{ ...blocks[0], recovery_type: 'active', recovery_target_pace: '6:00/km' }] })
  assert.equal(paced.row.target_distance_km, 4.75)
  assert.equal(paced.prepared.totals.distance.status, 'estimated')
})

test('sport and type are read with the taxonomy: hyrox, umbral and tirada larga no longer end in other', () => {
  assert.deepEqual(requestedSport({ activity_type: 'Hyrox' }).sport, 'hybrid')
  assert.deepEqual(requestedSport({ activity_type: 'Running', training_type: 'umbral' }), { sport: 'run', sessionType: 'tempo' })
  assert.deepEqual(requestedSport({ activity_type: 'Running', training_type: 'tirada larga' }), { sport: 'run', sessionType: 'tirada_larga' })
  assert.deepEqual(requestedSport({ sport: 'bike', session_type: 'series' }), { sport: 'bike', sessionType: 'series' })
  assert.throws(() => requestedSport({ sport: 'golf' }), /run, bike, swim, hybrid u other/)
  assert.equal(requestedSport({}), null)
})

test('editable_plan has only schema keys, with ids, and the instructions already filtered', () => {
  for (const { key, row } of v1Rows) {
    const plan = editableCardioPlan(row)
    const keys = Object.keys(plan)
    for (const forbidden of ['version', 'trainingType', 'estimate', 'context', 'blocks', 'aiPlan', 'mode']) assert.ok(!keys.includes(forbidden), `${key}: ${forbidden}`)
    if (plan.planning_mode === 'structured') {
      assert.ok(plan.sections.every((section) => section.id && section.items.every((item) => item.id)), key)
      assert.ok(!JSON.stringify(plan.sections).includes('"hint"'), key)
    }
  }
})

test('get then update with the unchanged editable plan keeps the stored v2 JSON and the athlete view', () => {
  for (const { key, row } of v2Examples.filter((item) => item.row.structure.version === 2)) {
    const { sport, sessionType, description, declared, pool_length_m, sections } = row.structure
    const first = save({ name: row.name, planning_mode: 'structured', sport, ...(sessionType ? { session_type: sessionType } : {}), description,
      ...(declared ? { declared } : {}), ...(pool_length_m ? { pool_length_m } : {}), sections })
    const stored = { ...first.row, id: key }
    const again = save(editableCardioPlan(stored), { current: stored })
    assert.deepEqual(again.row.structure, stored.structure, key)
    assert.equal(again.row.target_distance_km, stored.target_distance_km, key)
    assert.equal(again.row.target_duration_min, stored.target_duration_min, key)
    // Lo que devuelve el MCP es exactamente la vista de la web para esa fila.
    assert.deepEqual(cardioPlanOutput(stored).athlete_view, webLines(stored), key)
    assert.deepEqual(webLines(row), webLines(stored), key)
  }
})

test('an old v1 session moves to v2 with the same athlete view', () => {
  for (const { key, row } of v1Rows) {
    const plan = editableCardioPlan(row)
    if (plan.planning_mode !== 'structured') continue
    const { row: saved } = save(plan, { current: row })
    assert.equal(saved.structure.version, 2, key)
    assert.deepEqual(webLines(saved), webLines(row), key)
  }
})

test('list items never carry the raw plan nor a partial total', () => {
  const hyrox = v2Examples.find((item) => item.key === 'hyrox-simulacion').row
  const item = cardioListItem({ ...hyrox, target_distance_km: 8, target_duration_min: 15 })
  assert.ok(!('structure' in item) && !('planned_structure' in item))
  assert.equal(item.category, 'Hyrox · Simulación')
  assert.equal(item.target_distance_km, null)
  assert.equal(item.target_duration_min, null)
  assert.equal(item.plan_summary, '8 km de carrera + 8 estaciones')
  assert.equal(item.plan.planning_mode, 'structured')
  assert.ok(!('plan' in cardioListItem(hyrox, { plan: false })))
})
