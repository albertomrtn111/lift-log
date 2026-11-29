// Formato común de cifras para el plan de cardio: tiempos, distancias, ritmos
// y rangos, con coma decimal, raya «–» para los rangos y sin abreviaturas
// raras («0.3 min», «18'» o «rec» no aparecen nunca).
//
// JS puro y sin alias: lo importan la web, el MCP (Deno) y las pruebas de node.
// Las unidades canónicas son metros y segundos (diseño §3.1).

/** Raya para los rangos («4:24–4:28»). */
export const RANGE_DASH = '–'
/** Punto medio para separar partes de una línea. */
export const SEPARATOR = ' · '

/**
 * Número finito o null.
 * @param {unknown} value
 * @returns {number | null}
 */
export function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : null
}

/**
 * Número finito y mayor que cero, o null.
 * @param {unknown} value
 * @returns {number | null}
 */
export function positiveOrNull(value) {
  const number = finiteOrNull(value)
  return number !== null && number > 0 ? number : null
}

/**
 * Número con coma decimal, sin separador de miles y sin ceros finales.
 * `formatDecimal(1.5)` → «1,5»; `formatDecimal(13, 1)` → «13».
 * @param {number} value
 * @param {number} [maxDecimals=2]
 * @returns {string}
 */
export function formatDecimal(value, maxDecimals = 2) {
  const fixed = Number(value).toFixed(maxDecimals)
  const trimmed = fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed
  return (trimmed === '-0' ? '0' : trimmed).replace('.', ',')
}

/**
 * Reloj «m:ss» o «h:mm:ss» (ritmos, «en 1:42», «salida cada 1:45»).
 * @param {number} seconds
 * @returns {string}
 */
export function formatClock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  const ss = String(rest).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${ss}` : `${minutes}:${ss}`
}

/**
 * Lee «4:24», «1:02:03», «90» (segundos) o un número. Admite «4.24» y «4'24».
 * @param {unknown} value
 * @returns {number | null} segundos
 */
export function parseClock(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null
  const text = String(value ?? '').trim()
  if (!text) return null
  let match = text.match(/^(\d{1,2}):([0-5]\d):([0-5]\d)$/)
  if (match) return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
  match = text.match(/^(\d{1,3})\s*[:.'’]\s*([0-5]\d)(?:\s*(?:"|''|”))?$/)
  if (match) return Number(match[1]) * 60 + Number(match[2])
  match = text.match(/^\d+$/)
  return match ? Number(text) : null
}

/**
 * Lee un ritmo o un tiempo «m:ss» escrito en un campo del editor, con las
 * formas que deja el teclado del móvil: «4:24», «4,24», «4.24», «4'24» y
 * «424» (3 o 4 cifras: los dos últimos son los segundos). Un número de 1 o 2
 * cifras son minutos («5» → 5:00). Null si no se entiende.
 * @param {unknown} value
 * @returns {number | null}
 */
export function parseClockEntry(value) {
  if (typeof value === 'number') return parseClock(value)
  const text = String(value ?? '').trim()
  if (!text) return null
  const comma = text.match(/^(\d{1,3})\s*,\s*([0-5]\d)$/)
  if (comma) return Number(comma[1]) * 60 + Number(comma[2])
  if (/^\d{1,2}$/.test(text)) return Number(text) * 60
  const packed = text.match(/^(\d{1,2})([0-5]\d)$/)
  if (packed) return Number(packed[1]) * 60 + Number(packed[2])
  if (/^\d+$/.test(text)) return null
  return parseClock(text)
}

/**
 * Lee un decimal escrito con coma o punto («1,5» → 1.5).
 * @param {unknown} value
 * @returns {number | null}
 */
export function parseDecimal(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const text = String(value ?? '').trim().replace(',', '.')
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null
  return Number(text)
}

/**
 * Duración de un paso: «20 s», «18 min», «1 min 30 s», «1 h 05 min», «2 h».
 * @param {number} seconds
 * @returns {string}
 */
export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  if (total < 60) return `${total} s`
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  if (hours > 0) {
    const parts = [`${hours} h`]
    if (minutes > 0 || rest > 0) parts.push(`${String(minutes).padStart(2, '0')} min`)
    if (rest > 0) parts.push(`${rest} s`)
    return parts.join(' ')
  }
  return rest > 0 ? `${minutes} min ${rest} s` : `${minutes} min`
}

/**
 * Distancia de un paso: «400 m», «3 km», «1,5 km». En natación, siempre en metros.
 * @param {number} meters
 * @param {{ sport?: string | null, meters?: boolean }} [options] `meters: true` fuerza metros (estaciones)
 * @returns {string}
 */
export function formatDistance(meters, { sport = null, meters: forceMeters = false } = {}) {
  const value = Math.max(0, Number(meters) || 0)
  if (sport === 'swim' || forceMeters || value < 1000) return `${Math.round(value)} m`
  return `${formatDecimal(value / 1000, 2)} km`
}

/**
 * Distancia total de la sesión: un decimal en km desde 1 km, metros por debajo
 * y en natación. Las cifras aproximadas se redondean a 50 m cuando van en metros.
 * @param {number} meters
 * @param {{ sport?: string | null, approx?: boolean }} [options]
 * @returns {string}
 */
export function formatTotalDistance(meters, { sport = null, approx = false } = {}) {
  const value = Math.max(0, Number(meters) || 0)
  if (sport === 'swim' || value < 1000) {
    const rounded = approx ? Math.round(value / 50) * 50 : Math.round(value)
    return `${rounded} m`
  }
  return `${formatDecimal(value / 1000, 1)} km`
}

/**
 * Tiempo total de la sesión. Exacto: al minuto. Estimado o previsto: al minuto
 * por debajo de 30 min y a 5 min desde 30 min.
 * @param {number} seconds
 * @param {{ approx?: boolean }} [options]
 * @returns {string}
 */
export function formatTotalDuration(seconds, { approx = false } = {}) {
  const value = Math.max(0, Number(seconds) || 0)
  if (value < 60) return `${Math.round(value)} s`
  let minutes = Math.round(value / 60)
  if (approx && minutes >= 30) minutes = Math.round(value / 300) * 5
  return formatDuration(minutes * 60)
}

/**
 * Rango con raya: «162–166»; si min y max coinciden, un solo valor.
 * @param {number | null} min
 * @param {number | null} max
 * @param {(value: number) => string} [format]
 * @returns {string}
 */
export function formatRange(min, max, format = (value) => formatDecimal(value, 1)) {
  if (min !== null && max !== null && min !== max) return `${format(min)}${RANGE_DASH}${format(max)}`
  const single = min ?? max
  return single === null ? '' : format(single)
}

/**
 * Unidad de un ritmo según los metros a los que se refiere.
 * @param {number} perMeters 1000, 100 o 500
 * @returns {string} «/km», «/100 m», «/500 m»
 */
export function paceUnit(perMeters) {
  const per = Number(perMeters) || 1000
  return per === 1000 ? '/km' : `/${formatDecimal(per, 0)} m`
}

/**
 * Une partes con « · » saltando las vacías.
 * @param {Array<string | null | undefined | false>} parts
 * @returns {string}
 */
export function joinDot(parts) {
  return parts.filter(Boolean).join(SEPARATOR)
}

/**
 * Singular o plural sencillo: `plural(1, 'estación', 'estaciones')`.
 * @param {number} count
 * @param {string} one
 * @param {string} many
 * @returns {string}
 */
export function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`
}
