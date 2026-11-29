// Editor anterior de cardio (diseño §6.2): guardar con su lógica nunca
// sustituye la indicación por el resumen y no toca las sesiones por pasos.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

import {
  LEGACY_CARDIO_TYPES,
  legacyFormDraft,
  legacyFormInitial,
  legacyQuickText,
  legacySessionName,
  legacyTypeFor,
} from '../src/components/coach/workspace/legacy-cardio-form.js'
import { cardioPlanInput } from '../src/lib/cardio/plan-model.js'
import { prepareCardioPlan } from '../src/lib/cardio/plan-write.js'
import { buildCardioSessionView } from '../src/lib/cardio/session-view.js'
import { analyzeCardioStructure, summarizeCardioStructure } from '../src/lib/cardio/structure.js'

const load = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/cardio/${name}.json`, import.meta.url), 'utf8'))
const v1 = Object.fromEntries(load('v1-rows').map(({ key, row }) => [key, row]))
const v2 = Object.fromEntries(load('v2-examples').map(({ key, row }) => [key, row]))
const text = Object.fromEntries(load('text-rows').map(({ key, row }) => [key, row]))

/** Abre la fila en el formulario antiguo, la guarda sin cambios y devuelve la fila guardada. */
function saveUnchanged(row) {
  const input = cardioPlanInput(row)
  const initial = legacyFormInitial(input)
  const totals = initial.values.mode === 'structured' ? analyzeCardioStructure({ blocks: initial.blocks }) : {}
  const draft = legacyFormDraft(initial.values, initial.blocks, { readOnly: initial.readOnly, sport: initial.sport, sessionType: initial.sessionType, totals })
  if (!draft) return { initial, draft, saved: null }
  const prepared = prepareCardioPlan(draft, { previous: input })
  const notes = draft.coachNotes || null
  const saved = { ...input, name: legacySessionName(initial.values), ...prepared.columns, coach_notes: notes, notes }
  return { initial, draft, saved }
}

const view = (row) => buildCardioSessionView(cardioPlanInput(row, { audience: 'athlete' }))

test('una sesión con indicación real la conserva al guardar con el formulario antiguo', () => {
  const row = v1['umbral-3x3']
  const { initial, saved } = saveUnchanged(row)
  assert.equal(initial.values.mode, 'structured')
  assert.equal(initial.values.description, row.description)
  assert.equal(saved.description, row.description)
  assert.equal(saved.structure.description, row.description)
  assert.equal(view(saved).message, row.description)
  // La sesión se sigue viendo igual que antes de guardar
  assert.deepEqual(view(saved).sections, view(row).sections)
  assert.equal(view(saved).metricsText, view(row).metricsText)
})

test('las descripciones de bloques unidas no se cargan como indicación y la vista las oculta tras guardar', () => {
  const row = v1['series-mcp-joined']
  const { initial, saved } = saveUnchanged(row)
  assert.equal(initial.values.description, '', 'la indicación filtrada va vacía')
  // La ruta v1 pone el resumen de siempre, que la vista reconoce
  assert.equal(saved.description, summarizeCardioStructure(saved.structure))
  assert.equal(view(saved).message, null)
  assert.equal(view(row).message, null)
})

test('el resumen antiguo de la web tampoco vuelve como indicación', () => {
  const row = v1['series-resumen-web']
  const { initial, saved } = saveUnchanged(row)
  assert.equal(initial.values.description, '')
  assert.equal(view(saved).message, null)
})

test('una sesión por pasos se abre en solo lectura y no produce nada que guardar', () => {
  for (const [key, row] of Object.entries(v2)) {
    if (row.structure?.mode === 'free_text') continue
    const { initial, draft } = saveUnchanged(row)
    assert.equal(initial.readOnly, true, key)
    assert.equal(draft, null, key)
  }
})

test('el texto libre se guarda tal cual, con sus totales y sus notas', () => {
  const row = text['texto-libre']
  const { initial, saved } = saveUnchanged(row)
  assert.equal(initial.values.mode, 'free_text')
  assert.equal(initial.values.description, row.description)
  assert.equal(initial.values.notes, 'Rectas en llano.')
  assert.equal(saved.description, row.description)
  assert.equal(saved.target_distance_km, 9)
  assert.equal(saved.target_duration_min, 50)
  assert.equal(saved.coach_notes, 'Rectas en llano.')
  assert.equal(view(saved).freeText, view(row).freeText)
})

test('las claves que no conoce el formulario (aiPlan) se conservan', () => {
  const row = { ...text['texto-libre'], structure: { ...text['texto-libre'].structure, aiPlan: { id: 'bloque-1', weekIndex: 2 } } }
  const { saved } = saveUnchanged(row)
  assert.deepEqual(saved.structure.aiPlan, { id: 'bloque-1', weekIndex: 2 })
})

test('el tipo y el deporte se leen con la taxonomía', () => {
  assert.equal(legacyTypeFor(cardioPlanInput(text['series-medias-texto'])), 'series')
  assert.equal(legacyTypeFor(cardioPlanInput(text['strava-bici-vacia'])), 'bike')
  assert.equal(legacyTypeFor(cardioPlanInput(text['hibrido-texto'])), 'hybrid')
  assert.equal(legacyTypeFor(cardioPlanInput(v1['natacion-6x100'])), 'swim')
  assert.equal(legacyTypeFor(null), 'rodaje')
  assert.ok(LEGACY_CARDIO_TYPES.some((type) => type.id === 'tirada_larga'))
  // Una natación guardada sigue siendo natación al guardarla
  const { saved } = saveUnchanged(v1['natacion-6x100'])
  assert.equal(saved.activity_type, 'Natación')
  assert.equal(saved.training_type, 'swim')
})

test('al pasar a rápido el texto lleva el resumen de los bloques y después las indicaciones', () => {
  const row = cardioPlanInput(v1['umbral-3x3'])
  const initial = legacyFormInitial(row)
  const quick = legacyQuickText(initial.blocks, initial.values.description)
  assert.ok(quick.startsWith(summarizeCardioStructure({ mode: 'structured', blocks: initial.blocks })))
  assert.ok(quick.endsWith(row.description))
  assert.equal(legacyQuickText([], 'Solo texto'), 'Solo texto')
})

test('«Otro» guarda su nombre como actividad', () => {
  const values = { mode: 'free_text', trainingType: 'other', customName: 'Pádel', description: '1 h de partido', notes: '' }
  const draft = legacyFormDraft(values, [])
  const prepared = prepareCardioPlan(draft)
  assert.equal(prepared.columns.activity_type, 'Pádel')
  assert.equal(prepared.columns.training_type, 'other')
})
