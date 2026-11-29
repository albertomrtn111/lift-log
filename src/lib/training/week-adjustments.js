// Ajuste de una semana del programa de fuerza (NXT-192, §4.7 de
// docs/season-strength/propuesta.md). Lo hace siempre el entrenador: la app
// avisa de la descarga, pero nunca ajusta sola.
//
// - Series: igual, al X % o sumar/restar N por ejercicio. Se redondean y nunca
//   bajan de 1. En una superserie se aplica lo mismo a cada ejercicio, así que
//   las rondas siguen cuadrando.
// - RIR: suma N (de -5 a 5, en medios), sin bajar de 0 ni pasar de 10. Los
//   ejercicios sin RIR siguen sin él.
// - Lo ya registrado no cambia (NXT-124): solo cambia lo que se prescribe.
//
// Lo usan la web del coach, la app del atleta, la temporada (programado) y el
// MCP. Puro, para node --test.

/** @typedef {'same' | 'percent' | 'delta'} AdjustmentSetsMode */
/** @typedef {{ setsMode: AdjustmentSetsMode, setsValue: number | null, rirDelta: number, note?: string | null, isDeload?: boolean }} WeekAdjustment */

export const MIN_PERCENT = 10
export const MAX_PERCENT = 300
export const MAX_DELTA_SETS = 20
export const MAX_RIR_DELTA = 5

function finite(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** Fila de strength_week_adjustments → ajuste */
export function adjustmentFromRow(row) {
  if (!row) return null
  return {
    setsMode: row.sets_mode ?? 'same',
    setsValue: finite(row.sets_value),
    rirDelta: finite(row.rir_delta) ?? 0,
    note: row.note ?? null,
    // Descarga marcada por el entrenador (NXT-196); solo si la fila la trae
    ...(row.is_deload !== undefined && row.is_deload !== null ? { isDeload: Boolean(row.is_deload) } : {}),
  }
}

/** Ajuste → columnas de strength_week_adjustments */
export function adjustmentToRow(adjustment) {
  return {
    sets_mode: adjustment.setsMode,
    sets_value: adjustment.setsMode === 'same' ? null : adjustment.setsValue,
    rir_delta: adjustment.rirDelta,
    note: adjustment.note?.trim() || null,
    ...(adjustment.isDeload !== undefined ? { is_deload: Boolean(adjustment.isDeload) } : {}),
  }
}

/**
 * Comprueba un ajuste. Devuelve el error para el entrenador o null.
 * @param {WeekAdjustment} adjustment
 */
export function adjustmentError(adjustment) {
  const { setsMode, setsValue, rirDelta } = adjustment
  if (!['same', 'percent', 'delta'].includes(setsMode)) return 'Elige cómo cambian las series.'
  if (setsMode === 'percent' && !(Number.isFinite(setsValue) && setsValue >= MIN_PERCENT && setsValue <= MAX_PERCENT)) {
    return `El porcentaje de series va de ${MIN_PERCENT} a ${MAX_PERCENT}.`
  }
  if (setsMode === 'delta' && !(Number.isInteger(setsValue) && Math.abs(setsValue) <= MAX_DELTA_SETS && setsValue !== 0)) {
    return `Las series por ejercicio suben o bajan de 1 a ${MAX_DELTA_SETS}.`
  }
  if (!(Number.isFinite(rirDelta) && Math.abs(rirDelta) <= MAX_RIR_DELTA && Number.isInteger(rirDelta * 2))) {
    return `El RIR sube o baja hasta ${MAX_RIR_DELTA}, en medios.`
  }
  if (setsMode === 'same' && rirDelta === 0) return 'El ajuste no cambia nada.'
  if (adjustment.note && adjustment.note.length > 300) return 'La nota tiene como mucho 300 caracteres.'
  return null
}

/**
 * Series y RIR de un ejercicio con el ajuste de su semana.
 * @param {{ sets?: number | string | null, rir?: number | string | null }} exercise
 * @param {WeekAdjustment | null | undefined} adjustment
 * @returns {{ sets: number | null, rir: number | null }}
 */
export function adjustExercise(exercise, adjustment) {
  const sets = finite(exercise?.sets)
  const rir = finite(exercise?.rir)
  if (!adjustment) return { sets, rir }
  let nextSets = sets
  if (sets !== null && sets > 0) {
    if (adjustment.setsMode === 'percent' && adjustment.setsValue !== null) nextSets = Math.max(1, Math.round((sets * adjustment.setsValue) / 100))
    if (adjustment.setsMode === 'delta' && adjustment.setsValue !== null) nextSets = Math.max(1, Math.round(sets + adjustment.setsValue))
  }
  const nextRir = rir === null ? null : Math.min(10, Math.max(0, Math.round((rir + (adjustment.rirDelta || 0)) * 10) / 10))
  return { sets: nextSets, rir: nextRir }
}

/**
 * Ajustes por programa y semana: clave «programa:semana».
 * @param {Array<{ program_id: string, week_index: number }>} rows
 */
export function adjustmentIndex(rows) {
  const index = new Map()
  for (const row of rows ?? []) index.set(`${row.program_id}:${row.week_index}`, adjustmentFromRow(row))
  return index
}

/**
 * ¿Hay que avisar al atleta de un ajuste? Solo si la semana es la actual o una
 * futura: cambiar una semana pasada no cambia nada de lo que va a entrenar.
 * @param {string} weekEnd domingo de la semana del programa ("YYYY-MM-DD")
 * @param {string} today hoy ("YYYY-MM-DD")
 */
export function shouldNotifyAdjustment(weekEnd, today) {
  return Boolean(weekEnd) && String(weekEnd).slice(0, 10) >= String(today).slice(0, 10)
}

/** Ajuste de un programa en una semana (o null) */
export function adjustmentFor(index, programId, week) {
  if (!index || !programId || !week) return null
  return index.get(`${programId}:${week}`) ?? null
}

/** «Series al 60 % · RIR +1», «+1 serie por ejercicio» */
export function describeAdjustment(adjustment) {
  if (!adjustment) return ''
  const parts = []
  if (adjustment.setsMode === 'percent') parts.push(`Series al ${adjustment.setsValue} %`)
  if (adjustment.setsMode === 'delta') {
    const value = adjustment.setsValue
    parts.push(`${value > 0 ? '+' : '−'}${Math.abs(value)} ${Math.abs(value) === 1 ? 'serie' : 'series'} por ejercicio`)
  }
  if (adjustment.rirDelta) {
    const delta = adjustment.rirDelta
    parts.push(`RIR ${delta > 0 ? '+' : '−'}${Math.abs(delta).toLocaleString('es-ES', { maximumFractionDigits: 1 })}`)
  }
  return parts.join(' · ')
}

/**
 * Totales de un día o una semana con el ajuste: series y RIR medio pesado por
 * series (como lo programado de la temporada).
 * @param {Array<{ sets?: number | string | null, rir?: number | string | null }>} exercises
 * @param {WeekAdjustment | null | undefined} adjustment
 */
export function adjustedTotals(exercises, adjustment) {
  let sets = 0
  let weighted = 0
  let weight = 0
  for (const exercise of exercises ?? []) {
    const next = adjustExercise(exercise, adjustment)
    if (!(next.sets > 0)) continue
    sets += next.sets
    if (next.rir !== null) {
      weighted += next.rir * next.sets
      weight += next.sets
    }
  }
  return { sets, rir: weight > 0 ? Math.round((weighted / weight) * 10) / 10 : null }
}
