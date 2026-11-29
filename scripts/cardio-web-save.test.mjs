// Guardado desde la web (diseño §9, WP5 5C): lo que hacen las acciones de
// servidor con lo que devuelve el editor por pasos, sin Supabase.
// - Una sesión creada por el MCP se abre en el editor, se guarda sin cambios y
//   se ve igual en los dos lados (y conserva lo que el editor no conoce).
// - Las plantillas de cardio se guardan en v2 y se aplican con el mismo editor.
// - Los generadores de IA usan las claves de la taxonomía.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

import { createEditorState, editorPayload, editorReducer, prepareEditorState } from '../src/components/coach/cardio-editor/editor-state.js'
import { cardioPlanInput, isCardioPlanV2 } from '../src/lib/cardio/plan-model.js'
import { prepareCardioPlan } from '../src/lib/cardio/plan-write.js'
import { buildCardioSessionView } from '../src/lib/cardio/session-view.js'
import { cardioAIStorage, cardioAITypeKey, cardioAITypeKeys, cardioAITypeLabel } from '../src/lib/cardio/ai-types.js'

const load = (name) => Object.fromEntries(JSON.parse(fs.readFileSync(new URL(`./fixtures/cardio/${name}.json`, import.meta.url), 'utf8')).map(({ key, row }) => [key, row]))
const v1 = load('v1-rows')
const v2 = load('v2-examples')

let counter = 0
const makeId = (prefix) => `${prefix}-t${++counter}`

/** Lo que hace la web: abrir la fila en el editor, guardar sin cambios y escribir lo que prepara el servidor. */
function editAndSave(row) {
  const input = cardioPlanInput(row)
  const state = createEditorState({ initial: input, makeId })
  const { draft, issues } = prepareEditorState(state, { previous: input })
  assert.deepEqual(issues, [], `${row.name}: el editor no deja guardar`)
  const payload = editorPayload(state, draft)
  // Servidor: misma función, fusión por id con lo guardado y el contexto de la fila
  const prepared = prepareCardioPlan(payload.draft, { previous: input })
  const notes = payload.draft.coachNotes || null
  return { payload, saved: { ...input, name: payload.name, ...prepared.columns, coach_notes: notes, notes } }
}

const athleteView = (row) => buildCardioSessionView(cardioPlanInput(row, { audience: 'athlete' }))
const coachView = (row) => buildCardioSessionView(cardioPlanInput(row, { audience: 'coach' }))
const comparable = (view) => ({ ...view, estimate: null })

test('una sesión del MCP se edita en la web y da lo mismo en los dos lados', () => {
  for (const key of ['umbral-3x3', 'series-2x5x400', 'rodaje-45', 'hyrox-simulacion', 'emom-estaciones']) {
    const row = v2[key]
    const { payload, saved } = editAndSave(row)
    assert.equal(payload.expectedUpdatedAt, row.updated_at, `${key}: el editor recuerda cuándo se abrió`)
    assert.ok(isCardioPlanV2(saved.structure), `${key}: sigue por pasos`)
    assert.deepEqual(comparable(athleteView(saved)), comparable(athleteView(row)), `${key}: el atleta ve lo mismo`)
    assert.deepEqual(athleteView(saved), coachView(saved), `${key}: coach y atleta ven lo mismo`)
    // Una segunda vuelta deja el mismo JSON
    const again = editAndSave(saved).saved
    assert.deepEqual(again.structure, saved.structure, `${key}: guardar dos veces cambia el plan`)
  }
})

test('al editar se conservan las claves que el editor no conoce (aiPlan) y las notas', () => {
  const row = { ...v2['rodaje-45'], coach_notes: 'Hidrátate', structure: { ...v2['rodaje-45'].structure, aiPlan: { id: 'bloque', weekIndex: 3 } } }
  row.planned_structure = row.structure
  const { saved } = editAndSave(row)
  assert.deepEqual(saved.structure.aiPlan, { id: 'bloque', weekIndex: 3 })
  assert.equal(saved.coach_notes, 'Hidrátate')
  assert.equal(saved.structure.notes, 'Hidrátate')
  // El atleta nunca recibe aiPlan
  assert.equal(cardioPlanInput(saved, { audience: 'athlete' }).structure.aiPlan, undefined)
})

test('una sesión antigua por bloques pasa a pasos con la misma vista y sin perder la indicación', () => {
  const row = v1['umbral-3x3']
  const { saved } = editAndSave(row)
  assert.ok(isCardioPlanV2(saved.structure))
  assert.equal(saved.description, row.description)
  assert.equal(athleteView(saved).message, row.description)
  assert.deepEqual(athleteView(saved).sections.map((section) => section.title), athleteView(row).sections.map((section) => section.title))
})

test('las plantillas de cardio se guardan en v2 sin contexto y se aplican con el editor', () => {
  // Crear: el editor de plantillas con el esqueleto de series; se prepara sin umbrales de nadie
  let state = createEditorState({ initial: null, variant: 'template', makeId, sport: 'run' })
  state = editorReducer(state, { type: 'sessionType', sessionType: 'series' })
  const created = prepareEditorState(state)
  assert.deepEqual(created.issues, [])
  const structure = prepareCardioPlan(created.draft, { context: null }).columns.structure
  assert.ok(isCardioPlanV2(structure))
  assert.equal(structure.context, undefined)
  // Aplicar: «Empezar desde…» la carga en una sesión nueva y se ve igual
  const template = { id: 'plantilla', name: 'Series 6 × 1 km', structure }
  let session = createEditorState({ initial: null, makeId, sport: 'run' })
  session = editorReducer(session, { type: 'loadTemplate', template })
  const applied = prepareEditorState(session)
  assert.deepEqual(applied.issues, [])
  const columns = prepareCardioPlan(applied.draft, { context: null }).columns
  const sectionsText = (row) => buildCardioSessionView(cardioPlanInput(row)).sections.map((section) => [section.title, section.rows.length])
  assert.deepEqual(sectionsText({ name: template.name, ...columns }), sectionsText({ name: template.name, structure, planned_structure: structure }))
})

test('los generadores de IA usan los deportes y tipos de la taxonomía', () => {
  const keys = cardioAITypeKeys({ hybrid: false })
  assert.ok(keys.includes('run/series') && keys.includes('bike/series') && keys.includes('swim/tecnica') && keys.includes('other'))
  assert.ok(!keys.some((key) => key.startsWith('hybrid')))
  // Claves antiguas que todavía puede devolver la IA
  assert.equal(cardioAITypeKey('rodaje'), 'run/rodaje')
  assert.equal(cardioAITypeKey('bike'), 'bike')
  assert.equal(cardioAITypeKey('hybrid/simulacion'), 'hybrid/simulacion')
  assert.equal(cardioAITypeLabel('swim/series'), 'Series · Natación')
  // Híbrido y Otro ya no se guardan como carrera
  assert.equal(cardioAIStorage('hybrid').activity_type, 'Híbrido')
  assert.equal(cardioAIStorage('other', { customName: 'Pádel' }).activity_type, 'Pádel')
  assert.equal(cardioAIStorage('bike/series').structure.sessionType, 'series')
})
