// Estado del editor de cardio por pasos (src/components/coach/cardio-editor/editor-state.js).
// Diseño docs/cardio-builder/diseno.md §1.1 y §9 (WP4): cada fichero se abre y
// se prepara sin perder nada, la vista previa es la del atleta y al reabrir
// se ve igual.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

import {
  canWrapNode, createEditorState, declarableTotals, descriptionRepeatsSteps, editorPayload, editorReducer, editorView,
  explainTotals, isPristinePreset, issuesById, locateNode, prepareEditorState, previewRow, sessionName, suggestedName, totalsLine,
} from '../src/components/coach/cardio-editor/editor-state.js'
import { editorSports, HYBRID_EDITOR_READY, nextHyroxChoice } from '../src/components/coach/cardio-editor/editor-state.js'
import {
  applyHyroxLoads, buildStationCatalog, isWallBall, linkStations, matchCatalogExercise, searchStationExercises, STATION_SUGGESTIONS,
} from '../src/components/coach/cardio-editor/stations.js'
import { cardioPlanInput } from '../src/lib/cardio/plan-model.js'
import { prepareCardioPlan } from '../src/lib/cardio/plan-write.js'
import { buildCardioSessionView, cardioViewToText } from '../src/lib/cardio/session-view.js'

const FIXTURES = ['v1-rows.json', 'v2-examples.json', 'text-rows.json']
  .flatMap((file) => JSON.parse(fs.readFileSync(new URL(`./fixtures/cardio/${file}`, import.meta.url), 'utf8')).map((fixture) => ({ ...fixture, file })))

const CONTEXT = { zones: { hr: [135, 149, 158, 167], pace: [345, 315, 290, 270] }, easy_pace_s_per_km: 330, captured_at: '2026-11-28' }

function ids() {
  let count = 0
  return (prefix) => `${prefix}-t${++count}`
}

function run(state, ...actions) {
  return actions.reduce((current, action) => editorReducer(current, action), state)
}

// Lo que haría WP5 al guardar: preparar el borrador con la fila anterior y el contexto.
function savedRow(state, payload, initial) {
  const prepared = prepareCardioPlan(payload.draft, { previous: initial ?? null, context: state.context })
  const notes = payload.coachNotes || null
  return { ...(initial ?? {}), ...prepared.columns, name: payload.name, coach_notes: notes, notes, updated_at: '2026-11-29T10:00:00Z' }
}

function athleteView(row) {
  return buildCardioSessionView(cardioPlanInput(row, { audience: 'athlete' }))
}

test('un rodaje sencillo sale con dos toques: Carrera ya elegida y «Rodaje»', () => {
  let state = createEditorState({ makeId: ids() })
  assert.equal(state.sport, 'run')
  assert.equal(state.mode, 'steps')
  state = run(state, { type: 'sessionType', sessionType: 'rodaje' })
  assert.equal(sessionName(state), 'Rodaje 45 min')
  const { prepared, issues } = prepareEditorState(state)
  assert.deepEqual(issues, [])
  assert.ok(prepared)
  const view = editorView(state, prepared)
  assert.equal(view.metricsText, '45 min')
  assert.equal(totalsLine(view), '45 min')
})

test('cambiar de tipo sustituye el esqueleto sin tocar y deja el que se ha cambiado', () => {
  let state = run(createEditorState({ makeId: ids() }), { type: 'sessionType', sessionType: 'series' })
  assert.equal(sessionName(state), 'Series 6 × 1 km')
  assert.ok(isPristinePreset(state))
  state = run(state, { type: 'sessionType', sessionType: 'tempo' })
  assert.equal(state.presetKey, 'run_tempo')
  assert.equal(sessionName(state), 'Tempo 20 min')
  const step = state.sections[1].items[0]
  state = run(state, { type: 'update', id: step.id, patch: { duration: { type: 'time', value: 1500 } } })
  assert.equal(isPristinePreset(state), false)
  const before = state.sections
  state = run(state, { type: 'sessionType', sessionType: 'fartlek' })
  assert.equal(state.sessionType, 'fartlek')
  assert.equal(state.sections, before, 'si ya se ha tocado, solo cambia la etiqueta')
  assert.equal(sessionName(state), 'Fartlek 25 min')
  state = run(state, { type: 'name', name: 'Mi tempo' })
  assert.equal(sessionName(state), 'Mi tempo')
})

test('cada fichero se abre, se prepara y el atleta lo ve igual que antes', () => {
  for (const { key, file, row } of FIXTURES) {
    const state = createEditorState({ initial: row, makeId: ids() })
    const { prepared, issues } = prepareEditorState(state, { previous: row })
    if (key.startsWith('strava-')) {
      // Sesiones de Strava vacías: no hay nada que guardar hasta que se añade un paso
      assert.equal(state.origin, 'empty', key)
      continue
    }
    assert.deepEqual(issues, [], `${file} ${key}`)
    const before = cardioViewToText(athleteView(row))
    const preview = editorView(state, prepared, { id: row.id, date: row.scheduled_date })
    assert.equal(cardioViewToText(preview), before, `${file} ${key}: la vista previa cambia lo que ve el atleta`)
    if (state.mode === 'steps') {
      // Indicaciones (ya sin resúmenes automáticos) y notas pasan tal cual
      assert.equal(state.description, preview.message ?? '', key)
    }
    assert.equal(state.coachNotes, preview.notes ?? '', key)
  }
})

test('la vista previa es la misma que la ficha del atleta de la fila guardada, y al reabrir se ve igual', () => {
  for (const { key, row } of FIXTURES.filter((fixture) => !fixture.key.startsWith('strava-'))) {
    const state = createEditorState({ initial: row, context: CONTEXT, makeId: ids() })
    const { prepared, draft } = prepareEditorState(state, { previous: row })
    assert.ok(prepared, key)
    const payload = editorPayload(state, draft)
    const saved = savedRow(state, payload, row)
    const preview = editorView(state, prepared, { id: row.id, date: row.scheduled_date })
    assert.deepEqual(preview, athleteView(saved), `${key}: la vista previa no es la ficha del atleta`)
    const again = createEditorState({ initial: saved, context: CONTEXT, makeId: ids() })
    assert.equal(again.mode, state.mode, key)
    assert.deepEqual(again.sections.map((section) => section.id), state.sections.map((section) => section.id), key)
    const reprepared = prepareEditorState(again, { previous: saved })
    assert.ok(reprepared.prepared, key)
    assert.deepEqual(editorView(again, reprepared.prepared, { id: row.id, date: row.scheduled_date }), preview, `${key}: al reabrir cambia`)
    if (state.mode === 'steps') assert.deepEqual(reprepared.prepared.columns.structure, saved.structure, `${key}: guardar dos veces cambia el JSON`)
  }
})

test('una fila v1 con indicación real la conserva y las descripciones unidas no pasan a indicaciones', () => {
  const real = FIXTURES.find((fixture) => fixture.file === 'v1-rows.json' && fixture.key === 'umbral-3x3').row
  assert.match(createEditorState({ initial: real }).description, /^Sesión clave/)
  const joined = FIXTURES.find((fixture) => fixture.key === 'series-mcp-joined').row
  assert.equal(createEditorState({ initial: joined }).description, '')
  const summary = FIXTURES.find((fixture) => fixture.key === 'series-resumen-web').row
  assert.equal(createEditorState({ initial: summary }).description, '')
})

test('umbral v1 con 13 km a mano: el previsto se mantiene y el editor lo marca', () => {
  const row = FIXTURES.find((fixture) => fixture.file === 'v1-rows.json' && fixture.key === 'umbral-3x3').row
  const state = createEditorState({ initial: row, makeId: ids() })
  assert.equal(state.declared.distance_m, 13000)
  const { prepared } = prepareEditorState(state, { previous: row })
  const view = editorView(state, prepared)
  assert.equal(view.metricsText, '≈ 13 km · ≈ 1 h 10 min')
  assert.equal(totalsLine(view), '≈ 13 km (previsto) · ≈ 1 h 10 min')
  assert.equal(prepared.columns.target_distance_km, 13)
  const lines = explainTotals(view, prepared.warnings)
  assert.ok(lines.some((line) => line.includes('se muestra la distancia que has previsto')), lines.join('\n'))
  for (const line of lines) assert.doesNotMatch(line, /parcial|contabiliz|estructurad/i)
})

test('el total previsto solo se ofrece en lo que no sale exacto', () => {
  let state = run(createEditorState({ makeId: ids() }), { type: 'sessionType', sessionType: 'rodaje' })
  assert.deepEqual(declarableTotals(state), { distance: true, duration: false })
  state = run(state, { type: 'declared', distance_m: 8000, duration_s: 9000 })
  const { prepared, draft } = prepareEditorState(state)
  assert.deepEqual(draft.structure.declared, { distance_m: 8000, duration_s: null }, 'un tiempo exacto no admite previsto')
  assert.equal(totalsLine(editorView(state, prepared)), '≈ 8 km (previsto) · 45 min')
  assert.equal(prepared.columns.target_distance_km, 8)
  assert.equal(prepared.columns.target_duration_min, 45)
})

test('pasos y repeticiones: añadir, duplicar, mover, meter y sacar, con dos niveles como mucho', () => {
  let state = run(createEditorState({ makeId: ids() }), { type: 'sessionType', sessionType: 'series' })
  const main = state.sections.find((section) => section.kind === 'main')
  const repeat = main.items[0]
  state = run(state, { type: 'addRepeat', ownerId: repeat.id })
  const nested = locateNode(state.sections, state.sections[1].items[0].items[2].id)
  assert.equal(nested.node.type, 'repeat')
  assert.equal(nested.depth, 1)
  // Dentro de una repetición anidada no cabe otra
  const inner = nested.node
  const before = state
  state = run(state, { type: 'addRepeat', ownerId: inner.id })
  assert.equal(state, before)
  assert.equal(canWrapNode(state.sections, inner.items[0].id), false)
  // Duplicar da ids nuevos
  state = run(state, { type: 'duplicate', id: inner.id })
  const copies = state.sections[1].items[0].items.filter((item) => item.type === 'repeat')
  assert.equal(copies.length, 2)
  assert.notEqual(copies[0].id, copies[1].id)
  assert.notEqual(copies[0].items[0].id, copies[1].items[0].id)
  // Mover y sacar
  const work = repeat.items[0]
  state = run(state, { type: 'move', id: work.id, delta: 1 })
  assert.equal(state.sections[1].items[0].items[1].id, work.id)
  state = run(state, { type: 'unwrap', id: work.id })
  assert.equal(state.sections[1].items[1].id, work.id, 'el paso sale detrás de la repetición')
  state = run(state, { type: 'wrap', id: work.id })
  assert.equal(state.sections[1].items[1].type, 'repeat')
  assert.equal(state.sections[1].items[1].items[0].id, work.id)
  // Deshacer una repetición deja sus pasos en su sitio
  const wrapper = state.sections[1].items[1]
  state = run(state, { type: 'unwrap', id: wrapper.id })
  assert.equal(state.sections[1].items[1].id, work.id)
  // Las filas que no cambian conservan su identidad (filas memorizadas)
  const warm = state.sections[0]
  const after = run(state, { type: 'update', id: work.id, patch: { notes: 'progresivo' } })
  assert.equal(after.sections[0], warm)
  assert.equal(prepareEditorState(after).issues.length, 0)
})

test('bloques: calentamiento primero, vuelta a la calma al final y otra parte principal con nombre', () => {
  let state = run(createEditorState({ makeId: ids() }), { type: 'sessionType', sessionType: 'rodaje' })
  state = run(state, { type: 'addSection', kind: 'cooldown' }, { type: 'addSection', kind: 'warmup' }, { type: 'addSection', kind: 'main' })
  assert.deepEqual(state.sections.map((section) => section.kind), ['warmup', 'main', 'main', 'cooldown'])
  assert.deepEqual(state.sections.filter((section) => section.kind === 'main').map((section) => section.title), ['Bloque A', 'Bloque B'])
  const before = state
  assert.equal(run(state, { type: 'addSection', kind: 'warmup' }), before, 'solo un calentamiento')
  const { prepared, issues } = prepareEditorState(state)
  assert.deepEqual(issues, [])
  assert.deepEqual(editorView(state, prepared).sections.map((section) => section.title), ['Calentamiento', 'Bloque A', 'Bloque B', 'Vuelta a la calma'])
})

test('natación 10 × 100 con salida cada 1:45 y descansos en segundos', () => {
  let state = createEditorState({ makeId: ids() })
  state = run(state, { type: 'sport', sport: 'swim' }, { type: 'sessionType', sessionType: 'series' })
  assert.equal(state.poolLength, 25)
  const repeat = state.sections.find((section) => section.kind === 'main').items[0]
  state = run(state, { type: 'update', id: repeat.id, patch: { interval_s: 105 } })
  const { prepared } = prepareEditorState(state)
  const view = editorView(state, prepared)
  const text = cardioViewToText(view)
  assert.match(text, /10 veces, salida cada 1:45:/)
  assert.doesNotMatch(text, /0[.,]3 min|km/)
  // Repetición nueva en natación: 100 m + descanso 20 s
  state = run(state, { type: 'addRepeat', ownerId: state.sections.find((section) => section.kind === 'main').id })
  const added = state.sections.find((section) => section.kind === 'main').items[1]
  assert.deepEqual(added.items.map((item) => [item.type, item.duration]), [['active', { type: 'distance', value: 100 }], ['rest', { type: 'time', value: 20 }]])
  assert.match(cardioViewToText(editorView(state, prepareEditorState(state).prepared)), /Descanso 20 s/)
  state = run(state, { type: 'pool', poolLength: 50 }, { type: 'update', id: added.items[0].id, patch: { duration: { type: 'distance', value: 75 } } })
  const warned = prepareEditorState(state)
  assert.ok(warned.prepared.warnings.some((warning) => warning.includes('múltiplo del largo de la piscina (50 m)')))
})

test('cambiar de modo avisa con texto de los pasos y vuelve con los mismos pasos', () => {
  let state = run(createEditorState({ makeId: ids() }), { type: 'sessionType', sessionType: 'series' }, { type: 'field', field: 'description', value: 'Controla la primera.' })
  const steps = state.sections
  state = run(state, { type: 'mode', mode: 'text' })
  assert.equal(state.mode, 'text')
  assert.match(state.freeText, /Calentamiento · 15 min/)
  assert.match(state.freeText, /6 veces:/)
  assert.match(state.freeText, /Controla la primera\.$/)
  const text = prepareEditorState(state)
  assert.equal(text.prepared.source, 'text')
  assert.equal(text.draft.structure.mode, 'free_text')
  state = run(state, { type: 'mode', mode: 'steps' })
  assert.equal(state.sections, steps, 'vuelven los pasos que había en memoria')
  assert.match(state.previousText, /6 veces:/)
  assert.equal(prepareEditorState(state).draft.structure.sections, steps)
})

test('texto libre: entrenamiento obligatorio, distancia con coma y el nombre de «Otro» obligatorio', () => {
  let state = run(createEditorState({ makeId: ids(), lastMode: 'text' }))
  assert.equal(state.mode, 'text')
  assert.deepEqual(prepareEditorState(state).issues.map((item) => item.message), ['Escribe el entrenamiento.'])
  state = run(state, { type: 'field', field: 'freeText', value: '45 min suaves + 6 rectas' }, { type: 'field', field: 'textDistance', value: '8,5' })
  const { prepared, draft } = prepareEditorState(state)
  assert.equal(prepared.columns.target_distance_km, 8.5)
  assert.deepEqual(editorPayload(state, draft).declared, { distance_m: 8500, duration_s: null })
  state = run(state, { type: 'sport', sport: 'other' })
  assert.equal(suggestedName(state), '')
  assert.deepEqual(prepareEditorState(state).issues.map((item) => item.path), ['name'])
  state = run(state, { type: 'name', name: 'Pádel' })
  const other = prepareEditorState(state)
  assert.equal(other.prepared.columns.activity_type, 'Pádel')
  assert.equal(editorView(state, other.prepared).category.label, 'Pádel')
})

test('los errores van con el paso que los causa', () => {
  let state = run(createEditorState({ makeId: ids() }), { type: 'sessionType', sessionType: 'series' })
  const work = state.sections[1].items[0].items[0]
  state = run(state, { type: 'update', id: work.id, patch: { duration: { type: 'distance' } } })
  const { prepared, issues } = prepareEditorState(state)
  assert.equal(prepared, null)
  const byId = issuesById(issues)
  assert.deepEqual(byId.get(work.id), ['Este paso necesita cuánto dura: distancia, tiempo o libre.'])
  // Aun así hay vista previa con lo que hay
  assert.equal(editorView(state, null).sections.length, 3)
  const rest = run(state, { type: 'update', id: work.id, patch: { type: 'rest', duration: { type: 'distance', value: 400 } } })
  assert.deepEqual(rest.sections[1].items[0].items[0].duration, { type: 'time', value: 60 }, 'un descanso parado pasa a tiempo')
  assert.equal(rest.sections[1].items[0].items[0].targets, undefined, 'un descanso parado no lleva objetivos')
  const badPace = run(state, { type: 'update', id: work.id, patch: { duration: { type: 'distance', value: 1000 }, targets: [{ type: 'pace', min: '4:2', per_m: 1000 }] } })
  assert.match(issuesById(prepareEditorState(badPace).issues).get(work.id)[0], /m:ss/)
})

test('plantillas y esqueletos de «Empezar desde…» cargan pasos con ids nuevos', () => {
  const template = { id: 'tpl-1', name: 'Umbral', structure: FIXTURES.find((fixture) => fixture.file === 'v2-examples.json' && fixture.key === 'umbral-3x3').row.structure }
  let state = run(createEditorState({ makeId: ids() }), { type: 'loadTemplate', template })
  assert.equal(state.sessionType, 'series')
  assert.equal(state.declared.distance_m, 13000)
  assert.ok(state.sections.every((section) => !['sec-wu', 'sec-main', 'sec-cd'].includes(section.id)))
  assert.match(state.description, /^Sesión clave/)
  state = run(state, { type: 'loadPreset', key: 'bike_series' })
  assert.equal(state.sport, 'bike')
  assert.equal(sessionName(state), 'Series 5 × 5 min')
  assert.equal(prepareEditorState(state).issues.length, 0)
})

test('las indicaciones que repiten los pasos se señalan sin bloquear', () => {
  assert.equal(descriptionRepeatsSteps('Calentamiento 15 min, series y vuelta a la calma'), true)
  assert.equal(descriptionRepeatsSteps('Controla el pulso.'), false)
  let state = run(createEditorState({ makeId: ids() }), { type: 'sessionType', sessionType: 'rodaje' })
  state = run(state, { type: 'field', field: 'description', value: 'Calentamiento suave y vuelta a la calma andando.' })
  assert.ok(prepareEditorState(state).prepared)
})

test('el borrador guarda una vez y se vuelve a preparar igual (lo que hará el servidor)', () => {
  const row = FIXTURES.find((fixture) => fixture.file === 'v2-examples.json' && fixture.key === 'series-2x5x400').row
  const state = createEditorState({ initial: row, context: CONTEXT, makeId: ids() })
  const { prepared, draft } = prepareEditorState(state, { previous: row })
  const row2 = previewRow(state, prepared, { id: row.id, date: row.scheduled_date })
  const payload = editorPayload(state, draft)
  assert.equal(payload.expectedUpdatedAt, row.updated_at ?? null)
  assert.equal(payload.name, row.name)
  assert.deepEqual(prepareCardioPlan(payload.draft, { previous: row, context: CONTEXT }).columns, prepared.columns)
  assert.equal(row2.target_duration_min, prepared.columns.target_duration_min)
})

// --- Híbrido y Hyrox (entrega 4.2) ------------------------------------------

// Catálogo de prueba, con ids inventados (solo lectura: nunca se escribe en él)
const CATALOG = buildStationCatalog([
  { id: 'cat-skierg', name: 'SkiErg' },
  { id: 'cat-remo', name: 'Remoergómetro', aliases: ['remo ergometro', 'rower'] },
  { id: 'cat-empuje', name: 'Empuje de trineo' },
  { id: 'cat-arrastre', name: 'Arrastre de trineo' },
  { id: 'cat-granjero', name: 'Paseo del granjero', aliases: ['farmers walk'] },
  { id: 'cat-sentadilla', name: 'Sentadilla trasera' },
])

function stationsOf(sections) {
  const out = []
  const visit = (items) => items.forEach((item) => (item.type === 'repeat' ? visit(item.items) : item.type === 'station' && out.push(item)))
  sections.forEach((section) => visit(section.items))
  return out
}

function hyroxState(extra = {}) {
  return run(createEditorState({ makeId: ids(), catalog: CATALOG, ...extra }), { type: 'sport', sport: 'hybrid' }, { type: 'sessionType', sessionType: 'simulacion' })
}

test('Híbrido se ofrece al crear y su simulación carga 16 pasos con las cargas de Open mujer', () => {
  assert.equal(HYBRID_EDITOR_READY, true)
  assert.deepEqual(editorSports('run'), ['run', 'bike', 'swim', 'hybrid', 'other'])
  const state = hyroxState()
  assert.deepEqual(state.hyrox, { division: 'open', category: 'women', half: 'first' })
  assert.equal(sessionName(state), 'Simulación Hyrox (Open)')
  const main = state.sections.find((section) => section.kind === 'main')
  assert.equal(main.items.length, 16)
  const stations = stationsOf(state.sections)
  assert.deepEqual(stations.map((station) => station.exercise.name), [
    'SkiErg', 'Empuje de trineo', 'Arrastre de trineo', 'Burpees con salto largo', 'Remoergómetro', 'Paseo del granjero', 'Zancadas con saco', 'Wall balls',
  ])
  assert.deepEqual(stations.map((station) => station.load ?? null), [null, { kg: 102 }, { kg: 78 }, null, null, { kg: 16, count: 2 }, { kg: 10 }, { kg: 4 }])
  assert.equal(stations[7].height_m, 2.7)
  // Enlazadas con el catálogo las que existen; las otras se quedan con el nombre libre
  assert.deepEqual(stations.map((station) => station.exercise.catalog_id), ['cat-skierg', 'cat-empuje', 'cat-arrastre', null, 'cat-remo', 'cat-granjero', null, null])
  assert.ok(isPristinePreset(state))
  const { prepared, issues } = prepareEditorState(state)
  assert.deepEqual(issues, [])
  const view = editorView(state, prepared)
  assert.equal(totalsLine(view), '8 km de carrera + 8 estaciones')
  assert.equal(prepared.columns.target_distance_km, null)
  assert.equal(prepared.columns.target_duration_min, null)
  const text = cardioViewToText(view)
  assert.match(text, /Wall balls · 100 rep · 4 kg a 2,7 m/)
  assert.match(text, /Paseo del granjero · 200 m · 2 × 16 kg/)
  assert.doesNotMatch(text, /SkiErg · 1 km|\d+,\d+ km/)
})

test('división y categoría: el esqueleto sin tocar se rehace y el tocado solo cambia las cargas', () => {
  let state = run(hyroxState(), { type: 'hyrox', patch: { division: 'pro' } })
  assert.equal(sessionName(state), 'Simulación Hyrox (Pro)')
  assert.deepEqual(stationsOf(state.sections)[1].load, { kg: 152 })
  assert.ok(isPristinePreset(state))
  // Toca un paso y cambia a Pro hombre: se conservan pasos e ids, solo cambian las cargas
  const main = state.sections.find((section) => section.kind === 'main')
  state = run(state, { type: 'update', id: main.items[0].id, patch: { notes: 'Primer km sin pasarse' } })
  const before = state.sections.find((section) => section.kind === 'main').items.map((item) => item.id)
  state = run(state, { type: 'hyrox', patch: { category: 'men' } })
  const after = state.sections.find((section) => section.kind === 'main')
  assert.deepEqual(after.items.map((item) => item.id), before)
  assert.equal(after.items[0].notes, 'Primer km sin pasarse')
  const stations = stationsOf(state.sections)
  assert.deepEqual(stations.map((station) => station.load?.kg ?? null), [null, 202, 153, null, null, 32, 30, 9])
  assert.equal(stations[7].height_m, 3)
  // Mixto pasa a Dobles con cargas de Open hombre y la nota de dobles en el bloque
  state = run(state, { type: 'hyrox', patch: { category: 'mixed' } })
  assert.deepEqual(state.hyrox, { division: 'doubles', category: 'mixed', half: 'first' })
  assert.equal(stationsOf(state.sections)[1].load.kg, 152)
  assert.match(state.sections.find((section) => section.kind === 'main').notes, /En dobles/)
  // Salir de Dobles con Mixto pasa a Hombre y quita la nota de dobles
  state = run(state, { type: 'hyrox', patch: { division: 'open' } })
  assert.deepEqual(state.hyrox, { division: 'open', category: 'men', half: 'first' })
  assert.equal(state.sections.find((section) => section.kind === 'main').notes, undefined)
  assert.deepEqual(nextHyroxChoice(null, { division: 'pro', category: 'mixed' }), { division: 'doubles', category: 'mixed', half: 'first' })
})

test('media simulación: la otra mitad se rehace sin tocar y, con pasos tocados, solo si se confirma', () => {
  let state = run(hyroxState(), { type: 'loadPreset', key: 'hyrox_half' })
  assert.equal(sessionName(state), 'Media simulación Hyrox (Open)')
  assert.deepEqual(stationsOf(state.sections).map((station) => station.exercise.name), ['SkiErg', 'Empuje de trineo', 'Arrastre de trineo', 'Burpees con salto largo'])
  state = run(state, { type: 'hyrox', patch: { half: 'second' } })
  assert.deepEqual(stationsOf(state.sections).map((station) => station.exercise.name), ['Remoergómetro', 'Paseo del granjero', 'Zancadas con saco', 'Wall balls'])
  const main = state.sections.find((section) => section.kind === 'main')
  state = run(state, { type: 'update', id: main.items[0].id, patch: { notes: 'x' } })
  assert.equal(run(state, { type: 'hyrox', patch: { half: 'first' } }), state)
  state = run(state, { type: 'hyrox', patch: { half: 'first' }, replace: true })
  assert.equal(stationsOf(state.sections)[0].exercise.name, 'SkiErg')
})

test('EMOM alternando, EMOM con todo en el minuto y AMRAP dan su tiempo exacto', () => {
  let state = run(createEditorState({ makeId: ids(), catalog: CATALOG }), { type: 'sport', sport: 'hybrid' }, { type: 'loadPreset', key: 'hybrid_emom' })
  assert.equal(state.sessionType, 'circuito')
  assert.equal(sessionName(state), 'EMOM 12 min')
  let result = prepareEditorState(state)
  assert.deepEqual(result.issues, [])
  let view = editorView(state, result.prepared)
  assert.equal(totalsLine(view), '3 estaciones · 25 min')
  assert.match(cardioViewToText(view), /EMOM 12 min · un ejercicio por minuto:/)
  const emom = state.sections.find((section) => section.kind === 'main').items[0]
  state = run(state, { type: 'update', id: emom.id, patch: { interval_scope: 'round' } })
  result = prepareEditorState(state)
  view = editorView(state, result.prepared)
  assert.equal(sessionName(state), 'EMOM 6 min')
  assert.equal(totalsLine(view), '3 estaciones · 19 min')
  assert.match(cardioViewToText(view), /EMOM 6 min · cada minuto:/)
  // En un EMOM no se puede meter una repetición
  assert.equal(canWrapNode(state.sections, emom.items[0].id), false)

  state = run(state, { type: 'loadPreset', key: 'hybrid_amrap' })
  result = prepareEditorState(state)
  view = editorView(state, result.prepared)
  assert.equal(sessionName(state), 'AMRAP 20 min')
  assert.match(cardioViewToText(view), /AMRAP 20 min · máximo de rondas:/)
  assert.equal(view.totals.duration.text, '35 min')
  // Un AMRAP sin tiempo límite no se guarda
  const amrap = state.sections.find((section) => section.kind === 'main').items[0]
  const broken = run(state, { type: 'update', id: amrap.id, patch: { time_cap_s: undefined } })
  assert.ok(prepareEditorState(broken).issues.some((item) => item.id === amrap.id))
})

test('estaciones: buscador del catálogo por nombre o alias, nombre libre y estación sin ejercicio', () => {
  assert.deepEqual(searchStationExercises(CATALOG, 'rower'), [{ name: 'Remoergómetro', catalog_id: 'cat-remo' }])
  assert.equal(searchStationExercises(CATALOG, 'trineo').length, 2)
  assert.deepEqual(searchStationExercises(CATALOG, 'wall'), [{ name: 'Wall balls', catalog_id: null }])
  assert.equal(searchStationExercises(CATALOG, '').length, 6)
  assert.equal(searchStationExercises(null, '')[0].name, STATION_SUGGESTIONS[0])
  assert.deepEqual(matchCatalogExercise(CATALOG, 'FARMERS  walk'), { id: 'cat-granjero', name: 'Paseo del granjero' })
  assert.equal(matchCatalogExercise(CATALOG, 'Burpees'), null)
  assert.ok(isWallBall('Wall balls') && isWallBall('wallball') && !isWallBall('Burpees'))
  // Sin nombre no se guarda; con nombre libre sí
  let state = run(createEditorState({ makeId: ids() }), { type: 'sport', sport: 'hybrid' }, { type: 'sessionType', sessionType: 'tecnica_estaciones' })
  assert.equal(sessionName(state), 'Técnica de estaciones')
  const station = stationsOf(state.sections)[0]
  assert.equal(prepareEditorState(state).issues[0].message, 'Escribe qué ejercicio es la estación.')
  state = run(state, { type: 'update', id: station.id, patch: { exercise: { name: 'Thrusters', catalog_id: null }, load: { kg: 20 } } })
  const { prepared, issues } = prepareEditorState(state)
  assert.deepEqual(issues, [])
  assert.match(cardioViewToText(editorView(state, prepared)), /Thrusters · 10 rep · 20 kg/)
  // El catálogo que llega después enlaza las estaciones que se llaman igual, sin tocar lo demás
  const sections = [{ id: 's', kind: 'main', items: [{ id: 'a', type: 'station', exercise: { name: 'skierg', catalog_id: null }, duration: { type: 'distance', value: 500 } }] }]
  assert.equal(linkStations(sections, CATALOG)[0].items[0].exercise.catalog_id, 'cat-skierg')
  assert.equal(linkStations(sections, buildStationCatalog([])), sections)
  let fresh = run(createEditorState({ makeId: ids() }), { type: 'sport', sport: 'hybrid' }, { type: 'sessionType', sessionType: 'simulacion' })
  assert.equal(stationsOf(fresh.sections)[0].exercise.catalog_id, null)
  fresh = run(fresh, { type: 'catalog', catalog: CATALOG })
  assert.equal(stationsOf(fresh.sections)[0].exercise.catalog_id, 'cat-skierg')
  assert.ok(isPristinePreset(fresh), 'enlazar no cuenta como tocar el esqueleto')
  assert.deepEqual(applyHyroxLoads(fresh.sections, { division: 'open', category: 'women' }), fresh.sections)
})

test('una simulación guardada se reabre igual y se vuelve a preparar con el mismo JSON', () => {
  const state = run(hyroxState(), { type: 'field', field: 'description', value: 'Ritmo constante.' })
  const result = prepareEditorState(state)
  const payload = editorPayload(state, result.draft)
  const row = savedRow(state, payload, null)
  const reopened = createEditorState({ initial: cardioPlanInput(row), makeId: ids() })
  assert.equal(reopened.sport, 'hybrid')
  assert.equal(reopened.sessionType, 'simulacion')
  assert.deepEqual(stationsOf(reopened.sections), stationsOf(state.sections))
  const again = prepareEditorState(reopened, { previous: row })
  assert.deepEqual(again.prepared.columns.structure, row.structure)
  assert.deepEqual(athleteView(row), editorView(reopened, again.prepared, { id: row.id ?? null }))
})
