import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CARDIO_SPORTS, CARDIO_SPORT_KEYS, cardioCategoryFor, cardioStorageFields, cardioTypeListForAI,
  isCardioSessionType, resolveCardioCategory, resolveCardioSportAndType,
} from '../src/lib/cardio/taxonomy.js'

const read = (activity_type, training_type, structure = null, name = null) => resolveCardioSportAndType({ activity_type, training_type, structure, name })

test('cinco deportes con sus tipos, iconos y colores', () => {
  assert.deepEqual(CARDIO_SPORT_KEYS, ['run', 'bike', 'swim', 'hybrid', 'other'])
  const run = CARDIO_SPORTS.find((sport) => sport.key === 'run')
  assert.deepEqual(run.sessionTypes.map((type) => type.key), ['rodaje', 'tirada_larga', 'series', 'tempo', 'fartlek', 'progressive', 'cuestas', 'run_walk', 'competicion'])
  assert.equal(run.sessionTypes.find((type) => type.key === 'series').icon, 'Zap')
  assert.deepEqual(CARDIO_SPORTS.find((sport) => sport.key === 'bike').sessionTypes.map((type) => type.label), ['Rodaje / fondo', 'Series', 'Umbral / tempo', 'Subidas', 'Competición'])
  assert.deepEqual(CARDIO_SPORTS.find((sport) => sport.key === 'swim').sessionTypes.map((type) => type.key), ['tecnica', 'series', 'continuo', 'competicion'])
  assert.deepEqual(CARDIO_SPORTS.find((sport) => sport.key === 'hybrid').sessionTypes.map((type) => type.key), ['simulacion', 'carrera_estaciones', 'circuito', 'tecnica_estaciones'])
  assert.deepEqual(CARDIO_SPORTS.find((sport) => sport.key === 'other').sessionTypes, [])
  for (const sport of CARDIO_SPORTS) assert.equal(sport.tone, sport.key)
  assert.equal(CARDIO_SPORTS.find((sport) => sport.key === 'bike').pacePerMeters, null, 'en bici nunca ritmo por km')
  assert.equal(CARDIO_SPORTS.find((sport) => sport.key === 'swim').pacePerMeters, 100)
  assert.ok(isCardioSessionType('bike', 'cuestas'))
  assert.ok(!isCardioSessionType('swim', 'rodaje'))
})

test('Híbrido y Otro dejan de leerse como carrera', () => {
  assert.deepEqual(read('Híbrido', 'hybrid', { trainingType: 'hybrid' }), { sport: 'hybrid', sessionType: null })
  assert.deepEqual(read('Running', null, { trainingType: 'other' }), { sport: 'other', sessionType: null })
  assert.deepEqual(read('Bicicleta', 'Bike', { mode: 'free_text', trainingType: 'other' }), { sport: 'other', sessionType: null })
  assert.deepEqual(read('Gimnasio', 'other', { trainingType: 'other' }), { sport: 'other', sessionType: null })
  assert.deepEqual(read('Running', 'hyrox'), { sport: 'hybrid', sessionType: null })
  assert.deepEqual(read('Running', 'mixed'), { sport: 'hybrid', sessionType: null })
})

test('tabla de lectura de lo guardado hoy (diseño §2.4)', () => {
  const cases = [
    [['Running', null, { trainingType: 'rodaje' }], { sport: 'run', sessionType: 'rodaje' }],
    [['Running', 'series'], { sport: 'run', sessionType: 'series' }],
    [['Running', 'intervals'], { sport: 'run', sessionType: 'series' }],
    [['Running', 'hiit'], { sport: 'run', sessionType: 'series' }],
    [['Running', 'umbral'], { sport: 'run', sessionType: 'tempo' }],
    [['Running', null, { trainingType: 'tempo' }], { sport: 'run', sessionType: 'tempo' }],
    [['Running', null, { trainingType: 'fartlek' }], { sport: 'run', sessionType: 'fartlek' }],
    [['Running', 'progresivos'], { sport: 'run', sessionType: 'progressive' }],
    [['Running', 'Progresivo'], { sport: 'run', sessionType: 'progressive' }],
    [['Running', 'tirada larga'], { sport: 'run', sessionType: 'tirada_larga' }],
    [['Bicicleta', null, { trainingType: 'bike' }], { sport: 'bike', sessionType: null }],
    [['Bicicleta', 'Ride'], { sport: 'bike', sessionType: null }],
    [['Bicicleta', 'VirtualRide'], { sport: 'bike', sessionType: null }],
    [['Bicicleta', 'MountainBikeRide'], { sport: 'bike', sessionType: null }],
    [['Natación', 'Swim'], { sport: 'swim', sessionType: null }],
    [['Natación', null, { trainingType: 'swim' }], { sport: 'swim', sessionType: null }],
    [['Running', 'Run'], { sport: 'run', sessionType: null }],
    [['Running', 'TrailRun'], { sport: 'run', sessionType: null }],
    [['Running', 'Walk'], { sport: 'run', sessionType: null }],
    [['Running', 'Hike'], { sport: 'run', sessionType: null }],
    [['Running', null], { sport: 'run', sessionType: null }],
    [[null, null], { sport: 'run', sessionType: null }],
  ]
  for (const [args, expected] of cases) assert.deepEqual(read(...args), expected, JSON.stringify(args))
})

test('«Series medias» manda sobre el «rodaje» por defecto del editor antiguo', () => {
  assert.deepEqual(read('Running', 'Series medias', { trainingType: 'rodaje' }), { sport: 'run', sessionType: 'series' })
  assert.deepEqual(read('Running', 'Series cortas', { trainingType: 'rodaje' }), { sport: 'run', sessionType: 'series' })
  // Pero un tipo distinto a «rodaje» en structure manda sobre la columna.
  assert.deepEqual(read('Running', 'series', { trainingType: 'tempo' }), { sport: 'run', sessionType: 'tempo' })
})

test('un tipo de carrera con activity_type de otro deporte se queda en ese deporte', () => {
  assert.deepEqual(read('Bicicleta', null, { trainingType: 'series' }), { sport: 'bike', sessionType: 'series' })
  assert.deepEqual(read('Natación', null, { trainingType: 'rodaje' }), { sport: 'swim', sessionType: null })
  // «other» manda aunque activity_type diga Bicicleta (las 4 de producción).
  assert.deepEqual(read('Bicicleta', 'other'), { sport: 'other', sessionType: null })
})

test('structure.sport y structure.sessionType mandan sobre todo lo demás', () => {
  assert.deepEqual(read('Running', 'rodaje', { sport: 'bike', sessionType: 'series', trainingType: 'bike' }), { sport: 'bike', sessionType: 'series' })
  assert.deepEqual(read('Running', 'series', { sport: 'hybrid', sessionType: 'simulacion', trainingType: 'hybrid' }), { sport: 'hybrid', sessionType: 'simulacion' })
  assert.deepEqual(read('Running', null, { sport: 'run', sessionType: 'inventado', trainingType: 'cuestas' }), { sport: 'run', sessionType: 'cuestas' })
  assert.deepEqual(read('Pádel', 'other', { sport: 'other', sessionType: 'series' }), { sport: 'other', sessionType: null })
})

test('etiquetas de tarjeta, iconos y color', () => {
  const series = resolveCardioCategory({ activity_type: 'Running', training_type: 'series' })
  assert.deepEqual(series, { sport: 'run', sportLabel: 'Carrera', sessionType: 'series', typeLabel: 'Series', label: 'Series · Carrera', icon: 'Zap', tone: 'run', soft: false })
  assert.equal(resolveCardioCategory({ activity_type: 'Running', training_type: 'Run' }).label, 'Carrera', 'Strava sin tipo: Carrera, no Rodaje')
  assert.equal(resolveCardioCategory({ activity_type: 'Running', structure: { trainingType: 'rodaje' } }).soft, true)
  const hyrox = resolveCardioCategory({ structure: { sport: 'hybrid', sessionType: 'simulacion' } })
  assert.equal(hyrox.label, 'Hyrox · Simulación')
  assert.equal(hyrox.sportLabel, 'Hyrox')
  assert.equal(hyrox.icon, 'Layers')
  assert.equal(resolveCardioCategory({ activity_type: 'Híbrido', training_type: 'hybrid' }).label, 'Híbrido', 'los híbridos que no son Hyrox se ven como Híbrido')
  assert.equal(cardioCategoryFor('hybrid', 'circuito').label, 'Circuito · Híbrido')
  assert.equal(cardioCategoryFor('bike', 'tempo').label, 'Umbral · Bici')
  assert.equal(cardioCategoryFor('swim', null).icon, 'Waves')
  assert.equal(resolveCardioCategory({ name: 'Pádel', activity_type: 'Pádel', training_type: 'other' }).label, 'Pádel')
  assert.equal(resolveCardioCategory({ name: null, activity_type: 'Gimnasio', training_type: 'other' }).label, 'Gimnasio')
  assert.equal(resolveCardioCategory({ name: null, activity_type: 'Running', training_type: 'other' }).label, 'Otro')
  assert.equal(resolveCardioCategory({ name: null, activity_type: 'Running', training_type: 'other' }).icon, 'CircleEllipsis')
})

test('cardioStorageFields escribe las columnas de siempre y las claves nuevas', () => {
  assert.deepEqual(cardioStorageFields({ sport: 'run', sessionType: 'series' }), {
    activity_type: 'Running', training_type: 'series', structure: { sport: 'run', sessionType: 'series', trainingType: 'series' },
  })
  assert.deepEqual(cardioStorageFields({ sport: 'bike', sessionType: 'series' }), {
    activity_type: 'Bicicleta', training_type: 'bike', structure: { sport: 'bike', sessionType: 'series', trainingType: 'bike' },
  })
  assert.deepEqual(cardioStorageFields({ sport: 'swim', sessionType: 'tecnica' }).structure, { sport: 'swim', sessionType: 'tecnica', trainingType: 'swim' })
  assert.deepEqual(cardioStorageFields({ sport: 'hybrid', sessionType: 'simulacion' }).activity_type, 'Híbrido')
  assert.deepEqual(cardioStorageFields({ sport: 'other', customName: ' Pádel ' }), {
    activity_type: 'Pádel', training_type: 'other', structure: { sport: 'other', sessionType: null, trainingType: 'other' },
  })
  assert.equal(cardioStorageFields({ sport: 'other' }).activity_type, 'Otro')
  assert.throws(() => cardioStorageFields({ sport: 'tenis' }), /Elige un deporte/)
  assert.throws(() => cardioStorageFields({ sport: 'swim', sessionType: 'rodaje' }), /no es un tipo de sesión/)
  // Lo escrito se vuelve a leer igual.
  for (const sport of CARDIO_SPORTS) {
    for (const type of sport.sessionTypes) {
      const fields = cardioStorageFields({ sport: sport.key, sessionType: type.key })
      assert.deepEqual(read(fields.activity_type, fields.training_type, fields.structure), { sport: sport.key, sessionType: type.key })
      // Y un lector antiguo, sin structure.sport, sigue viendo el deporte.
      const legacy = read(fields.activity_type, fields.training_type, { trainingType: fields.structure.trainingType })
      assert.equal(legacy.sport, sport.key, `${sport.key}/${type.key}`)
    }
  }
})

test('lista de tipos para la IA', () => {
  const lines = cardioTypeListForAI()
  assert.ok(lines.includes('run/series: Series (Carrera)'))
  assert.ok(lines.includes('hybrid/simulacion: Simulación Hyrox (Híbrido / Hyrox)'))
  assert.ok(lines.some((line) => line.startsWith('other: Otro')))
  assert.equal(lines.length, 9 + 5 + 4 + 4 + 1)
})
