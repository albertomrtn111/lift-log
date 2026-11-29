import assert from 'node:assert/strict'
import test from 'node:test'

import { buildPlanningCardioSummary } from '../src/lib/cardio/planning-card-summary.js'

test('la tarjeta del calendario usa la misma línea de totales que ve el atleta', () => {
  // 11 km es la suma de los bloques conocidos (faltan 2 min de recuperación por
  // tiempo): era una suma parcial del editor antiguo y no se enseña como total.
  assert.equal(
    buildPlanningCardioSummary({
      target_distance_km: 11,
      target_pace: '5:40-5:50',
      summary_line:
        '11 km · 5:40-5:50 · Calentamiento 2km suaves - 145-155ppm Bloque principal 2x2000',
      structure: {
        mode: 'structured',
        trainingType: 'fartlek',
        description:
          'Calentamiento 2km suaves - 145-155ppm Bloque principal 2x2000 - 5:00/km Rec 2 min',
        blocks: [
          { id: 'warmup', type: 'warmup', distance: 2, targetHR: '145-155ppm' },
          { id: 'main', type: 'intervals', sets: 2, workDistance: 2, workTargetPace: '5:00/km', restDuration: 2 },
          { id: 'cooldown', type: 'cooldown', distance: 5 },
        ],
      },
    }),
    '11 km + 2 min por tiempo'
  )
})

test('sin totales escritos, la tarjeta suma los bloques', () => {
  assert.equal(
    buildPlanningCardioSummary({
      structure: {
        mode: 'structured',
        trainingType: 'rodaje',
        blocks: [
          { id: 'easy-1', type: 'continuous', distance: 2, duration: 12 },
          { id: 'easy-2', type: 'continuous', distance: 7, duration: 42 },
          { id: 'easy-3', type: 'continuous', distance: 6 },
        ],
      },
    }),
    '15 km'
  )
})

test('el cálculo completo manda sobre totales antiguos mal guardados', () => {
  assert.equal(buildPlanningCardioSummary({ target_distance_km: 3, target_duration_min: 26, structure: {
    mode: 'structured', blocks: [
      { type: 'warmup', distance: 2, duration: 12 },
      { type: 'intervals', sets: 4, workDistance: 1, workDuration: 4, restDistance: 0.25, restDuration: 1.5 },
      { type: 'cooldown', distance: 1, duration: 6 },
    ],
  } }), '7,8 km · 39 min')
})

test('un total previsto se ve con «≈» y una sesión sin nada no enseña nada', () => {
  assert.equal(buildPlanningCardioSummary({ target_distance_km: 13, structure: { mode: 'structured', trainingType: 'series', blocks: [
    { type: 'warmup', duration: 18, targetHR: '<145' },
    { type: 'intervals', sets: 3, workDistance: 3, workTargetPace: '4:24-4:28/km', restDistance: 0.3, restDuration: 2, restType: 'active' },
    { type: 'cooldown', duration: 10 },
  ] } }), '≈ 13 km · ≈ 1 h 10 min')
  assert.equal(buildPlanningCardioSummary({ name: 'Strava', structure: null }), '')
  assert.equal(buildPlanningCardioSummary(null), '')
})
