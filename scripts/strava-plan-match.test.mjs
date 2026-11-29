// Emparejamiento de Strava con la sesión planificada (src/lib/strava/plan-match.js).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

import { pickPlannedSessionMatch, planMatchesActivity, scorePlanMatch, stravaActivitySport } from '../src/lib/strava/plan-match.js'

const load = (name) => Object.fromEntries(JSON.parse(fs.readFileSync(new URL(`./fixtures/cardio/${name}.json`, import.meta.url), 'utf8')).map(({ key, row }) => [key, row]))
const v1 = load('v1-rows')
const v2 = load('v2-examples')
const text = load('text-rows')

const DAY = '2026-12-04'
const at = (row, overrides = {}) => ({ ...row, scheduled_date: DAY, source_provider: null, ...overrides })
const run = (km, min) => ({ sport_type: 'Run', type: 'Run', distance: km * 1000, moving_time: min * 60 })
const ride = (km, min) => ({ sport_type: 'Ride', type: 'Ride', distance: km * 1000, moving_time: min * 60 })

test('el deporte de la actividad sale del tipo de Strava', () => {
  assert.equal(stravaActivitySport({ sport_type: 'TrailRun' }), 'run')
  assert.equal(stravaActivitySport({ sport_type: 'VirtualRide' }), 'bike')
  assert.equal(stravaActivitySport({ sport_type: 'Swim' }), 'swim')
  assert.equal(stravaActivitySport({ sport_type: 'WeightTraining' }), null)
})

test('un Hyrox sin total no se empareja con una carrera', () => {
  const hyrox = at(v2['hyrox-simulacion'], { id: 'hyrox' })
  assert.equal(planMatchesActivity(hyrox, run(8, 60)), false)
  assert.equal(pickPlannedSessionMatch([hyrox], run(8, 60), DAY), null)
  // Las sesiones híbridas de texto tampoco
  assert.equal(planMatchesActivity(at(text['hibrido-texto']), run(5, 30)), false)
})

test('una sesión sin total no se descarta por distancia ni por tiempo', () => {
  const hyrox = at(v2['hyrox-simulacion'], { id: 'hyrox' })
  // Sin distancia ni tiempo totales la puntuación es solo la del día
  assert.equal(scorePlanMatch(hyrox, run(8, 90), DAY), 4)
  assert.equal(scorePlanMatch(hyrox, run(30, 200), DAY), 4)
})

test('una carrera se empareja con la sesión de carrera del día y no con la bici', () => {
  const series = at(v2['umbral-3x3'], { id: 'umbral' })
  const bike = at(v1['bici-fondo'], { id: 'bici' })
  assert.equal(pickPlannedSessionMatch([series, bike], run(13, 72), DAY), 'umbral')
  assert.equal(pickPlannedSessionMatch([series, bike], ride(25, 60), DAY), 'bici')
})

test('un total estimado o previsto cuenta para puntuar; uno a medias, no', () => {
  const series = at(v2['umbral-3x3'], { id: 'umbral' })
  // ≈ 13 km: una carrera de 13 km suma y una de 30 km resta
  assert.ok(scorePlanMatch(series, run(13, 72), DAY) > scorePlanMatch(series, run(30, 160), DAY))
})

test('dos sesiones parecidas el mismo día: no se elige ninguna', () => {
  const a = at(v2['rodaje-45'], { id: 'a' })
  const b = at(v2['rodaje-45'], { id: 'b' })
  assert.equal(pickPlannedSessionMatch([a, b], run(8, 45), DAY), null)
})

test('las sesiones importadas de Strava y los deportes «Otro» no se ofrecen', () => {
  const imported = at(v2['rodaje-45'], { id: 'x', source_provider: 'strava' })
  assert.equal(pickPlannedSessionMatch([imported], run(8, 45), DAY), null)
  assert.equal(planMatchesActivity(at(text['otro-bici']), ride(20, 60)), false)
})
