// Objetivos de un paso de cardio (ritmo, tiempo, pulso, zona, potencia,
// velocidad, cadencia, esfuerzo y texto): lectura de los textos antiguos,
// texto para el atleta, cifras de zona con el contexto guardado en la fila e
// intensidad de 1 a 5 para la barra. Diseño §3.2, §3.5, §2.3 y §5.4.
//
// JS puro y sin alias: lo importan la web, el MCP (Deno) y las pruebas de node.

import { RANGE_DASH, finiteOrNull, formatClock, formatDecimal, formatDuration, formatRange, paceUnit } from './plan-format.js'

/**
 * @typedef {'pace' | 'time' | 'hr' | 'zone' | 'power' | 'speed' | 'cadence' | 'rpe' | 'text'} CardioTargetType
 *
 * Objetivo de un paso. `min` y `max` en las unidades de su tipo: ritmo en
 * segundos por `per_m` metros (min = el más rápido), tiempo en segundos, pulso
 * en ppm, zona de 1 a 5 (potencia de 1 a 6), potencia en W o % FTP, velocidad
 * en km/h, cadencia en rpm o pasos/min y esfuerzo de 1 a 10.
 * @typedef {object} CardioTarget
 * @property {CardioTargetType} type
 * @property {number} [min]
 * @property {number} [max]
 * @property {number} [per_m]                     solo ritmo: 1000, 100 o 500
 * @property {'hr' | 'pace' | 'power'} [metric]   solo zona
 * @property {'w' | 'pct_ftp'} [unit]             solo potencia
 * @property {string} [note]                      se pinta entre paréntesis tras las cifras
 * @property {string} [text]                      texto original; se pinta si faltan las cifras
 * @property {'pace' | 'hr' | 'rpe'} [hint]       solo texto leído de un campo antiguo: de qué campo venía
 *
 * Contexto guardado en la fila al guardar (diseño §3.2). Límites como en
 * `zones.ts`: pulso [inicio Z2, Z3, Z4, Z5] ascendentes; ritmo [Z1/Z2, Z2/Z3,
 * Z3/Z4, Z4/Z5] en s/km descendentes; potencia [inicio Z2…Z6] en W.
 * @typedef {object} CardioPlanContext
 * @property {{ hr?: number[], pace?: number[], power?: number[] }} [zones]
 * @property {number} [easy_pace_s_per_km]   punto medio de la zona 2 de ritmo
 * @property {number} [ftp_w]                FTP en W, si se conoce (para pintar % FTP en vatios)
 * @property {string} [captured_at]
 */

/** Familias de objetivo, en el orden en que se eligen como principal. */
export const CARDIO_TARGET_TYPES = /** @type {CardioTargetType[]} */ (['pace', 'time', 'power', 'speed', 'zone', 'hr', 'cadence', 'rpe', 'text'])

const DASH = '\\s*[-–—]\\s*'

function cleanNumber(value) {
  const number = finiteOrNull(typeof value === 'string' ? value.replace(',', '.') : value)
  return number === null ? null : number
}

function clockToSeconds(text) {
  const match = String(text).match(/^(\d{1,2}):([0-5]\d)$/)
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

function ordered(min, max) {
  if (min !== null && max !== null && min > max) return [max, min]
  return [min, max]
}

function withRange(target, min, max) {
  const [low, high] = ordered(min, max)
  if (low !== null) target.min = low
  if (high !== null) target.max = high
  return target
}

// --- Lectura de los textos antiguos ---------------------------------------

function parseHr(core) {
  let match = core.match(/^(?:<=?|≤|menos de|por debajo de|hasta)\s*(\d{2,3})\s*(?:ppm|lpm|pulsaciones)?$/i)
  if (match) return { type: 'hr', max: Number(match[1]) }
  match = core.match(/^(?:>=?|≥|m[aá]s de|por encima de|desde)\s*(\d{2,3})\s*(?:ppm|lpm|pulsaciones)?$/i)
  if (match) return { type: 'hr', min: Number(match[1]) }
  match = core.match(new RegExp(`^(\\d{2,3})${DASH}(\\d{2,3})\\s*(?:ppm|lpm|pulsaciones)?$`, 'i'))
  if (match) return withRange({ type: 'hr' }, Number(match[1]), Number(match[2]))
  match = core.match(/^(\d{2,3})\s*(?:ppm|lpm|pulsaciones)?$/i)
  if (match) return { type: 'hr', min: Number(match[1]), max: Number(match[1]) }
  return null
}

function parseZone(core, metric) {
  const match = core.match(new RegExp(`^(?:z|zona\\s*)([1-6])(?:${DASH}(?:z|zona\\s*)?([1-6]))?$`, 'i'))
  if (!match) return null
  const min = Number(match[1])
  const max = match[2] ? Number(match[2]) : min
  const limit = metric === 'power' ? 6 : 5
  if (max > limit || min > limit) return null
  return withRange({ type: 'zone', metric }, min, max)
}

function parsePace(core, sport, { requireUnit = false } = {}) {
  const match = core.match(new RegExp(`^(\\d{1,2}:[0-5]\\d)(?:${DASH}(\\d{1,2}:[0-5]\\d))?\\s*(?:min)?\\s*(?:\\/\\s*(km|100\\s*m|500\\s*m))?$`, 'i'))
  if (!match) return null
  if (requireUnit && !match[3]) return null
  const unit = match[3]?.replace(/\s+/g, '').toLowerCase()
  const perM = unit === '100m' ? 100 : unit === '500m' ? 500 : unit === 'km' ? 1000 : sport === 'swim' ? 100 : 1000
  const min = clockToSeconds(match[1])
  const max = match[2] ? clockToSeconds(match[2]) : min
  return withRange({ type: 'pace', per_m: perM }, min, max)
}

function parseRpe(core, { requireMark = false } = {}) {
  const match = core.match(new RegExp(`^(rpe\\s*)?(\\d{1,2})(?:${DASH}(\\d{1,2}))?\\s*(\\/\\s*10)?$`, 'i'))
  if (!match) return null
  if (requireMark && !match[1] && !match[4]) return null
  const min = Number(match[2])
  const max = match[3] ? Number(match[3]) : min
  if (min < 1 || max > 10 || min > 10) return null
  return withRange({ type: 'rpe' }, min, max)
}

function parsePower(core) {
  let match = core.match(new RegExp(`^(\\d{2,4})(?:${DASH}(\\d{2,4}))?\\s*(?:w|vatios)$`, 'i'))
  if (match) return withRange({ type: 'power', unit: 'w' }, Number(match[1]), match[2] ? Number(match[2]) : Number(match[1]))
  match = core.match(new RegExp(`^(\\d{2,3})(?:\\s*%)?(?:${DASH}(\\d{2,3}))?\\s*%\\s*(?:de\\s*)?ftp$`, 'i'))
  if (match) return withRange({ type: 'power', unit: 'pct_ftp' }, Number(match[1]), match[2] ? Number(match[2]) : Number(match[1]))
  return null
}

function parseCadence(core) {
  const match = core.match(new RegExp(`^(\\d{2,3})(?:${DASH}(\\d{2,3}))?\\s*(?:rpm|spm|pasos\\s*\\/\\s*min)$`, 'i'))
  return match ? withRange({ type: 'cadence' }, Number(match[1]), match[2] ? Number(match[2]) : Number(match[1])) : null
}

function parseSpeed(core) {
  const number = '(\\d{1,2}(?:[.,]\\d{1,2})?)'
  const match = core.match(new RegExp(`^${number}(?:${DASH}${number})?\\s*km\\s*\\/\\s*h$`, 'i'))
  if (!match) return null
  const min = cleanNumber(match[1])
  return withRange({ type: 'speed' }, min, match[2] ? cleanNumber(match[2]) : min)
}

function parseCore(core, family, sport) {
  const zoneMetric = family === 'hr' ? 'hr' : sport === 'bike' ? 'power' : family === 'pace' ? 'pace' : 'hr'
  const parsers = [
    () => parsePower(core),
    () => parseCadence(core),
    () => parseSpeed(core),
    () => parseZone(core, zoneMetric),
    () => (family === 'hr' || /ppm|lpm|puls|[<>≤≥]/i.test(core) ? parseHr(core) : null),
    () => parsePace(core, sport, { requireUnit: family !== 'pace' }),
    () => parseRpe(core, { requireMark: family !== 'rpe' }),
  ]
  for (const parse of parsers) {
    const target = parse()
    if (target) return target
  }
  return null
}

/**
 * Lee el texto de un objetivo antiguo («<145», «162-166 (techo 168)»,
 * «4:24-4:28/km», «Z1–Z2», «6–7/10», «230-250 W»…). Solo rellena cifras si
 * entiende todo el texto; si no, devuelve `{ type: 'text' }` con el campo de
 * origen como pista. El original se conserva siempre en `text`.
 *
 * @param {unknown} value texto guardado
 * @param {'pace' | 'hr' | 'rpe' | null} [family] campo del que viene (targetPace, targetHR, targetRpe)
 * @param {string | null} [sport] deporte de la sesión (el ritmo sin unidad es /100 m en natación)
 * @returns {CardioTarget | null}
 */
export function parseLegacyTarget(value, family = null, sport = null) {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (!text) return null
  const attempts = [[text, null]]
  const paren = text.match(/^(.*?)\s*\(([^()]+)\)\s*$/)
  if (paren && paren[1].trim()) attempts.push([paren[1].trim(), paren[2].trim()])
  const semicolon = text.match(/^([^;]+?)\s*;\s*(.+)$/)
  if (semicolon) attempts.push([semicolon[1].trim(), semicolon[2].trim()])
  for (const [core, note] of attempts) {
    const target = parseCore(core, family, sport)
    if (target) return { ...target, ...(note ? { note } : {}), text }
  }
  return { type: 'text', text, ...(family ? { hint: family } : {}) }
}

// --- Normalización de objetivos v2 ----------------------------------------

/**
 * Limpia un objetivo v2 leído de la base de datos: números, rango ordenado y
 * tipo válido. Un objetivo que no se entiende pasa a texto si tiene texto y se
 * descarta si no.
 * @param {any} raw
 * @returns {CardioTarget | null}
 */
export function normalizeTarget(raw) {
  if (!raw || typeof raw !== 'object') return null
  const type = CARDIO_TARGET_TYPES.includes(raw.type) ? raw.type : null
  const text = typeof raw.text === 'string' && raw.text.trim() ? raw.text.trim() : undefined
  const note = typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim() : undefined
  if (!type || type === 'text') return text ? { type: 'text', text, ...(note ? { note } : {}), ...(raw.hint ? { hint: raw.hint } : {}) } : null
  /** @type {CardioTarget} */
  const target = { type }
  withRange(target, cleanNumber(raw.min), cleanNumber(raw.max))
  if (type === 'pace') target.per_m = [100, 500, 1000].includes(Number(raw.per_m)) ? Number(raw.per_m) : 1000
  if (type === 'zone') target.metric = ['hr', 'pace', 'power'].includes(raw.metric) ? raw.metric : 'hr'
  if (type === 'power') target.unit = raw.unit === 'pct_ftp' ? 'pct_ftp' : 'w'
  if (note) target.note = note
  if (text) target.text = text
  if (target.min === undefined && target.max === undefined && !text) return null
  return target
}

/**
 * ¿Tiene cifras que se puedan pintar?
 * @param {CardioTarget} target
 * @returns {boolean}
 */
export function hasTargetFigures(target) {
  return target.type !== 'text' && (target.min !== undefined || target.max !== undefined)
}

// --- Zonas con el contexto guardado ---------------------------------------

function zoneBoundsOf(context, metric) {
  const bounds = context?.zones?.[metric]
  const expected = metric === 'power' ? 5 : 4
  return Array.isArray(bounds) && bounds.length === expected && bounds.every((value) => Number.isFinite(Number(value)))
    ? bounds.map(Number) : null
}

/**
 * Cifras de un rango de zonas con el contexto de la fila.
 * Pulso y potencia: `{ min, max }` en ppm o W (null = abierto). Ritmo:
 * `{ min: más rápido, max: más lento }` en s/km.
 * @param {CardioPlanContext | null | undefined} context
 * @param {'hr' | 'pace' | 'power'} metric
 * @param {number} zoneMin
 * @param {number} zoneMax
 * @returns {{ min: number | null, max: number | null } | null}
 */
export function zoneRange(context, metric, zoneMin, zoneMax) {
  const bounds = zoneBoundsOf(context, metric)
  if (!bounds) return null
  const count = bounds.length + 1
  const low = Math.max(1, Math.min(zoneMin, zoneMax))
  const high = Math.min(count, Math.max(zoneMin, zoneMax))
  if (metric === 'pace') {
    // Zona n (2..4): (b[n-1], b[n-2]]; Z1 más lento que b0; Z5 más rápido que b3.
    const fastest = high >= count ? null : bounds[high - 1]
    const slowest = low <= 1 ? null : bounds[low - 2]
    return { min: fastest, max: slowest }
  }
  const lower = low <= 1 ? null : bounds[low - 2]
  const upper = high >= count ? null : bounds[high - 1] - 1
  return { min: lower, max: upper }
}

/**
 * Zona (1-5, o 1-6 en potencia) de un valor con el contexto de la fila.
 * @param {CardioPlanContext | null | undefined} context
 * @param {'hr' | 'pace' | 'power'} metric
 * @param {number} value ppm, s/km o W
 * @returns {number | null}
 */
export function zoneOf(context, metric, value) {
  const bounds = zoneBoundsOf(context, metric)
  if (!bounds || !Number.isFinite(value)) return null
  let zone = 1
  if (metric === 'pace') {
    for (const bound of bounds) if (value <= bound) zone += 1
    // Igual al límite cuenta en la zona más lenta: (b[n-1], b[n-2]]
    return Math.min(zone, 5)
  }
  for (const bound of bounds) if (value >= bound) zone += 1
  return zone
}

const FTP_ZONE_STARTS = [56, 76, 91, 106, 121]

function pctFtpZone(pct) {
  let zone = 1
  for (const start of FTP_ZONE_STARTS) if (pct >= start) zone += 1
  return zone
}

// --- Texto para el atleta -------------------------------------------------

const METRIC_NAMES = { hr: 'pulso', pace: 'ritmo', power: 'potencia' }

function formatPaceRange(min, max, perM) {
  return `${formatRange(min ?? null, max ?? null, formatClock)}${paceUnit(perM)}`
}

function formatTimeTarget(min, max) {
  const values = [min, max].filter((value) => value !== null && value !== undefined)
  if (values.length && values.every((value) => value >= 60 && value % 60 === 0)) {
    if (min !== null && max !== null && min !== max) return `${formatDecimal(min / 60, 0)}${RANGE_DASH}${formatDuration(max)}`
    return formatDuration(values[0])
  }
  return formatRange(min ?? null, max ?? null, formatClock)
}

function formatZoneFigures(context, metric, min, max) {
  const range = zoneRange(context, metric, min, max)
  if (!range) return null
  if (metric === 'pace') {
    if (range.min !== null && range.max !== null) return `${formatClock(range.min)}${RANGE_DASH}${formatClock(range.max)}/km`
    if (range.min !== null) return `más rápido de ${formatClock(range.min)}/km`
    return range.max !== null ? `más lento de ${formatClock(range.max)}/km` : null
  }
  const unit = metric === 'power' ? 'W' : 'ppm'
  if (range.min !== null && range.max !== null) return `${range.min}${RANGE_DASH}${range.max} ${unit}`
  if (range.max !== null) return `hasta ${range.max} ${unit}`
  return range.min !== null ? `desde ${range.min} ${unit}` : null
}

function withNote(text, target) {
  return target.note ? `${text} (${target.note})` : text
}

/**
 * Texto de un objetivo.
 * - Completo (ficha y vista previa): «a 4:24–4:28/km», «en 1:42–1:44»,
 *   «pulso 162–166 (techo 168)», «pulso por debajo de 145»,
 *   «zona 2 de pulso (135–148 ppm)», «230–250 W», «esfuerzo 6–7 de 10».
 * - Corto (tarjetas y avisos): «4:24–4:28/km», «162–166 ppm», «<145 ppm», «Z2», «RPE 6–7».
 *
 * @param {CardioTarget} target
 * @param {{ sport?: string | null, context?: CardioPlanContext | null, style?: 'full' | 'short' }} [options]
 * @returns {string}
 */
export function formatTarget(target, { sport = null, context = null, style = 'full' } = {}) {
  const short = style === 'short'
  const min = target.min ?? null
  const max = target.max ?? null
  if (!hasTargetFigures(target)) return target.text ?? ''
  switch (target.type) {
    case 'pace': {
      const text = formatPaceRange(min, max, target.per_m ?? 1000)
      return short ? text : withNote(`a ${text}`, target)
    }
    case 'time': {
      const text = `en ${formatTimeTarget(min, max)}`
      return short ? text : withNote(text, target)
    }
    case 'hr': {
      if (short) {
        if (min === null) return `<${max} ppm`
        if (max === null) return `>${min} ppm`
        return `${formatRange(min, max, String)} ppm`
      }
      const text = min === null ? `pulso por debajo de ${max}` : max === null ? `pulso por encima de ${min}` : `pulso ${formatRange(min, max, String)}`
      return withNote(text, target)
    }
    case 'zone': {
      const metric = target.metric ?? 'hr'
      const low = min ?? max ?? 1
      const high = max ?? min ?? low
      if (short) return low === high ? `Z${low}` : `Z${low}${RANGE_DASH}Z${high}`
      const name = low === high ? `zona ${low}` : `zonas ${low}${RANGE_DASH}${high}`
      const figures = formatZoneFigures(context, metric, low, high)
      return withNote(`${name} de ${METRIC_NAMES[metric] ?? 'pulso'}${figures ? ` (${figures})` : ''}`, target)
    }
    case 'power': {
      if (target.unit === 'pct_ftp') {
        let text = `${formatRange(min, max, String)} % FTP`
        const ftp = finiteOrNull(context?.ftp_w)
        if (!short && ftp) text += ` (${formatRange(min === null ? null : Math.round(ftp * min / 100), max === null ? null : Math.round(ftp * max / 100), String)} W)`
        return short ? text : withNote(text, target)
      }
      const text = `${formatRange(min, max, String)} W`
      return short ? text : withNote(text, target)
    }
    case 'speed': {
      const text = `${formatRange(min, max, (value) => formatDecimal(value, 1))} km/h`
      return short ? text : withNote(text, target)
    }
    case 'cadence': {
      const text = `${formatRange(min, max, String)} ${sport === 'run' ? 'pasos/min' : 'rpm'}`
      return short ? text : withNote(text, target)
    }
    case 'rpe': {
      const range = formatRange(min, max, String)
      return short ? `RPE ${range}` : withNote(`esfuerzo ${range} de 10`, target)
    }
    default:
      return target.text ?? ''
  }
}

/**
 * Cómo se une un objetivo a la duración del paso: «3 km a 4:24–4:28/km»,
 * «400 m en 1:24–1:26», «5 min a 230–250 W», «45 min Z2» (corto) o
 * «18 min · pulso por debajo de 145».
 * @param {string} durationText
 * @param {CardioTarget | null} target
 * @param {string} targetText
 * @param {{ style?: 'full' | 'short' }} [options]
 * @returns {string}
 */
export function joinDurationAndTarget(durationText, target, targetText, { style = 'full' } = {}) {
  if (!targetText) return durationText
  if (!durationText) return targetText
  if (/^(a|en) /.test(targetText)) return `${durationText} ${targetText}`
  if (target && ['pace', 'power', 'speed'].includes(target.type) && hasTargetFigures(target)) return `${durationText} a ${targetText}`
  if (style === 'short' && target?.type === 'zone') return `${durationText} ${targetText}`
  return `${durationText} · ${targetText}`
}

// --- Intensidad -----------------------------------------------------------

const SOFT_WORDS = /\b(suaves?|trote|trotando|trotar|f[aá]cil|c[oó]modo|regenerativ[oa]s?)\b/i

/**
 * Nivel suave que indica un texto («suave», «trote», «fácil», «cómodo»,
 * «regenerativo», «Z1», «Z2»): 1 si solo nombra la Z1, 2 en el resto; null si
 * no es un texto suave.
 * @param {unknown} value
 * @returns {1 | 2 | null}
 */
export function softTextLevel(value) {
  const text = String(value ?? '')
  if (!text.trim()) return null
  const z1 = /\bz(?:ona)?\s?1\b/i.test(text)
  const z2 = /\bz(?:ona)?\s?2\b/i.test(text)
  if (z1 && !z2) return 1
  if (z2 || SOFT_WORDS.test(text)) return 2
  return null
}

/**
 * Nivel de intensidad (1-5) que da un objetivo, o null si no se puede situar.
 * La zona 6 de potencia cuenta como 5; el esfuerzo de 1 a 10 se divide entre 2
 * redondeando hacia arriba. Pulso, ritmo y vatios necesitan el contexto.
 * @param {CardioTarget} target
 * @param {{ context?: CardioPlanContext | null, sport?: string | null }} [options]
 * @returns {number | null}
 */
export function targetLevel(target, { context = null, sport = null } = {}) {
  const min = target.min ?? null
  const max = target.max ?? null
  const clamp = (value) => Math.max(1, Math.min(5, value))
  switch (target.type) {
    case 'zone': return hasTargetFigures(target) ? clamp(max ?? min) : null
    case 'rpe': return hasTargetFigures(target) ? clamp(Math.ceil((max ?? min) / 2)) : null
    case 'hr': {
      if (!hasTargetFigures(target)) return null
      const value = max !== null ? (min === null ? max - 1 : max) : min
      const zone = zoneOf(context, 'hr', value)
      return zone === null ? null : clamp(zone)
    }
    case 'pace': {
      if (!hasTargetFigures(target) || (target.per_m ?? 1000) !== 1000 || sport === 'bike' || sport === 'swim') return null
      const zone = zoneOf(context, 'pace', min ?? max)
      return zone === null ? null : clamp(zone)
    }
    case 'power': {
      if (!hasTargetFigures(target)) return null
      const value = max ?? min
      const zone = target.unit === 'pct_ftp' ? pctFtpZone(value) : zoneOf(context, 'power', value)
      return zone === null ? null : clamp(zone)
    }
    default: return null
  }
}

/**
 * Ritmo en s/km que permite estimar con un objetivo (punto medio del rango),
 * o null. Admite ritmo por km, ritmo por 100/500 m (se pasa a s/km), velocidad
 * y zona de ritmo con contexto. Diseño §4.1.
 * @param {CardioTarget} target
 * @param {{ context?: CardioPlanContext | null }} [options]
 * @returns {{ secondsPerKm: number, basis: 'step_pace' | 'athlete_zones' } | null}
 */
export function targetPaceSecondsPerKm(target, { context = null } = {}) {
  const min = target.min ?? null
  const max = target.max ?? null
  if (!hasTargetFigures(target)) return null
  const mid = min !== null && max !== null ? (min + max) / 2 : min ?? max
  if (target.type === 'pace' && mid > 0) return { secondsPerKm: mid * 1000 / (target.per_m ?? 1000), basis: 'step_pace' }
  if (target.type === 'speed' && mid > 0) return { secondsPerKm: 3600 / mid, basis: 'step_pace' }
  if (target.type === 'zone' && target.metric === 'pace') {
    const range = zoneRange(context, 'pace', min ?? max, max ?? min)
    if (!range) return null
    const values = [range.min, range.max].filter((value) => value !== null)
    if (!values.length) return null
    return { secondsPerKm: values.reduce((sum, value) => sum + value, 0) / values.length, basis: 'athlete_zones' }
  }
  return null
}
