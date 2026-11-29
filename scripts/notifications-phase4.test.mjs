import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

import {
  addDays,
  buildTodayWorkoutCopy,
  buildWeekSummaryCopy,
  describeCardio,
  isoWeekday,
  mondayOf,
  strengthSessionsOn,
} from '../src/lib/notifications/athlete-plan-copy.js'
import { buildCoachWeeklyDigest } from '../src/lib/notifications/coach-digest-content.js'
import { quietHoursEnd } from '../src/lib/notifications/quiet-hours.js'

const program = {
  effective_from: '2026-11-04', // miércoles: el programa empieza el lunes 2
  weeks: 4,
  training_days: [
    { id: 'a', name: 'Pierna A', default_weekday: 1 },
    { id: 'b', name: 'Torso', default_weekday: 3 },
    { id: 'c', name: 'Pierna B', default_weekday: null },
  ],
}

test('date helpers', () => {
  assert.equal(isoWeekday('2026-11-02'), 1)
  assert.equal(isoWeekday('2026-11-08'), 7)
  assert.equal(mondayOf('2026-11-08'), '2026-11-02')
  assert.equal(addDays('2026-11-30', 1), '2026-12-01')
})

test("program days fall on their weekday within the program's weeks", () => {
  assert.deepEqual(strengthSessionsOn({ program, scheduled: [], dateKey: '2026-11-02' }), ['Pierna A'])
  assert.deepEqual(strengthSessionsOn({ program, scheduled: [], dateKey: '2026-11-03' }), [])
  assert.deepEqual(strengthSessionsOn({ program, scheduled: [], dateKey: '2026-11-25' }), ['Torso'])
  // Pasadas las 4 semanas, nada
  assert.deepEqual(strengthSessionsOn({ program, scheduled: [], dateKey: '2026-11-30' }), [])
})

test('a session moved by the coach replaces the program day that week', () => {
  const scheduled = [{ day_id: 'a', scheduled_date: '2026-11-04' }]
  assert.deepEqual(strengthSessionsOn({ program, scheduled, dateKey: '2026-11-02' }), [])
  assert.deepEqual(strengthSessionsOn({ program, scheduled, dateKey: '2026-11-04' }), ['Pierna A', 'Torso'])
  // Una sesión ya completada no se recuerda
  assert.deepEqual(strengthSessionsOn({ program, scheduled: [{ day_id: 'b', scheduled_date: '2026-11-05', is_completed: true }], dateKey: '2026-11-05' }), [])
})

test('a day the coach removed that week is not reminded, other weeks are', () => {
  const withId = { ...program, id: 'p1' }
  const skips = [{ program_id: 'p1', day_id: 'a', week_start: '2026-11-09', week_end: '2026-11-15' }]
  assert.deepEqual(strengthSessionsOn({ program: withId, scheduled: [], dateKey: '2026-11-09', skips }), [])
  assert.deepEqual(strengthSessionsOn({ program: withId, scheduled: [], dateKey: '2026-11-02', skips }), ['Pierna A'])
  // También si el día estaba guardado como sesión programada esa semana
  const scheduled = [{ program_id: 'p1', day_id: 'a', scheduled_date: '2026-11-10' }]
  assert.deepEqual(strengthSessionsOn({ program: withId, scheduled, dateKey: '2026-11-10', skips }), [])
})

test('cardio sessions are described with their target', () => {
  assert.equal(describeCardio({ name: 'Rodaje Z2', target_duration_min: 45 }), 'Rodaje Z2 · 45 min')
  // Sin nombre, el tipo de la taxonomía
  assert.equal(describeCardio({ training_type: 'series', target_distance_km: 8.5 }), 'Series · 8,5 km')
  assert.equal(describeCardio({}), 'Carrera')
})

// «Hoy toca» con la misma vista que ve el atleta (diseño §5.6)
const v2Rows = Object.fromEntries(JSON.parse(fs.readFileSync(new URL('./fixtures/cardio/v2-examples.json', import.meta.url), 'utf8')).map(({ key, row }) => [key, row]))

test('«Hoy toca» de una sesión por pasos: estimado con «≈» y nunca un total a medias', () => {
  assert.equal(buildTodayWorkoutCopy({ strength: [], cardio: [v2Rows['umbral-3x3']] }).title, 'Hoy toca: Umbral 3 × 3 km · ≈ 1 h 10 min')
  assert.equal(buildTodayWorkoutCopy({ strength: [], cardio: [v2Rows['rodaje-45']] }).title, `Hoy toca: ${v2Rows['rodaje-45'].name} · 45 min`)
  // Un Hyrox no tiene tiempo ni km totales: solo el nombre
  assert.equal(describeCardio(v2Rows['hyrox-simulacion']), v2Rows['hyrox-simulacion'].name)
  assert.equal(buildTodayWorkoutCopy({ strength: ['Torso'], cardio: [v2Rows['umbral-3x3'], v2Rows['hyrox-simulacion']] }).title,
    `Hoy toca: Torso, Umbral 3 × 3 km · ≈ 1 h 10 min y ${v2Rows['hyrox-simulacion'].name}`)
})

test('today workout copy', () => {
  assert.equal(buildTodayWorkoutCopy({ strength: [], cardio: [] }), null)
  assert.deepEqual(buildTodayWorkoutCopy({ strength: ['Pierna A'], cardio: [] }), {
    title: 'Hoy toca: Pierna A',
    body: 'Lo tienes listo en la app. Registra la sesión al terminar.',
    url: '/routine',
  })
  assert.equal(buildTodayWorkoutCopy({ strength: ['Torso'], cardio: [{ name: 'Rodaje', target_duration_min: 30 }] }).title, 'Hoy toca: Torso y Rodaje · 30 min')
  assert.equal(buildTodayWorkoutCopy({ strength: [], cardio: [{ name: 'Rodaje' }] }).url, '/planning')
})

test('week summary copy', () => {
  assert.equal(buildWeekSummaryCopy({ strengthCount: 0, cardioCount: 0 }), null)
  assert.equal(buildWeekSummaryCopy({ strengthCount: 4, cardioCount: 2 }).title, 'Tu semana: 4 sesiones de fuerza y 2 de cardio')
  assert.equal(buildWeekSummaryCopy({ strengthCount: 1, cardioCount: 0 }).title, 'Tu semana: 1 sesión de fuerza')
  assert.equal(buildWeekSummaryCopy({ strengthCount: 0, cardioCount: 3 }).title, 'Tu semana: 3 sesiones de cardio')
})

test('coach weekly digest summarises last week and what is ahead', () => {
  const digest = buildCoachWeeklyDigest({
    reviewsSent: 8,
    reviewsAnswered: 6,
    reviewsApproved: 5,
    athleteMessages: 12,
    coachMessages: 9,
    silentAthletes: [{ clientId: 'a', name: 'Ana' }],
    reviewsThisWeek: 7,
    expiringThisWeek: 2,
  })
  assert.equal(digest.headline, '75 % de revisiones respondidas la semana pasada')
  assert.deepEqual(digest.sections.map((s) => s.key), ['last-week', 'this-week', 'silent'])
  assert.equal(digest.sections[0].items[0].detail, '6 de 8 enviadas (75 %)')
  assert.equal(digest.sections[0].items[2].detail, '12 de tus atletas · 9 tuyos')

  const quiet = buildCoachWeeklyDigest({ reviewsSent: 0, reviewsAnswered: 0, reviewsApproved: 0, athleteMessages: 0, coachMessages: 0, silentAthletes: [], reviewsThisWeek: 0, expiringThisWeek: 0 })
  assert.equal(quiet.headline, '0 revisiones respondidas la semana pasada')
  assert.equal(quiet.sections.length, 2)
})

test('quiet hours end at the local hour on clock-change nights', () => {
  const base = { tz: 'Europe/Madrid', enabled: true, start: '22:00', end: '08:00' }
  // 24 → 25 oct 2026: a las 03:00 los relojes vuelven a las 02:00 (UTC+2 → UTC+1)
  assert.equal(quietHoursEnd({ ...base, now: new Date('2026-10-24T21:00:00Z') })?.toISOString(), '2026-10-25T07:00:00.000Z')
  // 28 → 29 mar 2026: a las 02:00 pasan a ser las 03:00 (UTC+1 → UTC+2)
  assert.equal(quietHoursEnd({ ...base, now: new Date('2026-03-28T22:00:00Z') })?.toISOString(), '2026-03-29T06:00:00.000Z')
})
