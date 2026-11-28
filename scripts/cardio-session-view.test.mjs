import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  formatClock, formatDecimal, formatDistance, formatDuration, formatTotalDistance, formatTotalDuration, parseClock, parseDecimal,
} from '../src/lib/cardio/plan-format.js'
import { normalizeCardioPlanV2 } from '../src/lib/cardio/plan-model.js'
import { formatTarget, softTextLevel, targetLevel, zoneRange } from '../src/lib/cardio/plan-targets.js'
import {
  buildCardioSessionView, cardioNotificationLabel, cardioSessionViewForRow, cardioViewToLines, cardioViewToText,
  repeatFooter, repeatHeader, shortItemText, stepIntensity, stepTexts,
} from '../src/lib/cardio/session-view.js'

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/cardio/${name}.json`, import.meta.url), 'utf8'))
const v1Fixtures = fixture('v1-rows')
const textFixtures = fixture('text-rows')
const v2Fixtures = fixture('v2-examples')
const v1Rows = Object.fromEntries(v1Fixtures.map(({ key, row }) => [key, row]))
const textRows = Object.fromEntries(textFixtures.map(({ key, row }) => [key, row]))
const v2Rows = Object.fromEntries(v2Fixtures.map(({ key, row }) => [key, row]))
const allRows = [...v1Fixtures, ...textFixtures, ...v2Fixtures]
const CONTEXT = { zones: { hr: [135, 149, 158, 166], pace: [345, 310, 288, 269], power: [140, 190, 228, 265, 303] }, easy_pace_s_per_km: 330, ftp_w: 250 }
const env = { sport: 'run', context: null }

test('cifras: tiempos, distancias y decimales con coma', () => {
  assert.equal(formatDuration(20), '20 s')
  assert.equal(formatDuration(1080), '18 min')
  assert.equal(formatDuration(90), '1 min 30 s')
  assert.equal(formatDuration(3900), '1 h 05 min')
  assert.equal(formatDuration(7200), '2 h')
  assert.equal(formatDistance(400), '400 m')
  assert.equal(formatDistance(3000), '3 km')
  assert.equal(formatDistance(1500), '1,5 km')
  assert.equal(formatDistance(1200, { sport: 'swim' }), '1200 m')
  assert.equal(formatDistance(1000, { meters: true }), '1000 m')
  assert.equal(formatTotalDistance(9600), '9,6 km')
  assert.equal(formatTotalDistance(13000), '13 km')
  assert.equal(formatTotalDistance(14691, { approx: true }), '14,7 km')
  assert.equal(formatTotalDistance(800), '800 m')
  assert.equal(formatTotalDistance(1100, { sport: 'swim' }), '1100 m')
  assert.equal(formatTotalDuration(3900), '1 h 05 min')
  assert.equal(formatTotalDuration(4314, { approx: true }), '1 h 10 min', 'estimados de 30 min o más, a 5 min')
  assert.equal(formatTotalDuration(1500, { approx: true }), '25 min', 'por debajo de 30 min, al minuto')
  assert.equal(formatTotalDuration(2310), '39 min', 'exactos, al minuto')
  assert.equal(formatClock(105), '1:45')
  assert.equal(formatClock(3723), '1:02:03')
  assert.equal(formatDecimal(2.7, 1), '2,7')
  assert.equal(parseClock('4:24'), 264)
  assert.equal(parseClock('1:02:03'), 3723)
  assert.equal(parseClock('90'), 90)
  assert.equal(parseClock('4 y pico'), null)
  assert.equal(parseDecimal('1,5'), 1.5)
  assert.equal(parseDecimal('1,5 km'), null)
})

test('objetivos: texto completo y corto (diseño §5.4)', () => {
  const cases = [
    [{ type: 'pace', min: 264, max: 268, per_m: 1000 }, 'a 4:24–4:28/km', '4:24–4:28/km'],
    [{ type: 'pace', min: 105, max: 105, per_m: 100 }, 'a 1:45/100 m', '1:45/100 m'],
    [{ type: 'pace', min: 115, max: 115, per_m: 500 }, 'a 1:55/500 m', '1:55/500 m'],
    [{ type: 'time', min: 102, max: 104 }, 'en 1:42–1:44', 'en 1:42–1:44'],
    [{ type: 'time', min: 120, max: 120 }, 'en 2 min', 'en 2 min'],
    [{ type: 'hr', min: 162, max: 166, note: 'techo 168' }, 'pulso 162–166 (techo 168)', '162–166 ppm'],
    [{ type: 'hr', max: 145 }, 'pulso por debajo de 145', '<145 ppm'],
    [{ type: 'hr', min: 150 }, 'pulso por encima de 150', '>150 ppm'],
    [{ type: 'zone', metric: 'hr', min: 2, max: 2 }, 'zona 2 de pulso', 'Z2'],
    [{ type: 'zone', metric: 'hr', min: 1, max: 2 }, 'zonas 1–2 de pulso', 'Z1–Z2'],
    [{ type: 'power', min: 230, max: 250, unit: 'w' }, '230–250 W', '230–250 W'],
    [{ type: 'power', min: 88, max: 94, unit: 'pct_ftp' }, '88–94 % FTP', '88–94 % FTP'],
    [{ type: 'speed', min: 28, max: 30 }, '28–30 km/h', '28–30 km/h'],
    [{ type: 'rpe', min: 6, max: 7 }, 'esfuerzo 6–7 de 10', 'RPE 6–7'],
    [{ type: 'text', text: 'trote suave' }, 'trote suave', 'trote suave'],
    [{ type: 'hr', text: 'sin cifras' }, 'sin cifras', 'sin cifras'],
  ]
  for (const [target, full, short] of cases) {
    assert.equal(formatTarget(target, env), full)
    assert.equal(formatTarget(target, { ...env, style: 'short' }), short)
  }
  assert.equal(formatTarget({ type: 'cadence', min: 85, max: 90 }, { sport: 'bike' }), '85–90 rpm')
  assert.equal(formatTarget({ type: 'cadence', min: 170, max: 180 }, { sport: 'run' }), '170–180 pasos/min')
})

test('zonas con el contexto guardado en la fila', () => {
  assert.equal(formatTarget({ type: 'zone', metric: 'hr', min: 2, max: 2 }, { context: CONTEXT }), 'zona 2 de pulso (135–148 ppm)')
  assert.equal(formatTarget({ type: 'zone', metric: 'hr', min: 1, max: 2 }, { context: CONTEXT }), 'zonas 1–2 de pulso (hasta 148 ppm)')
  assert.equal(formatTarget({ type: 'zone', metric: 'hr', min: 5, max: 5 }, { context: CONTEXT }), 'zona 5 de pulso (desde 166 ppm)')
  assert.equal(formatTarget({ type: 'zone', metric: 'pace', min: 2, max: 2 }, { context: CONTEXT }), 'zona 2 de ritmo (5:10–5:45/km)')
  assert.equal(formatTarget({ type: 'zone', metric: 'power', min: 4, max: 4 }, { context: CONTEXT }), 'zona 4 de potencia (228–264 W)')
  assert.equal(formatTarget({ type: 'power', min: 88, max: 94, unit: 'pct_ftp' }, { context: CONTEXT }), '88–94 % FTP (220–235 W)')
  assert.deepEqual(zoneRange(CONTEXT, 'pace', 1, 1), { min: 345, max: null })
  assert.equal(zoneRange(null, 'hr', 2, 2), null)
})

test('intensidad de 1 a 5 (diseño §2.3)', () => {
  assert.equal(targetLevel({ type: 'zone', metric: 'power', min: 6, max: 6 }), 5, 'la zona 6 de potencia cuenta como 5')
  assert.equal(targetLevel({ type: 'rpe', min: 7, max: 7 }), 4)
  assert.equal(targetLevel({ type: 'rpe', min: 3, max: 3 }), 2)
  assert.equal(targetLevel({ type: 'hr', max: 145 }), null, 'sin contexto el pulso no se sitúa')
  assert.equal(targetLevel({ type: 'hr', max: 145 }, { context: CONTEXT }), 2)
  assert.equal(targetLevel({ type: 'hr', min: 160, max: 164 }, { context: CONTEXT }), 4)
  assert.equal(targetLevel({ type: 'pace', min: 264, max: 268, per_m: 1000 }, { context: CONTEXT }), 5)
  assert.equal(targetLevel({ type: 'power', min: 100, max: 105, unit: 'pct_ftp' }), 4)
  assert.equal(softTextLevel('trote suave'), 2)
  assert.equal(softTextLevel('Z1'), 1)
  assert.equal(softTextLevel('Z1-Z2 + rectas'), 2)
  assert.equal(softTextLevel('ritmo de competición'), null)

  const base = { sport: 'run', context: null, soft: false, sectionKind: 'main', inRepeat: false }
  const step = (type, extra = {}) => ({ id: 's', type, duration: { type: 'time', value: 60 }, ...extra })
  assert.deepEqual(stepIntensity(step('rest'), base), { level: 0, tone: 'rest' })
  assert.deepEqual(stepIntensity(step('station'), base), { level: 3, tone: 'station' })
  assert.deepEqual(stepIntensity(step('recovery'), base), { level: 1, tone: 'recovery' })
  assert.deepEqual(stepIntensity(step('active'), { ...base, sectionKind: 'warmup' }), { level: 1, tone: 'zone' })
  assert.deepEqual(stepIntensity(step('active'), { ...base, inRepeat: true }), { level: 4, tone: 'work' })
  assert.deepEqual(stepIntensity(step('active'), { ...base, inRepeat: true, soft: true }), { level: 3, tone: 'work' }, 'una recta sin dato en un rodaje no es trabajo duro')
  assert.deepEqual(stepIntensity(step('active'), base), { level: 3, tone: 'zone' })
  assert.deepEqual(stepIntensity(step('active'), { ...base, soft: true }), { level: 2, tone: 'zone' })
  assert.deepEqual(stepIntensity(step('active', { targets: [{ type: 'text', text: 'suave' }] }), { ...base, inRepeat: true }), { level: 2, tone: 'zone' })
  assert.deepEqual(stepIntensity(step('active', { targets: [{ type: 'zone', metric: 'hr', min: 1, max: 1 }] }), base), { level: 1, tone: 'zone' })
})

test('texto de cada tipo de paso', () => {
  const texts = (step, sport = 'run') => stepTexts({ id: 's', ...step }, { sport, context: null })
  assert.deepEqual(texts({ type: 'active', duration: { type: 'distance', value: 3000 }, targets: [
    { type: 'pace', min: 264, max: 268, per_m: 1000 }, { type: 'hr', min: 162, max: 166, note: 'techo 168' }] }),
  { label: null, main: '3 km a 4:24–4:28/km', targets: ['pulso 162–166 (techo 168)'] })
  assert.equal(texts({ type: 'active', duration: { type: 'time', value: 1080 }, targets: [{ type: 'hr', max: 145 }] }).main, '18 min · pulso por debajo de 145')
  assert.equal(texts({ type: 'active', duration: { type: 'time', value: 300 }, targets: [{ type: 'power', min: 230, max: 250, unit: 'w' }] }, 'bike').main, '5 min a 230–250 W')
  assert.equal(texts({ type: 'active', duration: { type: 'distance', value: 400 }, targets: [{ type: 'time', min: 84, max: 86 }] }).main, '400 m en 1:24–1:26')
  assert.equal(texts({ type: 'active', duration: { type: 'open' } }).main, 'Sin duración fija')
  assert.equal(texts({ type: 'active', duration: { type: 'hr_below', value: 130 } }).main, 'hasta bajar de 130 ppm')
  assert.equal(texts({ type: 'recovery', duration: { type: 'distance', value: 300 }, targets: [{ type: 'time', min: 120, max: 120 }, { type: 'text', text: 'trote suave' }] }).main,
    'Recupera 300 m en 2 min · trote suave')
  assert.equal(texts({ type: 'recovery', label: 'Caminar', duration: { type: 'time', value: 120 } }).main, 'Caminar 2 min')
  assert.deepEqual(texts({ type: 'rest', duration: { type: 'time', value: 20 } }, 'swim'), { label: null, main: 'Descanso 20 s', targets: [] })
  assert.deepEqual(texts({ type: 'rest', label: 'Entre series', duration: { type: 'time', value: 180 } }), { label: 'Entre series', main: 'Descanso 3 min', targets: [] })
  assert.equal(texts({ type: 'station', exercise: { name: 'Wall balls' }, duration: { type: 'reps', value: 100 }, load: { kg: 4 }, height_m: 2.7 }, 'hybrid').main,
    'Wall balls · 100 rep · 4 kg a 2,7 m')
  assert.equal(texts({ type: 'station', exercise: { name: 'Paseo del granjero' }, duration: { type: 'distance', value: 200 }, load: { kg: 16, count: 2 } }, 'hybrid').main,
    'Paseo del granjero · 200 m · 2 × 16 kg')
  assert.equal(texts({ type: 'station', exercise: { name: 'SkiErg' }, duration: { type: 'distance', value: 1000 } }, 'hybrid').main, 'SkiErg · 1000 m')
  assert.equal(texts({ type: 'station', duration: { type: 'time', value: 1200 }, targets: [{ type: 'rpe', min: 6, max: 7 }] }, 'hybrid').main,
    'Estación · 20 min · esfuerzo 6–7 de 10')
  assert.deepEqual(texts({ type: 'active', duration: { type: 'distance', value: 100 }, swim: { stroke: 'free', drill: 'puños cerrados', equipment: ['pull_buoy'] } }, 'swim').targets,
    ['crol · técnica: puños cerrados · con pull buoy'])
})

test('cabeceras, pies y textos cortos de las repeticiones', () => {
  const plan = normalizeCardioPlanV2({ mode: 'structured', version: 2, sport: 'hybrid', sections: [{ kind: 'main', items: [
    { type: 'repeat', times: 3, skip_last_recovery: true, items: [{ type: 'active', duration: { type: 'distance', value: 3000 }, targets: [{ type: 'pace', min: 264, max: 268, per_m: 1000 }] }, { type: 'recovery', duration: { type: 'time', value: 120 } }] },
    { type: 'repeat', times: 10, interval_s: 105, items: [{ type: 'active', duration: { type: 'distance', value: 100 } }] },
    { type: 'repeat', format: 'emom', times: 6, interval_s: 60, items: [{ type: 'station', exercise: { name: 'Remoergómetro' }, duration: { type: 'calories', value: 15 } }, { type: 'station', exercise: { name: 'Wall balls' }, duration: { type: 'reps', value: 12 } }] },
    { type: 'repeat', format: 'emom', times: 12, interval_s: 60, interval_scope: 'round', items: [{ type: 'station', exercise: { name: 'Burpees' }, duration: { type: 'reps', value: 5 } }] },
    { type: 'repeat', format: 'amrap', time_cap_s: 1200, items: [{ type: 'station', exercise: { name: 'Burpees' }, duration: { type: 'reps', value: 10 } }] },
    { type: 'repeat', format: 'for_time', times: 3, time_cap_s: 1500, items: [{ type: 'station', exercise: { name: 'Burpees' }, duration: { type: 'reps', value: 10 } }] },
    { type: 'repeat', times: 4, items: [{ type: 'active', duration: { type: 'distance', value: 1000 } }, { type: 'station', exercise: { name: 'Wall balls' }, duration: { type: 'reps', value: 50 } }] },
    { type: 'repeat', times: 1, title: 'Serie A', items: [{ type: 'active', duration: { type: 'time', value: 60 } }] },
  ] }] })
  const items = plan.sections[0].items
  assert.deepEqual(items.map(repeatHeader), [
    '3 veces:', '10 veces, salida cada 1:45:', 'EMOM 12 min · un ejercicio por minuto:', 'EMOM 12 min · cada minuto:',
    'AMRAP 20 min · máximo de rondas:', '3 rondas por tiempo (límite 25 min):', '4 veces:', 'Serie A · 1 vez:',
  ])
  assert.deepEqual(items.map((item) => shortItemText(item, { sport: 'hybrid', context: null })), [
    '3 × 3 km a 4:24–4:28/km', '10 × 100 m / 1:45', 'EMOM 12 min', 'EMOM 12 min', 'AMRAP 20 min', '3 rondas por tiempo', '4 × (1 km + wall balls)', '1 × 1 min',
  ])
  assert.equal(repeatFooter(items[0]), 'Sin recuperación tras la última')
  assert.equal(repeatFooter(items[1]), null)
  const nested = normalizeCardioPlanV2(v2Rows['series-2x5x400'].structure).sections[1].items[0]
  assert.equal(repeatHeader(nested), '2 series de:')
  assert.equal(repeatHeader(nested.items[0]), '5 veces:')
  assert.equal(repeatFooter(nested), 'Sin descanso tras la última')
  assert.equal(shortItemText(nested, env), '2 × (5 × 400 m)')
})

test('los 5 ejemplos del diseño: tarjeta, totales y aviso', () => {
  const card = (row) => {
    const view = buildCardioSessionView(row)
    return [view.category.label, view.metricsText, view.mainSetText, cardioNotificationLabel(view)]
  }
  assert.deepEqual(card(v2Rows['umbral-3x3']), ['Series · Carrera', '≈ 13 km · ≈ 1 h 10 min', '3 × 3 km a 4:24–4:28/km', 'Umbral 3 × 3 km · ≈ 1 h 10 min'])
  assert.deepEqual(card(v2Rows['series-2x5x400']), ['Series · Carrera', '4 km + 25 min por tiempo · ≈ 50 min', '2 × (5 × 400 m)', 'Series 2 × (5 × 400 m) · ≈ 50 min'])
  assert.deepEqual(card({ ...v2Rows['rodaje-45'], name: 'Rodaje' }), ['Rodaje · Carrera', '45 min', '45 min Z2', 'Rodaje · 45 min'])
  assert.deepEqual(card(v2Rows['hyrox-simulacion']), ['Hyrox · Simulación', '8 km de carrera + 8 estaciones', null, 'Simulación Hyrox'])
  assert.deepEqual(card(v2Rows['emom-estaciones']), ['Circuito · Híbrido', '3 estaciones · 25 min', 'EMOM 12 min', 'EMOM de estaciones · 25 min'])

  const umbral = structuredClone(v2Rows['umbral-3x3'])
  delete umbral.structure.declared
  assert.equal(buildCardioSessionView(umbral).metricsText, '9,6 km + 28 min por tiempo · ≈ 1 h 10 min')
  const rodaje = structuredClone(v2Rows['rodaje-45'])
  rodaje.structure.context = CONTEXT
  assert.equal(buildCardioSessionView(rodaje).metricsText, '≈ 8,2 km · 45 min')
  const hyrox = structuredClone(v2Rows['hyrox-simulacion'])
  hyrox.structure.declared = { duration_s: 5400 }
  const hyroxView = buildCardioSessionView(hyrox)
  assert.equal(hyroxView.metricsText, '8 km de carrera + 8 estaciones · ≈ 1 h 30 min')
  assert.equal(hyroxView.totals.duration.declared, true)
  assert.equal(cardioNotificationLabel(hyroxView), 'Simulación Hyrox · ≈ 1 h 30 min')
  const view = buildCardioSessionView(v2Rows['umbral-3x3'])
  assert.deepEqual(view.totals, {
    distance: { text: '≈ 13 km', status: 'partial', declared: true, value: 13000 },
    duration: { text: '≈ 1 h 10 min', status: 'estimated', declared: false, value: 4314 },
  })
})

test('la ficha del Umbral 3 × 3 km, línea a línea', () => {
  const view = buildCardioSessionView(v1Rows['umbral-3x3'])
  assert.equal(view.source, 'blocks_v1')
  assert.equal(view.title, 'Umbral 3 × 3 km')
  assert.equal(view.message, 'Sesión clave de la semana. Manda el pulso: si la 1.ª pasa de 166 a 4:28, deja la última en 2 km.')
  assert.equal(view.messageLong, false)
  assert.deepEqual(view.sections.map((section) => [section.kind, section.title, section.totalText]), [
    ['warmup', 'Calentamiento', '18 min'], ['main', 'Parte principal', null], ['cooldown', 'Vuelta a la calma', '10 min'],
  ])
  const [repeat] = view.sections[1].rows
  assert.equal(repeat.kind, 'repeat')
  assert.equal(repeat.header, '3 veces:')
  assert.equal(repeat.footer, 'Sin recuperación tras la última')
  assert.equal(repeat.note, '3 x 3 km a umbral')
  assert.deepEqual(repeat.rows.map((row) => [row.main, row.targets, row.tone, row.level]), [
    ['3 km a 4:24–4:28/km', ['pulso 162–166 (techo 168)'], 'work', 4],
    ['Recupera 300 m en 2 min · trote suave', [], 'zone', 2],
  ])
  assert.deepEqual(view.chart.map((bar) => [bar.level, bar.tone]), [[1, 'zone'], [4, 'work'], [2, 'zone'], [4, 'work'], [2, 'zone'], [4, 'work'], [1, 'zone']])
  assert.deepEqual(cardioViewToLines(view).slice(0, 4), ['Series · Carrera', 'Umbral 3 × 3 km', '≈ 13 km · ≈ 1 h 10 min', `Indicaciones: ${view.message}`])
})

test('indicaciones largas, notas y texto libre', () => {
  const long = buildCardioSessionView(v1Rows['series-indicacion-larga'])
  assert.equal(long.messageLong, true)
  assert.equal(buildCardioSessionView(v1Rows['fartlek-calentamiento']).message, null, 'el resumen automático no se enseña')
  assert.equal(buildCardioSessionView(v1Rows['hibrido-estaciones']).notes, 'Lleva toalla y agua.')
  assert.equal(buildCardioSessionView({ ...v1Rows['hibrido-estaciones'], coach_notes: 'Del entrenador', notes: 'Columna' }).notes, 'Del entrenador')
  assert.equal(buildCardioSessionView({ ...v1Rows['hibrido-estaciones'], notes: 'Columna' }).notes, 'Columna')
  const text = buildCardioSessionView(textRows['texto-libre'])
  assert.equal(text.source, 'text')
  assert.equal(text.freeText, '45\' suaves + 6 rectas de 20"')
  assert.equal(text.message, null)
  assert.deepEqual(text.sections, [])
  assert.deepEqual(text.chart, [])
  assert.equal(text.metricsText, '9 km · 50 min')
  assert.equal(text.notes, 'Rectas en llano.')
  const empty = buildCardioSessionView(textRows['strava-bici-vacia'])
  assert.deepEqual([empty.source, empty.category.label, empty.title, empty.metricsText], ['empty', 'Bici', 'Salida en bici', null])
  assert.equal(buildCardioSessionView(textRows['gimnasio-otro']).title, 'Gimnasio')
  assert.equal(buildCardioSessionView({}).title, 'Carrera')
})

test('natación siempre en metros y nunca «/km /km»', () => {
  const view = buildCardioSessionView(v1Rows['natacion-6x100'])
  assert.equal(view.metricsText, '1100 m')
  assert.equal(view.mainSetText, '4 × 50 m + 6 × 100 m · RPE 4–5')
  const text = cardioViewToText(view)
  assert.match(text, /Descanso 20 s/)
  assert.doesNotMatch(text, /km/)
  for (const { row } of allRows) assert.doesNotMatch(cardioViewToText(buildCardioSessionView(row)), /\/km\s*\/km/)
})

test('ningún texto usa jerga ni cifras raras', () => {
  for (const { key, row } of allRows) {
    const view = buildCardioSessionView(row)
    const text = [cardioViewToText(view), view.metricsText, view.mainSetText, cardioNotificationLabel(view)].join('\n')
    for (const word of [/parcial/i, /contabilizad/i, /\d\.\d+ min/, /\d+'/, /\brec\b/i, /undefined|null|NaN/, /estructurad/i]) {
      if (word.source === "\\d+'" && key.includes('texto-libre')) continue // el texto libre se pinta tal cual lo escribió el entrenador
      assert.doesNotMatch(text, word, `${key}: ${word}`)
    }
  }
})

test('prueba 1: ningún dato con valor de v1 se pierde en el texto de la vista', () => {
  const numbers = (text) => String(text ?? '').match(/\d+(?:[.,]\d+)?/g) ?? []
  for (const { key, row } of v1Fixtures) {
    const text = cardioViewToText(buildCardioSessionView(row))
    const blocks = row.planned_structure?.blocks?.length ? row.planned_structure.blocks : row.structure.blocks
    for (const block of blocks) {
      for (const field of ['description', 'notes']) {
        for (const line of String(block[field] ?? '').split('\n').map((part) => part.trim()).filter(Boolean)) {
          assert.ok(text.includes(line), `${key}: falta «${line}»`)
        }
      }
      for (const field of ['targetPace', 'targetHR', 'targetRpe', 'workTargetPace', 'workTargetHR', 'workTargetRpe', 'restTargetPace', 'intensity']) {
        const value = block[field]
        if (!value) continue
        if (!/\d/.test(value)) assert.ok(text.includes(value), `${key}: falta «${value}»`)
        for (const number of numbers(value).filter((number) => number !== '10')) assert.ok(text.includes(number), `${key}: falta ${number} de «${value}»`)
      }
      const label = block.label
      if (label && !/^(calentamiento|continuo|series|bloque principal|vuelta a la calma|estaci[oó]n)$/i.test(label)) assert.ok(text.includes(label), `${key}: falta la etiqueta «${label}»`)
      if (block.sets) assert.ok(text.includes(`${block.sets} veces`), `${key}: faltan las ${block.sets} veces`)
      for (const [field, format] of [['distance', 'km'], ['workDistance', 'km'], ['restDistance', 'km'], ['duration', 'min'], ['workDuration', 'min'], ['restDuration', 'min']]) {
        if (!block[field]) continue
        // Con distancia y tiempo a la vez, el tiempo pasa a objetivo («en 1:30»).
        const shown = format === 'km' ? [formatDistance(block[field] * 1000, { sport: row.activity_type === 'Natación' ? 'swim' : null })]
          : [formatDuration(block[field] * 60), `en ${formatClock(block[field] * 60)}`]
        assert.ok(shown.some((value) => text.includes(value)), `${key}: falta ${shown[0]}`)
      }
    }
    if (row.structure.notes) assert.ok(text.includes(row.structure.notes), `${key}: faltan las notas`)
  }
})

test('prueba 3: el calendario del entrenador y el atleta ven lo mismo para la misma fila', () => {
  for (const { key, row } of allRows) {
    const withAi = structuredClone(row)
    if (withAi.structure && typeof withAi.structure === 'object') withAi.structure.aiPlan = { phase: 'build', week: 3 }
    if (withAi.planned_structure && typeof withAi.planned_structure === 'object' && !Array.isArray(withAi.planned_structure)) withAi.planned_structure.aiPlan = { phase: 'build' }
    assert.deepEqual(cardioSessionViewForRow(withAi, { audience: 'coach' }), cardioSessionViewForRow(withAi, { audience: 'athlete' }), key)
    assert.deepEqual(cardioSessionViewForRow(withAi, { audience: 'athlete' }), buildCardioSessionView(row), key)
  }
})

test('prueba 7: ningún rodaje v1 se pinta como trabajo duro sin una zona dura escrita', () => {
  for (const { key, row } of v1Fixtures) {
    const view = buildCardioSessionView(row)
    if (view.category.sessionType !== 'rodaje') continue
    const hardTargets = []
    const visit = (rows) => rows.forEach((item) => (item.kind === 'repeat' ? visit(item.rows) : item.level >= 4 && hardTargets.push(item)))
    view.sections.forEach((section) => visit(section.rows))
    const hardBars = view.chart.filter((bar) => bar.level >= 4)
    assert.ok(hardBars.length === 0 || hardTargets.every((row) => row.tone === 'zone'), `${key}: nivel ${hardBars.map((bar) => bar.level)} sin zona escrita`)
    if (key === 'rodaje-rectas') assert.ok(hardBars.length === 0, 'las rectas sin dato de un rodaje van en nivel 3')
  }
})

test('texto para el MCP y para pasar de «Por pasos» a «Texto»', () => {
  const view = buildCardioSessionView(v2Rows['series-2x5x400'])
  assert.deepEqual(cardioViewToLines(view, { header: false }), [
    'Calentamiento · 15 min',
    '- 15 min · zonas 1–2 de pulso',
    'Parte principal',
    '2 series de:',
    '  5 veces:',
    '    - 400 m en 1:24–1:26',
    '    - Descanso 1 min',
    '    Sin descanso tras la última',
    '  - Entre series: descanso 3 min',
    '  Sin descanso tras la última',
    'Vuelta a la calma · 10 min',
    '- 10 min',
  ])
  const hyrox = cardioViewToText(buildCardioSessionView(v2Rows['hyrox-simulacion']))
  assert.match(hyrox, /- Wall balls · 100 rep · 4 kg a 2,7 m/)
  assert.match(hyrox, /- Empuje de trineo · 50 m · 102 kg/)
  assert.match(hyrox, /^Indicaciones: Simulación completa/m)
  assert.equal(cardioViewToText(buildCardioSessionView(v2Rows['emom-estaciones']), { header: false }).split('\n')[3], 'EMOM 12 min · un ejercicio por minuto:')
})
