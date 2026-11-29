import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveCardioDisplayKind } from '../src/lib/cardio/display-kind.js'

test('resolveCardioDisplayKind reads the sport from the shared catalogue', () => {
  assert.equal(resolveCardioDisplayKind('Bicicleta', 'Ride'), 'bike')
  assert.equal(resolveCardioDisplayKind('Natación', 'Swim'), 'swim')
  assert.equal(resolveCardioDisplayKind('Bicicleta', 'rodaje'), 'bike')
  // El tipo guardado manda sobre activity_type, que vale «Running» por defecto (diseño §2.4).
  assert.equal(resolveCardioDisplayKind('Running', 'Ride'), 'bike')
  assert.equal(resolveCardioDisplayKind('Running', 'Run'), 'running')
})

test('Híbrido y Otro dejan de verse como carrera', () => {
  assert.equal(resolveCardioDisplayKind('Híbrido', 'hybrid'), 'hybrid')
  assert.equal(resolveCardioDisplayKind('Running', 'hybrid'), 'hybrid')
  assert.equal(resolveCardioDisplayKind('Running', 'other'), 'other')
  assert.equal(resolveCardioDisplayKind('Gimnasio', null), 'other')
  assert.equal(resolveCardioDisplayKind('Running', 'rodaje', { structure: { sport: 'swim', sessionType: 'series' } }), 'swim')
})

test('resolveCardioDisplayKind keeps running workout variants', () => {
  assert.equal(resolveCardioDisplayKind('Running', 'fartlek'), 'fartlek')
  assert.equal(resolveCardioDisplayKind('Running', 'series'), 'series')
  assert.equal(resolveCardioDisplayKind('Running', 'tempo'), 'tempo')
  assert.equal(resolveCardioDisplayKind('Running', 'umbral'), 'tempo')
  assert.equal(resolveCardioDisplayKind('Running', 'progresivo'), 'progressive')
  assert.equal(resolveCardioDisplayKind('Running', 'rodaje'), 'running')
})
