import assert from 'node:assert/strict'
import test from 'node:test'

import { analyzeCardioSessionExecution } from '../src/lib/cardio/analysis.js'

function buildOneMinuteStreams(minutes) {
  const data = Array.from({ length: minutes + 1 }, (_, index) => index)
  return {
    time: { data: data.map((minute) => minute * 60) },
    distance: { data: data.map((minute) => minute * 200) },
    heartrate: { data: data.map((minute) => 140 + minute) },
    velocity_smooth: { data: data.map(() => 3.33) },
  }
}

test('analyzeCardioSessionExecution slices structured intervals from streams', () => {
  const result = analyzeCardioSessionExecution({
    structure: {
      mode: 'structured',
      blocks: [
        { id: 'warmup', type: 'warmup', label: 'Calentamiento', duration: 10, targetPace: 'suave' },
        { id: 'main', type: 'intervals', sets: 2, workDistance: 1, workTargetPace: '4:15/km', restDuration: 2 },
        { id: 'cooldown', type: 'cooldown', label: 'Vuelta calma', duration: 5, targetPace: 'suave' },
      ],
    },
    streams: buildOneMinuteStreams(30),
    laps: [],
    session: { actualDistanceKm: 6, actualDurationMin: 30, actualAvgPace: '5:00/km' },
  })

  assert.equal(result.source, 'streams')
  assert.equal(result.chartAxis, 'distance')
  assert.deepEqual(result.segments.map((segment) => segment.label), [
    'Calentamiento',
    'Serie 1',
    'Rec 1',
    'Serie 2',
    'Vuelta calma',
  ])
  assert.deepEqual(result.segments.map((segment) => segment.kind), [
    'warmup',
    'work',
    'recovery',
    'work',
    'cooldown',
  ])
  assert.equal(result.segments[0].actualDurationSec, 600)
  assert.equal(result.segments[1].actualDistanceMeters, 1000)
  assert.equal(result.segments[2].actualDurationSec, 120)
  assert.equal(result.segments[1].avgPaceSecondsPerKm, 300)
  assert.equal(result.segments[1].avgHeartRate, 153)
  assert.equal(result.segments[1].maxHeartRate, 155)
  assert.ok(result.chartPoints.length > 0)
  assert.deepEqual(Object.keys(result.chartPoints[0]), ['x', 'distanceKm', 'timeMin', 'paceSecondsPerKm', 'heartRate'])
})

test('analyzeCardioSessionExecution uses time axis for duration-only plans', () => {
  const result = analyzeCardioSessionExecution({
    structure: {
      mode: 'structured',
      blocks: [{ id: 'steady', type: 'continuous', duration: 20, targetPace: 'Z2' }],
    },
    streams: buildOneMinuteStreams(20),
    laps: [],
    session: { actualDistanceKm: 4, actualDurationMin: 20 },
  })

  assert.equal(result.chartAxis, 'time')
  assert.equal(result.segments[0].kind, 'steady')
  assert.equal(result.segments[0].label, 'Continuo')
  assert.equal(result.segments[0].actualDurationSec, 1200)
})

test('analyzeCardioSessionExecution falls back to Strava laps when streams are missing', () => {
  const result = analyzeCardioSessionExecution({
    structure: {
      mode: 'structured',
      blocks: [{ id: 'steady', type: 'continuous', distance: 1 }],
    },
    streams: null,
    laps: [
      {
        lap_index: 1,
        name: 'Lap 1',
        distance_meters: 1000,
        moving_time_seconds: 270,
        avg_pace_seconds_per_km: 270,
        avg_heartrate: 150,
        max_heartrate: 165,
      },
    ],
    session: { actualDistanceKm: 1, actualDurationMin: 4.5 },
  })

  assert.equal(result.source, 'laps')
  assert.equal(result.segments[0].label, 'Lap 1')
  assert.equal(result.segments[0].avgPaceSecondsPerKm, 270)
})

test('analyzeCardioSessionExecution falls back to whole activity without streams or laps', () => {
  const result = analyzeCardioSessionExecution({
    structure: null,
    streams: null,
    laps: [],
    session: {
      actualDistanceKm: 10,
      actualDurationMin: 50,
      actualAvgPace: '5:00/km',
      avgHeartRate: 145,
      maxHeartRate: 172,
    },
  })

  assert.equal(result.source, 'summary')
  assert.equal(result.segments.length, 1)
  assert.equal(result.segments[0].label, 'Actividad completa')
  assert.equal(result.segments[0].actualDistanceMeters, 10000)
  assert.equal(result.segments[0].avgHeartRate, 145)
})

test('analyzeCardioSessionExecution despliega un plan por pasos con la misma regla que la vista', () => {
  const result = analyzeCardioSessionExecution({
    structure: {
      mode: 'structured', version: 2, sport: 'run', trainingType: 'series', sessionType: 'series',
      sections: [
        { id: 'sec-wu', kind: 'warmup', items: [{ id: 'st-1', type: 'active', duration: { type: 'time', value: 600 }, targets: [{ type: 'hr', max: 145 }] }] },
        { id: 'sec-main', kind: 'main', items: [{ id: 'rep-1', type: 'repeat', times: 2, skip_last_recovery: true, items: [
          { id: 'st-2', type: 'active', duration: { type: 'distance', value: 1000 }, targets: [{ type: 'pace', min: 255, max: 255, per_m: 1000 }] },
          { id: 'st-3', type: 'recovery', duration: { type: 'time', value: 120 } },
        ] }] },
        { id: 'sec-cd', kind: 'cooldown', items: [{ id: 'st-4', type: 'active', duration: { type: 'time', value: 300 } }] },
      ],
      blocks: [{ type: 'continuous', duration: 30 }],
    },
    streams: buildOneMinuteStreams(30),
    laps: [],
    session: {},
  })
  assert.equal(result.source, 'streams')
  assert.deepEqual(result.segments.map((segment) => segment.label), ['Calentamiento', 'Serie 1', 'Rec 1', 'Serie 2', 'Vuelta calma'])
  assert.deepEqual(result.segments.map((segment) => segment.kind), ['warmup', 'work', 'recovery', 'work', 'cooldown'])
  assert.equal(result.segments[1].targetSummary, '1 km 4:15/km')
  assert.equal(result.segments[0].targetSummary, '10 min <145 ppm')
  assert.equal(result.segments[1].actualDistanceMeters, 1000)
})

test('las estaciones no se cortan por distancia y una estación sin tiempo detiene el corte', () => {
  const result = analyzeCardioSessionExecution({
    structure: {
      mode: 'structured', version: 2, sport: 'hybrid', sessionType: 'simulacion',
      sections: [{ id: 'sec-main', kind: 'main', items: [
        { id: 'st-r1', type: 'active', duration: { type: 'distance', value: 1000 } },
        { id: 'st-s1', type: 'station', exercise: { name: 'Remoergómetro' }, duration: { type: 'time', value: 240 } },
        { id: 'st-r2', type: 'active', duration: { type: 'distance', value: 1000 } },
        { id: 'st-s2', type: 'station', exercise: { name: 'SkiErg' }, duration: { type: 'distance', value: 1000 } },
        { id: 'st-r3', type: 'active', duration: { type: 'distance', value: 1000 } },
      ] }],
    },
    streams: buildOneMinuteStreams(30),
    laps: [],
    session: {},
  })
  assert.deepEqual(result.segments.map((segment) => [segment.label, segment.kind]), [
    ['Continuo', 'steady'], ['Remoergómetro', 'station'], ['Continuo', 'steady'],
  ])
  assert.equal(result.segments[1].actualDurationSec, 240)
})
