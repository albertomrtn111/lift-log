import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  CARDIO_PRESETS, HYROX_DOUBLES_NOTICE, HYROX_LOADS_NOTICE, HYROX_MIXED_NOTICE, buildCardioPreset, defaultPresetFor,
  exerciseNameKey, hasUnlinkedStations, hyroxLoads, hyroxStations, linkCatalogExercises, listCardioPresets,
} from '../src/lib/cardio/plan-presets.js'
import { prepareCardioPlan } from '../src/lib/cardio/plan-write.js'
import { expandSteps } from '../src/lib/cardio/plan-model.js'
import { buildCardioSessionView } from '../src/lib/cardio/session-view.js'
import { isCardioSessionType } from '../src/lib/cardio/taxonomy.js'

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/cardio/${name}.json`, import.meta.url), 'utf8'))
const hyroxExample = fixture('v2-examples').find((item) => item.key === 'hyrox-simulacion').row

function prepare(preset, context = null) {
  return prepareCardioPlan({
    structure: { sport: preset.sport, sessionType: preset.sessionType, ...(preset.pool_length_m ? { pool_length_m: preset.pool_length_m } : {}), sections: preset.sections },
    customName: preset.name,
  }, { context })
}

test('every skeleton belongs to a real sport and type and saves without errors', () => {
  for (const def of CARDIO_PRESETS) {
    assert.ok(isCardioSessionType(def.sport, def.sessionType), def.key)
    const preset = buildCardioPreset(def.key)
    assert.equal(preset.sport, def.sport, def.key)
    assert.equal(preset.description, '', def.key)
    const prepared = prepare(preset)
    assert.equal(prepared.version, 2, def.key)
    assert.ok(buildCardioSessionView({ ...prepared.columns, name: preset.name }).metricsText, def.key)
  }
  assert.deepEqual(listCardioPresets('swim').map((preset) => preset.key), ['swim_tecnica', 'swim_series'])
  assert.throws(() => buildCardioPreset('nada'), /No hay ningún esqueleto «nada»/)
})

test('work steps of the skeletons always carry a target, so none is left without data', () => {
  for (const def of CARDIO_PRESETS) {
    for (const { step, sectionKind } of expandSteps({ sport: def.sport, sections: buildCardioPreset(def.key).sections })) {
      if (step.type !== 'active' || sectionKind !== 'main') continue
      assert.ok(step.targets?.length, `${def.key}: ${step.id}`)
    }
  }
})

test('the skeleton totals match the design', () => {
  const metrics = (key, options) => {
    const preset = buildCardioPreset(key, options)
    return buildCardioSessionView({ ...prepare(preset).columns, name: preset.name }).metricsText
  }
  assert.equal(metrics('run_rodaje'), '45 min')
  assert.equal(metrics('run_tirada_larga'), '1 h 30 min')
  assert.equal(metrics('run_fartlek'), '36 min')
  assert.equal(metrics('run_progressive'), '40 min')
  assert.equal(metrics('run_run_walk'), '24 min')
  assert.equal(metrics('swim_series'), '1500 m')
  assert.equal(metrics('hyrox_simulation'), '8 km de carrera + 8 estaciones')
  assert.equal(metrics('hyrox_half'), '4 km de carrera + 4 estaciones')
  assert.equal(metrics('hyrox_run_stations'), '4 km de carrera + 4 estaciones')
  // EMOM: 8 min de remo + 6 rondas × 2 pasos × 60 s + 5 min = 25 min exactos (ejemplo 5).
  assert.equal(metrics('hybrid_emom'), '3 estaciones · 25 min')
  assert.equal(metrics('hybrid_amrap'), '2 estaciones · 35 min')
  // Las series de 6 × 1 km no se estiman con ritmo de rodaje: el trabajo sin ritmo queda sin distancia.
  assert.equal(prepare(buildCardioPreset('run_series')).columns.target_distance_km, null)
})

test('Hyrox loads by division and category, with Open for doubles and Open men for mixed', () => {
  assert.deepEqual(hyroxLoads('open', 'women'), { sledPush: 102, sledPull: 78, farmers: 16, sandbag: 10, wallBall: 4, wallBallHeight: 2.7 })
  assert.deepEqual(hyroxLoads('open', 'men'), { sledPush: 152, sledPull: 103, farmers: 24, sandbag: 20, wallBall: 6, wallBallHeight: 3 })
  assert.deepEqual(hyroxLoads('pro', 'women'), { sledPush: 152, sledPull: 103, farmers: 24, sandbag: 20, wallBall: 6, wallBallHeight: 2.7 })
  assert.deepEqual(hyroxLoads('pro', 'men'), { sledPush: 202, sledPull: 153, farmers: 32, sandbag: 30, wallBall: 9, wallBallHeight: 3 })
  assert.deepEqual(hyroxLoads('doubles', 'women'), hyroxLoads('open', 'women'))
  assert.deepEqual(hyroxLoads('doubles', 'men'), hyroxLoads('open', 'men'))
  assert.deepEqual(hyroxLoads('doubles', 'mixed'), hyroxLoads('open', 'men'))
  assert.throws(() => hyroxLoads('open', 'mixed'), /solo existe en Dobles/)
  assert.throws(() => hyroxLoads('elite', 'women'), /división/)
  assert.deepEqual(hyroxStations('open', 'women').map((station) => station.name), [
    'SkiErg', 'Empuje de trineo', 'Arrastre de trineo', 'Burpees con salto largo', 'Remoergómetro', 'Paseo del granjero', 'Zancadas con saco', 'Wall balls',
  ])
})

test('the Hyrox simulation (Open women) has the stations, quantities and loads of example 4', () => {
  const preset = buildCardioPreset('hyrox_simulation', { division: 'open', category: 'women' })
  const stations = (sections) => sections[1].items.filter((item) => item.type === 'station')
    .map(({ exercise, duration, load, height_m }) => ({ name: exercise.name, duration, load: load ?? null, height_m: height_m ?? null }))
  assert.deepEqual(stations(preset.sections), stations(hyroxExample.structure.sections))
  assert.equal(preset.sections[1].items.filter((item) => item.type === 'active').length, 8)
  assert.equal(preset.sections[0].kind, 'warmup')
  assert.equal(preset.sections[2].kind, 'cooldown')
  assert.deepEqual(preset.hyrox, { division: 'open', category: 'women' })
  assert.deepEqual(preset.notices, [HYROX_LOADS_NOTICE])
  const prepared = prepare(preset)
  assert.equal(prepared.columns.target_distance_km, null)
  assert.equal(prepared.columns.target_duration_min, null)
  assert.equal(prepared.estimate.run_distance_m, 8000)
  assert.equal(prepared.estimate.station_distance_m, 2480)
})

test('doubles add the shared-work line and mixed asks to check the wall ball', () => {
  const doubles = buildCardioPreset('hyrox_simulation', { division: 'doubles', category: 'mixed' })
  assert.equal(doubles.sections[1].notes, HYROX_DOUBLES_NOTICE)
  assert.deepEqual(doubles.notices, [HYROX_LOADS_NOTICE, HYROX_DOUBLES_NOTICE, HYROX_MIXED_NOTICE])
  assert.equal(doubles.sections[1].items[3].load.kg, 152)
  assert.equal(doubles.name, 'Simulación Hyrox (Dobles)')
  assert.throws(() => buildCardioPreset('hyrox_simulation', { division: 'pro', category: 'mixed' }), /Dobles/)
  // La media simulación da las 4 primeras estaciones o las 4 últimas.
  const names = (half) => buildCardioPreset('hyrox_half', { half }).sections[1].items.filter((item) => item.type === 'station').map((item) => item.exercise.name)
  assert.deepEqual(names('first'), ['SkiErg', 'Empuje de trineo', 'Arrastre de trineo', 'Burpees con salto largo'])
  assert.deepEqual(names('second'), ['Remoergómetro', 'Paseo del granjero', 'Zancadas con saco', 'Wall balls'])
  // Los esqueletos que no son Hyrox no traen avisos de cargas.
  assert.deepEqual(buildCardioPreset('run_rodaje').notices, [])
})

test('the bike series target depends on what is known of the athlete', () => {
  const target = (context) => buildCardioPreset('bike_series', { context }).sections[1].items[0].items[0].targets[0]
  assert.deepEqual(target(null), { type: 'rpe', min: 7, max: 8 })
  assert.deepEqual(target({ zones: { hr: [130, 140, 150, 160] }, captured_at: '2026-11-28' }), { type: 'zone', metric: 'hr', min: 4, max: 4 })
  assert.deepEqual(target({ zones: { hr: [130, 140, 150, 160], power: [140, 190, 225, 265, 300] }, ftp_w: 250, captured_at: '2026-11-28' }), { type: 'zone', metric: 'power', min: 4, max: 4 })
})

test('each type loads its skeleton when the plan is empty', () => {
  assert.equal(defaultPresetFor('run', 'series'), 'run_series')
  assert.equal(defaultPresetFor('hybrid', 'simulacion'), 'hyrox_simulation')
  assert.equal(defaultPresetFor('hybrid', 'circuito'), 'hybrid_emom')
  assert.equal(defaultPresetFor('other', null), null)
  assert.equal(defaultPresetFor('swim', 'continuo'), null)
})

test('stations are linked to the catalogue by name or alias, without accents, and stay by name otherwise', () => {
  const sections = buildCardioPreset('hyrox_simulation').sections
  assert.equal(hasUnlinkedStations(sections), true)
  const before = JSON.stringify(sections)
  const linked = linkCatalogExercises(sections, {
    exercises: [{ id: 'ex-ski', name: 'SkiErg' }, { id: 'ex-row', name: 'Remoergometro' }, { id: 'ex-push', name: 'Sled push' }],
    aliases: [{ alias_key: 'empuje de trineo', catalog_exercise_id: 'ex-push' }],
  })
  assert.equal(JSON.stringify(sections), before, 'no cambia la entrada')
  const ids = Object.fromEntries(linked[1].items.filter((item) => item.type === 'station').map((item) => [item.exercise.name, item.exercise.catalog_id]))
  assert.equal(ids.SkiErg, 'ex-ski')
  assert.equal(ids['Remoergómetro'], 'ex-row')
  assert.equal(ids['Empuje de trineo'], 'ex-push')
  assert.equal(ids['Wall balls'], null)
  assert.equal(exerciseNameKey('  Remoergómetro   Concept2 '), 'remoergometro concept2')
  // Un enlace que ya está no se toca.
  const kept = linkCatalogExercises([{ kind: 'main', items: [{ type: 'station', exercise: { name: 'SkiErg', catalog_id: 'propio' }, duration: { type: 'time', value: 60 } }] }], { exercises: [{ id: 'ex-ski', name: 'SkiErg' }] })
  assert.equal(kept[0].items[0].exercise.catalog_id, 'propio')
  assert.equal(hasUnlinkedStations(kept), false)
})
