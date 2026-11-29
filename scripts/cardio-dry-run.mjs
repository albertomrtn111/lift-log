#!/usr/bin/env node
// Prueba en seco de la lectura del plan de cardio sobre un volcado de sesiones
// reales. No escribe nada: lee un JSON local, pasa cada fila por la vista y
// cuenta. Diseño docs/cardio-builder/diseno.md §5.7.
//
// Uso:
//   node scripts/cardio-dry-run.mjs /ruta/fuera/del/repo/cardio-sessions.json [--today AAAA-MM-DD]
//
// El volcado es un array de filas de cardio_sessions con, al menos, estas
// columnas (un SELECT de solo lectura): scheduled_date, name, activity_type,
// training_type, description, structure, planned_structure,
// target_distance_km, target_duration_min, target_pace, coach_notes, notes y
// source_provider. Guárdalo fuera del repositorio: lleva datos de atletas.
// La salida solo da cifras agregadas, sin textos ni ids.

import { readFileSync } from 'node:fs'

import { calculateCardioStructureTotals, resolveCardioPlanForDisplay, summarizeCardioStructure, hasRenderableCardioBlocks } from '../src/lib/cardio/structure.js'
import { cardioSessionMetrics } from '../src/lib/cardio/structure.js'
import { cardioPlanInput, findV1Blocks, readCardioPlan } from '../src/lib/cardio/plan-model.js'
import { legacyTotalsLookAutomatic } from '../src/lib/cardio/plan-totals.js'
import { formatClock, formatDistance, formatDuration } from '../src/lib/cardio/plan-format.js'
import { buildCardioSessionView, cardioNotificationLabel, cardioViewToText } from '../src/lib/cardio/session-view.js'

const args = process.argv.slice(2)
const file = args.find((arg) => !arg.startsWith('--'))
const todayIndex = args.indexOf('--today')
const today = todayIndex >= 0 ? args[todayIndex + 1] : new Date().toISOString().slice(0, 10)
if (!file) {
  console.error('Uso: node scripts/cardio-dry-run.mjs /ruta/al/volcado.json [--today AAAA-MM-DD]')
  process.exit(2)
}

const rows = JSON.parse(readFileSync(file, 'utf8'))
if (!Array.isArray(rows)) throw new Error('El volcado tiene que ser un array de filas.')

const counts = new Map()
const add = (key, future = false) => {
  const entry = counts.get(key) ?? [0, 0]
  entry[0] += 1
  if (future) entry[1] += 1
  counts.set(key, entry)
}
const DEFAULT_LABELS = /^(calentamiento|continuo|series|bloque principal|principal|vuelta a la calma|vuelta calma|enfriamiento|estaci[oó]n)$/i
const numbers = (text) => String(text ?? '').match(/\d+(?:[.,]\d+)?/g) ?? []

// Totales de antes de este cambio (calendario, temporada y /summary).
function oldMetrics(session) {
  const structure = resolveCardioPlanForDisplay(session) ?? session?.structure
  const totals = calculateCardioStructureTotals(structure)
  const positive = (value) => (Number(value) > 0 ? Number(value) : null)
  return { distanceKm: totals.distanceKm ?? positive(session?.target_distance_km), durationMin: totals.durationMin ?? positive(session?.target_duration_min) }
}

function lostData(row, view) {
  const text = cardioViewToText(view)
  const missing = []
  // Ritmo objetivo de la sesión (columna target_pace), en cualquier fuente.
  for (const number of numbers(row?.target_pace)) if (!text.includes(number)) missing.push('target_pace')
  const found = findV1Blocks(cardioPlanInput(row))
  if (!found) return missing
  const swim = view.category.sport === 'swim'
  for (const block of found.blocks) {
    for (const field of ['description', 'notes']) {
      for (const line of String(block?.[field] ?? '').split('\n').map((part) => part.trim()).filter(Boolean)) {
        if (!text.includes(line)) missing.push(field)
      }
    }
    for (const field of ['targetPace', 'targetHR', 'targetRpe', 'intensity', 'workTargetPace', 'workTargetHR', 'workTargetRpe', 'workIntensity', 'restTargetPace']) {
      const value = block?.[field]
      if (!value) continue
      if (!/\d/.test(value) && !text.includes(String(value).trim())) missing.push(field)
      for (const number of numbers(value).filter((part) => part !== '10')) if (!text.includes(number)) missing.push(field)
    }
    const label = block?.label
    if (label && !DEFAULT_LABELS.test(String(label).trim()) && !text.includes(String(label).trim())) missing.push('label')
    for (const [field, kind] of [['distance', 'km'], ['workDistance', 'km'], ['restDistance', 'km'], ['duration', 'min'], ['workDuration', 'min'], ['restDuration', 'min']]) {
      const value = Number(block?.[field])
      if (!(value > 0)) continue
      const shown = kind === 'km' ? [formatDistance(value * 1000, { sport: swim ? 'swim' : null })] : [formatDuration(value * 60), `en ${formatClock(value * 60)}`]
      if (!shown.some((part) => text.includes(part))) missing.push(field)
    }
  }
  return missing
}

let failures = 0
let lossRows = 0
let viewMismatch = 0
let kmBefore = 0
let kmAfter = 0
let changedMetrics = 0

rows.forEach((row, index) => {
  const future = String(row.scheduled_date ?? '') >= today
  try {
    const athleteView = buildCardioSessionView(cardioPlanInput(row, { audience: 'athlete' }))
    const coachView = buildCardioSessionView(cardioPlanInput(row, { audience: 'coach' }))
    if (JSON.stringify(athleteView) !== JSON.stringify(coachView)) viewMismatch += 1
    cardioViewToText(athleteView)
    cardioNotificationLabel(athleteView)
    const view = athleteView
    add(`fuente: ${view.source}`, future)
    add(`deporte: ${view.category.sport}${view.category.sessionType ? `/${view.category.sessionType}` : ''}`, future)
    add(`tarjeta con totales: ${view.metricsText ? 'sí' : 'no'}`, future)

    const input = cardioPlanInput(row)
    const read = readCardioPlan(input)
    if (read.source === 'blocks_v1') {
      const structure = input.structure && typeof input.structure === 'object' ? input.structure : {}
      const raw = (typeof structure.description === 'string' && structure.description.trim()) || (typeof input.description === 'string' ? input.description.trim() : '')
      if (!raw) add('v1 indicaciones: vacías', future)
      else if (read.message) {
        add('v1 indicaciones: se ven', future)
        if (read.message.length > 250) add('v1 indicaciones: se ven plegadas (más de 250 caracteres)', future)
      } else {
        const found = findV1Blocks(input)
        const summary = found.holders.some((holder) => hasRenderableCardioBlocks(holder) && summarizeCardioStructure(holder) === raw)
        add(`v1 indicaciones: ocultas por ${summary ? 'resumen automático del editor web' : 'descripciones de bloques unidas'}`, future)
      }
      if (legacyTotalsLookAutomatic(input)) add('v1 totales: suma parcial antigua que ya no cuenta como total', future)
      if (view.category.sessionType === 'rodaje') {
        const hard = []
        const visit = (items) => items.forEach((item) => (item.kind === 'repeat' ? visit(item.rows) : item.level >= 4 && hard.push(item)))
        view.sections.forEach((section) => visit(section.rows))
        if (hard.some((item) => item.tone !== 'zone')) add('rodaje v1 pintado como trabajo duro sin zona escrita', future)
      }
    }

    const missing = lostData(row, view)
    if (missing.length) {
      lossRows += 1
      console.error(`fila ${index}: datos que no aparecen en la vista: ${[...new Set(missing)].join(', ')}`)
    }
    if (String(row.target_pace ?? '').trim()) add(`ritmo objetivo de la sesión: ${read.source}`, future)

    const metrics = cardioSessionMetrics(row)
    add(`total de distancia: ${metrics.distanceStatus}`, future)
    add(`total de tiempo: ${metrics.durationStatus}`, future)
    const before = oldMetrics(row)
    kmBefore += before.distanceKm ?? 0
    kmAfter += metrics.distanceKm ?? 0
    const same = (a, b) => (a === null && b === null) || (a !== null && b !== null && Math.abs(a - b) < 0.05)
    if (!same(before.distanceKm, metrics.distanceKm) || !same(before.durationMin, metrics.durationMin)) changedMetrics += 1
  } catch (error) {
    failures += 1
    console.error(`fila ${index}: ${error instanceof Error ? error.message : String(error)}`)
  }
})

console.log(`Prueba en seco de la lectura de cardio · ${rows.length} sesiones · futuras desde ${today}`)
console.log('(total · futuras)')
for (const [key, [total, future]] of [...counts].sort((a, b) => a[0].localeCompare(b[0], 'es'))) console.log(`${String(total).padStart(5)} · ${String(future).padStart(4)}  ${key}`)
console.log(`\nFallos al leer: ${failures}`)
console.log(`Filas con algún dato que no aparece en la vista: ${lossRows}`)
console.log(`Filas en que el atleta y el entrenador ven cosas distintas: ${viewMismatch}`)
console.log(`Filas cuyo total (km o min) cambia respecto a antes: ${changedMetrics}`)
console.log(`Km planificados en total: antes ${kmBefore.toFixed(1)} · ahora ${kmAfter.toFixed(1)}`)
process.exit(failures || lossRows || viewMismatch ? 1 : 0)
