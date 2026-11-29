// Arreglos de la revisión del constructor de cardio (NXT-187): ritmo objetivo
// de la sesión, notas y totales al volver a guardar, contexto por deporte en
// el editor, cambios sin guardar, campos de tiempo del móvil, temporada y la
// regla de «≈» de la semana. Filas inventadas, sin datos de atletas.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

import { cardioPlanInput, readCardioPlan, sessionPaceLine } from '../src/lib/cardio/plan-model.js'
import { parseClockEntry } from '../src/lib/cardio/plan-format.js'
import { makesWeekApprox } from '../src/lib/cardio/plan-totals.js'
import { prepareCardioPlan } from '../src/lib/cardio/plan-write.js'
import { buildCardioSessionView, cardioViewToText } from '../src/lib/cardio/session-view.js'
import {
  createEditorState, editorContext, editorDirtyKey, editorReducer, prepareEditorState, previewRow,
} from '../src/components/coach/cardio-editor/editor-state.js'
import { legacyFormDraft, legacyFormInitial, legacyTypeFor, legacyTypeOptions } from '../src/components/coach/workspace/legacy-cardio-form.js'
import { cardioPlanOutput, editableCardioPlan, cardioDraftFromInput } from '../supabase/functions/nexttrain-mcp/cardio-plan.js'
import { seasonSessionDiscipline } from '../src/lib/season/volume.js'

const load = (name) => Object.fromEntries(JSON.parse(fs.readFileSync(new URL(`./fixtures/cardio/${name}.json`, import.meta.url), 'utf8')).map(({ key, row }) => [key, row]))
const v1 = load('v1-rows')
const text = load('text-rows')

const RUN = { zones: { hr: [135, 149, 158, 167], pace: [345, 315, 290, 270] }, easy_pace_s_per_km: 330, captured_at: '2026-11-28' }
const BIKE = { zones: { hr: [125, 140, 150, 158], power: [138, 188, 225, 263, 300] }, ftp_w: 250, captured_at: '2026-11-28' }
const SWIM = null

// --- Ritmo objetivo de la sesión (target_pace) ------------------------------

test('texto libre: el ritmo objetivo de la sesión se ve si no está ya en el texto', () => {
  const row = { ...text['texto-libre'], target_pace: '6:00' }
  const read = readCardioPlan(cardioPlanInput(row))
  assert.equal(read.freeText.split('\n').at(-1), 'Ritmo objetivo 6:00 /km')
  assert.match(cardioViewToText(buildCardioSessionView(cardioPlanInput(row))), /Ritmo objetivo 6:00 \/km/)
  // Ya escrito en el texto: no se repite
  const already = { ...text['texto-libre'], description: 'Rodaje a 6:00 el km', structure: { mode: 'free_text', description: 'Rodaje a 6:00 el km' }, target_pace: '6:00' }
  assert.equal(readCardioPlan(cardioPlanInput(already)).freeText, 'Rodaje a 6:00 el km')
  // Natación: por 100 m; un texto sin cifras va tal cual
  assert.equal(sessionPaceLine({ target_pace: '1:50' }, 'swim'), 'Ritmo objetivo 1:50 /100 m')
  assert.equal(sessionPaceLine({ target_pace: 'Por sensaciones' }, 'run'), 'Ritmo: Por sensaciones')
  assert.equal(sessionPaceLine({ target_pace: '5:30 /km' }, 'run'), 'Ritmo objetivo 5:30 /km')
})

test('bloques v1: el ritmo de la sesión va como nota del bloque principal y pasa a los pasos al guardar', () => {
  const row = { ...v1['rodaje-suave'], target_pace: '5:45' }
  const read = readCardioPlan(cardioPlanInput(row))
  const main = read.plan.sections.find((section) => section.kind === 'main') ?? read.plan.sections[0]
  assert.match(main.notes, /Ritmo objetivo 5:45 \/km/)
  assert.match(cardioViewToText(buildCardioSessionView(cardioPlanInput(row))), /5:45/)

  // Editor nuevo: abrir y guardar sin cambios lo conserva en la nota del bloque
  const state = createEditorState({ initial: cardioPlanInput(row) })
  const { prepared } = prepareEditorState(state, { previous: row })
  assert.ok(prepared)
  assert.equal(prepared.columns.target_pace, null)
  const saved = previewRow(state, prepared)
  assert.match(cardioViewToText(buildCardioSessionView(cardioPlanInput(saved))), /Ritmo objetivo 5:45 \/km/)
  // y no se duplica al volver a leer
  assert.equal(cardioViewToText(buildCardioSessionView(cardioPlanInput(saved))).match(/5:45/g).length, 1)
})

// --- Notas y totales al volver a guardar ------------------------------------

test('ruta v1 y texto: sin coachNotes en el borrador se conservan las notas guardadas', () => {
  const previous = { ...text['texto-libre'], structure: { ...text['texto-libre'].structure, notes: 'Hidratarse bien' } }
  const prepared = prepareCardioPlan({ structure: { mode: 'free_text', sport: 'run', sessionType: 'rodaje' }, description: 'Rodaje nuevo' }, { previous })
  assert.equal(prepared.columns.structure.notes, 'Hidratarse bien')
})

test('un 0 guardado en los totales es «sin dato» en el editor y en el MCP', () => {
  const row = { ...text['texto-libre'], target_distance_km: 14, target_duration_min: 0 }
  const state = createEditorState({ initial: cardioPlanInput(row) })
  assert.equal(state.textDuration, '')
  assert.equal(state.textDistance, '14')
  assert.ok(prepareEditorState(state, { previous: row }).prepared)

  const editable = editableCardioPlan(row)
  assert.equal(editable.target_duration_min, null)
  const { draft } = cardioDraftFromInput({ description: 'Rodaje con cambios' }, { existing: editable })
  assert.doesNotThrow(() => prepareCardioPlan(draft, { previous: row }))
})

test('texto libre: la distancia conserva los metros al abrir y guardar', () => {
  const row = { ...text['texto-libre'], target_distance_km: 21.097 }
  const state = createEditorState({ initial: cardioPlanInput(row) })
  assert.equal(state.textDistance, '21,097')
  assert.equal(prepareEditorState(state, { previous: row }).prepared.columns.target_distance_km, 21.097)
})

test('al pasar de pasos a texto solo se copian los totales seguros', () => {
  let state = createEditorState({ context: RUN })
  state = editorReducer(state, { type: 'sport', sport: 'run' })
  state = editorReducer(state, { type: 'sessionType', sessionType: 'rodaje' })
  const steps = state
  state = editorReducer(state, { type: 'mode', mode: 'text' })
  const view = buildCardioSessionView(previewRow(steps, prepareEditorState(steps).prepared))
  // El rodaje tiene tiempo exacto (45 min) y distancia estimada (≈ 8,2 km): la distancia no pasa
  assert.equal(view.totals.distance.status, 'estimated')
  assert.equal(view.totals.duration.status, 'exact')
  assert.equal(state.textDistance, '')
  assert.equal(state.textDuration, '45')
})

test('MCP: totals.target_* son los que cuentan, nunca la suma parcial antigua', () => {
  const row = v1['fartlek-calentamiento']
  const output = cardioPlanOutput(row)
  assert.equal(output.totals.target_distance_km, null)
  assert.equal(output.totals.target_duration_min, null)
})

test('editor anterior: no vuelve a cargar la suma parcial antigua como si la hubiera escrito el entrenador', () => {
  const initial = legacyFormInitial(cardioPlanInput(v1['fartlek-calentamiento']))
  assert.equal(initial.values.targetDistanceKm, undefined)
  assert.equal(initial.values.targetDurationMin, undefined)
  // Una fila con un total que sí es del entrenador se sigue cargando
  assert.equal(legacyFormInitial(cardioPlanInput(v1['umbral-3x3'])).values.targetDistanceKm, 13)
})

test('editor anterior: una carrera sin tipo sigue sin tipo al abrir y guardar', () => {
  const row = { id: 'fila-sin-tipo', activity_type: 'Running', training_type: null, description: 'Rodaje por sensaciones', structure: { mode: 'free_text', description: 'Rodaje por sensaciones' } }
  const input = cardioPlanInput(row)
  assert.equal(legacyTypeFor(input), 'run')
  const start = legacyFormInitial(input)
  assert.equal(legacyTypeOptions(start.values.trainingType)[0].label, 'Carrera')
  assert.equal(legacyTypeOptions('rodaje').some((type) => type.id === 'run'), false)
  const draft = legacyFormDraft(start.values, start.blocks, { sport: start.sport, sessionType: start.sessionType })
  const prepared = prepareCardioPlan(draft, { previous: row })
  assert.equal(prepared.columns.training_type, null)
  const before = buildCardioSessionView(input)
  const after = buildCardioSessionView(cardioPlanInput({ ...row, ...prepared.columns }))
  assert.equal(after.category.label, before.category.label)
})

// --- Contexto por deporte en el editor --------------------------------------

test('el editor usa siempre los umbrales del deporte elegido', () => {
  const contexts = { run: RUN, bike: BIKE, swim: SWIM, hybrid: RUN, other: null }
  let state = createEditorState({ contexts })
  assert.equal(editorContext(state), RUN)
  state = editorReducer(state, { type: 'sport', sport: 'bike' })
  assert.equal(editorContext(state), BIKE)
  state = editorReducer(state, { type: 'sessionType', sessionType: 'series' })
  // Con FTP, el esqueleto de series de bici va por potencia
  const targets = JSON.stringify(state.sections)
  assert.match(targets, /"metric":"power"|"type":"power"/)

  state = editorReducer(state, { type: 'sport', sport: 'swim' })
  assert.equal(editorContext(state), null)

  // Sin `contexts`, el guardado de la fila solo vale para su deporte
  const opened = createEditorState({ initial: cardioPlanInput(v1['umbral-3x3']), context: RUN })
  assert.equal(editorContext(opened), RUN)
  assert.equal(editorContext(editorReducer(opened, { type: 'sport', sport: 'swim' })), null)
})

test('natación nueva: la vista previa no estima con el ritmo suave de carrera', () => {
  let state = createEditorState({ contexts: { run: RUN, bike: BIKE, swim: null, hybrid: RUN, other: null } })
  state = editorReducer(state, { type: 'sport', sport: 'swim' })
  state = editorReducer(state, { type: 'sessionType', sessionType: 'series' })
  const { prepared } = prepareEditorState(state)
  const view = buildCardioSessionView(previewRow(state, prepared))
  assert.equal(prepared.columns.structure.context, undefined)
  assert.doesNotMatch(view.metricsText ?? '', /≈/)
})

// --- Cambios sin guardar ------------------------------------------------------

test('la huella de cambios: abrir no cuenta, enlazar el catálogo tampoco, editar sí', () => {
  const state = createEditorState({ initial: cardioPlanInput(v1['umbral-3x3']) })
  const start = editorDirtyKey(state)
  assert.equal(editorDirtyKey(editorReducer(state, { type: 'catalog', catalog: { exercises: [], aliases: [], entries: [], byKey: new Map() } })), start)
  const renamed = editorReducer(state, { type: 'field', field: 'description', value: 'Otra indicación' })
  assert.notEqual(editorDirtyKey(renamed), start)
})

// --- Campos de tiempo del móvil ----------------------------------------------

test('ritmos y tiempos escritos con el teclado del móvil', () => {
  assert.equal(parseClockEntry('4:24'), 264)
  assert.equal(parseClockEntry('4,24'), 264)
  assert.equal(parseClockEntry('4.24'), 264)
  assert.equal(parseClockEntry("4'24"), 264)
  assert.equal(parseClockEntry('424'), 264)
  assert.equal(parseClockEntry('1005'), 605)
  assert.equal(parseClockEntry('5'), 300)
  assert.equal(parseClockEntry('1:05:00'), 3900)
  assert.equal(parseClockEntry('470'), null)
  assert.equal(parseClockEntry('suave'), null)
  assert.equal(parseClockEntry(''), null)
})

// --- Temporada y semana -------------------------------------------------------

test('temporada: «Otro» e Híbrido no cuentan como carrera', () => {
  assert.equal(seasonSessionDiscipline(text['gimnasio-otro']), 'other')
  assert.equal(seasonSessionDiscipline({ activity_type: 'Pádel', training_type: 'other', structure: { sport: 'other' } }), 'other')
  assert.equal(seasonSessionDiscipline(text['hibrido-texto']), 'other')
  assert.equal(seasonSessionDiscipline(text['texto-libre']), 'run')
  assert.equal(seasonSessionDiscipline(text['strava-bici-vacia']), 'bike')
  assert.equal(seasonSessionDiscipline(v1['natacion-6x100']), 'swim')
})

test('«≈» de la semana: la misma regla en el entrenador y el atleta', () => {
  assert.equal(makesWeekApprox('exact'), false)
  assert.equal(makesWeekApprox('none'), false)
  assert.equal(makesWeekApprox('declared'), true)
  assert.equal(makesWeekApprox('estimated'), true)
  assert.equal(makesWeekApprox('partial'), true)
})

test('aviso de objetivos en texto: no salta con un texto suave', () => {
  const draft = {
    structure: {
      sport: 'run', sessionType: 'series',
      sections: [{ kind: 'main', items: [
        { type: 'repeat', times: 3, items: [
          { type: 'active', duration: { type: 'distance', value: 1000 }, targets: [{ type: 'text', text: 'fuerte', hint: 'pace' }] },
          { type: 'recovery', duration: { type: 'time', value: 90 }, targets: [{ type: 'text', text: 'trote suave', hint: 'pace' }] },
        ] },
      ] }],
    },
  }
  const { warnings } = prepareCardioPlan(draft)
  const notice = warnings.find((warning) => /tal cual/.test(warning)) ?? ''
  assert.match(notice, /«fuerte»/)
  assert.doesNotMatch(notice, /trote suave/)
})
