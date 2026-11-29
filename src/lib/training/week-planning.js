// Planificar el programa de fuerza por semanas (NXT-196).
//
// Lo que se prescribe a un ejercicio en una semana sale, por este orden:
//   1. la plantilla (training_exercises: igual todas las semanas);
//   2. el ajuste de la semana (strength_week_adjustments, NXT-192: la descarga,
//      series al X % o ±N y RIR +N para todos los ejercicios);
//   3. lo concreto del ejercicio esa semana (strength_exercise_week_overrides):
//      series, reps o RIR fijados a mano, que mandan sobre lo anterior.
// Además, notas para el atleta de la semana, de un día de esa semana
// (strength_week_notes) o de un ejercicio esa semana (en el override).
//
// Lo ya registrado por el atleta no cambia (NXT-124). Lo usan el editor del
// coach, el resumen del programa, la app del atleta, Progreso, NextIA y el MCP.
// Puro, para node --test.

import { adjustExercise, adjustmentFromRow, describeAdjustment } from './week-adjustments.js'

/** Descarga de un toque: series al 60 % y RIR +1 (el entrenador lo puede cambiar). */
export const DELOAD_PRESET = Object.freeze({ setsMode: 'percent', setsValue: 60, rirDelta: 1, isDeload: true })

export const MAX_WEEK_NOTE = 500
export const MAX_EXERCISE_NOTE = 300
export const MAX_REPS_TEXT = 20
export const MAX_OVERRIDE_SETS = 30

function finite(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(typeof value === 'string' ? value.replace(',', '.') : value)
  return Number.isFinite(number) ? number : null
}

function text(value) {
  if (value === null || value === undefined) return null
  const trimmed = String(value).trim()
  return trimmed === '' ? null : trimmed
}

/** Fila de strength_exercise_week_overrides → override */
export function overrideFromRow(row) {
  if (!row) return null
  return {
    exerciseId: row.exercise_id,
    week: Number(row.week_index),
    sets: finite(row.sets),
    reps: text(row.reps),
    rir: finite(row.rir),
    note: text(row.note),
  }
}

/**
 * Campos que escribe el entrenador (texto o número) → override limpio. Vacío =
 * como la plantilla. Devuelve { value, error }.
 * @param {{ sets?: unknown, reps?: unknown, rir?: unknown, note?: unknown }} input
 */
export function parseOverrideInput(input) {
  const sets = finite(input?.sets)
  const reps = text(input?.reps)
  const rir = finite(input?.rir)
  const note = text(input?.note)
  if (sets !== null && !(Number.isInteger(sets) && sets >= 1 && sets <= MAX_OVERRIDE_SETS)) {
    return { value: null, error: `Las series de la semana van de 1 a ${MAX_OVERRIDE_SETS}.` }
  }
  if (reps !== null && reps.length > MAX_REPS_TEXT) return { value: null, error: `Las reps tienen como mucho ${MAX_REPS_TEXT} caracteres.` }
  if (rir !== null && !(rir >= 0 && rir <= 10 && Number.isInteger(rir * 2))) {
    return { value: null, error: 'El RIR va de 0 a 10, en medios.' }
  }
  if (note !== null && note.length > MAX_EXERCISE_NOTE) return { value: null, error: `La nota tiene como mucho ${MAX_EXERCISE_NOTE} caracteres.` }
  return { value: { sets, reps, rir, note }, error: null }
}

/** ¿El override no cambia nada? (entonces se borra la fila) */
export function isEmptyOverride(override) {
  return !override || (override.sets === null && override.reps === null && override.rir === null && override.note === null)
}

/**
 * Índice con todo lo de las semanas de un programa.
 * @param {{ adjustments?: any[], notes?: any[], overrides?: any[] }} rows filas de las tres tablas
 */
export function buildWeekPlan(rows = {}) {
  const adjustments = new Map()
  for (const row of rows.adjustments ?? []) {
    const week = Number(row.week_index ?? row.week)
    // Admite filas de la base de datos o ajustes ya leídos ({ week, setsMode… })
    const adjustment = row.sets_mode !== undefined ? adjustmentFromRow(row) : { ...row }
    delete adjustment.week
    adjustments.set(week, adjustment)
  }
  const weekNotes = new Map()
  const dayNotes = new Map()
  for (const row of rows.notes ?? []) {
    const note = text(row.note)
    if (!note) continue
    const week = Number(row.week_index ?? row.week)
    const dayId = row.day_id ?? row.dayId ?? null
    if (dayId) dayNotes.set(`${week}:${dayId}`, note)
    else weekNotes.set(week, note)
  }
  const overrides = new Map()
  for (const row of rows.overrides ?? []) {
    const override = row.exercise_id !== undefined ? overrideFromRow(row) : row
    if (override) overrides.set(`${override.week}:${override.exerciseId}`, override)
  }
  return { adjustments, weekNotes, dayNotes, overrides }
}

/** Ajuste de la semana (descarga o progresión) o null */
export function weekAdjustment(plan, week) {
  return plan?.adjustments.get(Number(week)) ?? null
}

export function weekNote(plan, week) {
  return plan?.weekNotes.get(Number(week)) ?? null
}

export function dayNote(plan, week, dayId) {
  return plan?.dayNotes.get(`${Number(week)}:${dayId}`) ?? null
}

export function exerciseOverride(plan, week, exerciseId) {
  return plan?.overrides.get(`${Number(week)}:${exerciseId}`) ?? null
}

/**
 * Lo que se prescribe a un ejercicio en una semana.
 * @param {any} exercise plantilla ({ id, sets, reps, rir })
 * @returns {{ sets: number | null, reps: string | null, rir: number | null, note: string | null,
 *   template: { sets: number | null, reps: string | null, rir: number | null },
 *   changed: { sets: boolean, reps: boolean, rir: boolean }, adjusted: boolean, overridden: boolean }}
 */
export function exerciseForWeek(exercise, week, plan) {
  const template = { sets: finite(exercise?.sets), reps: text(exercise?.reps), rir: finite(exercise?.rir) }
  const adjustment = weekAdjustment(plan, week)
  const adjusted = adjustment ? adjustExercise(template, adjustment) : { sets: template.sets, rir: template.rir }
  const override = exerciseOverride(plan, week, exercise?.id)
  const sets = override?.sets ?? adjusted.sets
  const reps = override?.reps ?? template.reps
  const rir = override?.rir ?? adjusted.rir
  return {
    sets,
    reps,
    rir,
    note: override?.note ?? null,
    template,
    changed: { sets: sets !== template.sets, reps: reps !== template.reps, rir: rir !== template.rir },
    adjusted: Boolean(adjustment),
    overridden: Boolean(override),
  }
}

/** ¿La semana tiene algo distinto de la plantilla? (para marcar el botón S3•) */
export function weekHasChanges(plan, week) {
  if (!plan) return false
  const prefix = `${Number(week)}:`
  if (plan.adjustments.has(Number(week)) || plan.weekNotes.has(Number(week))) return true
  for (const key of plan.dayNotes.keys()) if (key.startsWith(prefix)) return true
  for (const key of plan.overrides.keys()) if (key.startsWith(prefix)) return true
  return false
}

/** ¿El entrenador marcó la semana como descarga? */
export function isDeloadWeek(plan, week) {
  return Boolean(weekAdjustment(plan, week)?.isDeload)
}

/** Notas del ejercicio que ve el atleta: las de siempre y, debajo, las de esta semana. */
export function athleteExerciseNotes(baseNotes, weekNoteText) {
  const base = text(baseNotes)
  const extra = text(weekNoteText)
  if (!extra) return base
  return base ? `${base}\nEsta semana: ${extra}` : `Esta semana: ${extra}`
}

/** Resumen de una semana para el entrenador: «Descarga · Series al 60 % · RIR +1» y la nota. */
export function describeWeekForCoach(plan, week) {
  const adjustment = weekAdjustment(plan, week)
  const note = weekNote(plan, week)
  if (!adjustment && !note) return null
  const described = adjustment ? describeAdjustment(adjustment) : ''
  return {
    adjustment: adjustment ? [adjustment.isDeload ? 'Semana de descarga' : 'Ajuste de la semana', described].filter(Boolean).join(' · ') : null,
    note,
  }
}

/**
 * Semanas que no son como la plantilla, en texto: para NextIA y el MCP.
 * «S4: Semana de descarga · Series al 60 % · RIR +1. Nota: … Día A: … Sentadilla 3 × 5 RIR 3 (nota: …)»
 * @param {ReturnType<typeof buildWeekPlan>} plan
 * @param {any[]} exercises ({ id, exercise_name, sets, reps, rir })
 * @param {any[]} days ({ id, name })
 * @param {number} totalWeeks
 */
export function describeWeekChanges(plan, exercises, days, totalWeeks) {
  const lines = []
  const dayName = new Map((days ?? []).map((day) => [day.id, day.name || 'Día']))
  for (let week = 1; week <= totalWeeks; week++) {
    if (!weekHasChanges(plan, week)) continue
    const parts = []
    const summary = describeWeekForCoach(plan, week)
    if (summary?.adjustment) parts.push(summary.adjustment)
    if (summary?.note) parts.push(`Nota: ${summary.note}`)
    for (const [key, note] of plan.dayNotes) {
      if (key.startsWith(`${week}:`)) parts.push(`${dayName.get(key.slice(String(week).length + 1)) ?? 'Día'}: ${note}`)
    }
    for (const exercise of exercises ?? []) {
      if (!exerciseOverride(plan, week, exercise.id)) continue
      const values = exerciseForWeek(exercise, week, plan)
      const prescription = [
        values.sets !== null ? `${values.sets} series` : '',
        values.reps ? `${values.reps} reps` : '',
        values.rir !== null ? `RIR ${formatRir(values.rir)}` : '',
      ].filter(Boolean).join(' · ')
      parts.push(`${exercise.exercise_name || 'Ejercicio'}: ${prescription || 'como la plantilla'}${values.note ? ` (nota: ${values.note})` : ''}`)
    }
    lines.push(`S${week}: ${parts.join('. ')}`)
  }
  return lines
}

/** RIR con coma, como lo lee el entrenador: 1,5 */
export function formatRir(rir) {
  return rir === null || rir === undefined ? '' : Number(rir).toLocaleString('es-ES', { maximumFractionDigits: 1 })
}
