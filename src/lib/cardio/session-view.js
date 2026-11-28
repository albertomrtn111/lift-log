// Modelo de vista de una sesión de cardio: lo que ve el atleta, la vista
// previa del editor, las tarjetas del calendario, el MCP y los avisos sale de
// aquí, con los mismos textos. El componente que lo pinta no calcula nada.
// Diseño §4.2 y §5.
//
// JS puro y sin alias: lo importan la web, el MCP (Deno) y las pruebas de node.

import {
  SEPARATOR, formatClock, formatDecimal, formatDistance, formatDuration, formatTotalDistance, formatTotalDuration, joinDot, plural,
} from './plan-format.js'
import { cardioPlanInput, expandSteps, readCardioPlan } from './plan-model.js'
import { computePlanEstimate, estimateStepTime, resolveCardioTotals } from './plan-totals.js'
import { formatTarget, hasTargetFigures, joinDurationAndTarget, softTextLevel, targetLevel } from './plan-targets.js'
import { resolveCardioCategory } from './taxonomy.js'

/**
 * @typedef {import('./plan-model.js').CardioPlanInput} CardioPlanInput
 * @typedef {import('./plan-model.js').CardioPlanV2} CardioPlanV2
 * @typedef {import('./plan-model.js').CardioStep} CardioStep
 * @typedef {import('./plan-model.js').CardioRepeat} CardioRepeat
 * @typedef {import('./plan-model.js').CardioSection} CardioSection
 * @typedef {import('./plan-model.js').CardioPlanSource} CardioPlanSource
 * @typedef {import('./plan-targets.js').CardioTarget} CardioTarget
 * @typedef {import('./plan-targets.js').CardioPlanContext} CardioPlanContext
 * @typedef {import('./plan-totals.js').CardioPlanEstimate} CardioPlanEstimate
 * @typedef {import('./plan-totals.js').CardioTotalStatus} CardioTotalStatus
 * @typedef {import('./taxonomy.js').CardioCategory} CardioCategory
 *
 * Tono de color de un paso: `zone` usa el color de su nivel (los de `zones.ts`);
 * `work` el azul de marca; `recovery` un tono claro; `rest` gris con trazo
 * discontinuo; `station` violeta.
 * @typedef {'zone' | 'work' | 'recovery' | 'rest' | 'station'} CardioStepTone
 *
 * @typedef {object} CardioStepRow
 * @property {'step'} kind
 * @property {string} id
 * @property {CardioStepTone} tone
 * @property {0 | 1 | 2 | 3 | 4 | 5} level
 * @property {string | null} label     nombre propio del paso, delante de la línea («Entre series»)
 * @property {string} main            «3 km a 4:24–4:28/km», «Recupera 300 m en 2 min · trote suave»
 * @property {string[]} targets       el resto de objetivos, una línea cada uno
 * @property {string | null} note     nota del paso, en su propia línea
 *
 * @typedef {object} CardioRepeatRow
 * @property {'repeat'} kind
 * @property {string} id
 * @property {string} header          «3 veces:», «2 series de:», «EMOM 12 min · un ejercicio por minuto:»
 * @property {string | null} footer   «Sin recuperación tras la última»
 * @property {Array<CardioStepRow | CardioRepeatRow>} rows
 * @property {string | null} note
 *
 * @typedef {CardioStepRow | CardioRepeatRow} CardioViewRow
 *
 * @typedef {object} CardioViewSection
 * @property {string} id
 * @property {'warmup' | 'main' | 'cooldown'} kind
 * @property {string} title            «Calentamiento», «Parte principal» (o su título), «Vuelta a la calma»
 * @property {string | null} totalText tiempo del bloque si es exacto
 * @property {string | null} note
 * @property {CardioViewRow[]} rows
 *
 * @typedef {object} CardioViewTotal
 * @property {string | null} text      texto que se muestra («≈ 13 km»); null si no se muestra
 * @property {CardioTotalStatus} status estado del cálculo de los pasos (en texto libre, `exact` si hay cifra escrita)
 * @property {boolean} declared        el texto es el total previsto del entrenador
 * @property {number | null} value     m o s de la cifra mostrada como total (null si es parcial o no hay)
 *
 * @typedef {object} CardioSessionView
 * @property {CardioPlanSource} source
 * @property {CardioCategory} category
 * @property {string} title
 * @property {string | null} metricsText   «≈ 13 km · ≈ 1 h 10 min», «8 km de carrera + 8 estaciones»
 * @property {string | null} mainSetText   «3 × 3 km a 4:24–4:28/km», «EMOM 12 min»
 * @property {string | null} message       indicaciones para el atleta
 * @property {boolean} messageLong         más de 250 caracteres: se pliegan
 * @property {string | null} freeText      el entrenamiento en texto libre
 * @property {CardioViewSection[]} sections
 * @property {string | null} notes         notas del entrenador
 * @property {Array<{ weight: number, level: 0 | 1 | 2 | 3 | 4 | 5, tone: CardioStepTone }>} chart
 * @property {CardioPlanEstimate | null} estimate
 * @property {{ distance: CardioViewTotal, duration: CardioViewTotal }} totals
 */

/** Más de estos caracteres y las indicaciones se pliegan. */
export const LONG_MESSAGE_CHARS = 250

const SECTION_TITLES = { warmup: 'Calentamiento', main: 'Parte principal', cooldown: 'Vuelta a la calma' }
const STROKES = { free: 'crol', back: 'espalda', breast: 'braza', fly: 'mariposa', im: 'estilos', choice: 'libre elección' }
const EQUIPMENT = { pull_buoy: 'pull buoy', paddles: 'palas', fins: 'aletas', snorkel: 'tubo', kickboard: 'tabla' }

function trimOrNull(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text || null
}

// --- Textos de los pasos ---------------------------------------------------

function durationText(step, sport, { station = false } = {}) {
  const duration = step.duration ?? { type: 'open' }
  const value = Number(duration.value)
  switch (duration.type) {
    case 'distance': return formatDistance(value, { sport, meters: station })
    case 'time': return formatDuration(value)
    case 'reps': return `${formatDecimal(value, 0)} rep`
    case 'calories': return `${formatDecimal(value, 0)} cal`
    case 'hr_below': return `hasta bajar de ${formatDecimal(value, 0)} ppm`
    default: return null
  }
}

function targetTexts(targets, env, style = 'full') {
  return targets.map((target) => formatTarget(target, { sport: env.sport, context: env.context, style })).filter(Boolean)
}

function swimText(step) {
  const swim = step.swim
  if (!swim) return null
  const equipment = (swim.equipment ?? []).map((item) => EQUIPMENT[item] ?? item)
  return joinDot([
    swim.stroke ? STROKES[swim.stroke] ?? swim.stroke : null,
    swim.drill ? `técnica: ${swim.drill}` : null,
    equipment.length ? `con ${equipment.join(', ')}` : null,
  ]) || null
}

function loadText(step) {
  const kg = step.load?.kg
  const height = step.height_m
  const weight = kg ? `${step.load.count && step.load.count > 1 ? `${step.load.count} × ` : ''}${formatDecimal(kg, 1)} kg` : null
  if (weight && height) return `${weight} a ${formatDecimal(height, 1)} m`
  if (height) return `a ${formatDecimal(height, 1)} m`
  return weight
}

/**
 * Textos de un paso para la ficha y la vista previa.
 * @param {CardioStep} step
 * @param {{ sport: string, context: CardioPlanContext | null }} env
 * @returns {{ label: string | null, main: string, targets: string[] }}
 */
export function stepTexts(step, env) {
  const targets = step.targets ?? []
  const extra = swimText(step)
  switch (step.type) {
    case 'recovery': {
      const time = targets.find((target) => target.type === 'time' && hasTargetFigures(target))
      const rest = targets.filter((target) => target !== time)
      const head = [step.label ?? 'Recupera', durationText(step, env.sport), time ? formatTarget(time, env) : null].filter(Boolean).join(' ')
      return { label: null, main: joinDot([head, ...targetTexts(rest, env)]), targets: extra ? [extra] : [] }
    }
    case 'rest': {
      const head = ['Descanso', durationText(step, env.sport)].filter(Boolean).join(' ')
      return { label: step.label ?? null, main: joinDot([head, ...targetTexts(targets, env)]), targets: [] }
    }
    case 'station': {
      const name = step.exercise?.name ?? step.label ?? 'Estación'
      const label = step.exercise?.name && step.label && step.label !== step.exercise.name ? step.label : null
      return { label, main: joinDot([name, durationText(step, env.sport, { station: true }), loadText(step), ...targetTexts(targets, env)]), targets: [] }
    }
    case 'other': {
      const main = joinDot([step.label, durationText(step, env.sport), ...targetTexts(targets, env)]) || 'Sin duración fija'
      return { label: null, main, targets: extra ? [extra] : [] }
    }
    default: {
      const [primary, ...others] = targets
      const base = durationText(step, env.sport) ?? 'Sin duración fija'
      const main = primary ? joinDurationAndTarget(base, primary, formatTarget(primary, env)) : base
      return { label: step.label ?? null, main, targets: [...targetTexts(others, env), ...(extra ? [extra] : [])] }
    }
  }
}

/**
 * Intensidad de un paso para la barra y el color de la fila (diseño §2.3).
 * @param {CardioStep} step
 * @param {{ sport: string, context: CardioPlanContext | null, soft: boolean, sectionKind: string, inRepeat: boolean }} env
 * @returns {{ level: 0 | 1 | 2 | 3 | 4 | 5, tone: CardioStepTone }}
 */
export function stepIntensity(step, env) {
  if (step.type === 'rest') return { level: 0, tone: 'rest' }
  const station = step.type === 'station'
  for (const target of step.targets ?? []) {
    const level = targetLevel(target, { context: env.context, sport: env.sport })
    if (level !== null) return { level: /** @type {1|2|3|4|5} */ (level), tone: station ? 'station' : 'zone' }
  }
  const texts = [...(step.targets ?? []).filter((target) => !hasTargetFigures(target)).map((target) => target.text), step.label]
  for (const text of texts) {
    const level = softTextLevel(text)
    if (level !== null) return { level, tone: station ? 'station' : 'zone' }
  }
  if (station) return { level: 3, tone: 'station' }
  if (env.sectionKind === 'warmup' || env.sectionKind === 'cooldown') return { level: 1, tone: 'zone' }
  if (step.type === 'recovery' || step.type === 'other') return { level: 1, tone: 'recovery' }
  // Un trabajo sin dato no se pinta como duro en una sesión de tipo suave.
  if (env.inRepeat) return env.soft ? { level: 3, tone: 'work' } : { level: 4, tone: 'work' }
  return { level: env.soft ? 2 : 3, tone: 'zone' }
}

// --- Repeticiones ----------------------------------------------------------

function containsRepeat(repeat) {
  return repeat.items.some((item) => item.type === 'repeat')
}

function repeatTotalSeconds(repeat) {
  const interval = Number(repeat.interval_s) || 0
  const times = repeat.times ?? 1
  if (repeat.format === 'emom') return repeat.interval_scope === 'round' ? times * interval : times * repeat.items.length * interval
  return times * interval
}

/**
 * Cabecera de una repetición: «3 veces:», «2 series de:», «10 veces, salida cada 1:45:»,
 * «EMOM 12 min · un ejercicio por minuto:», «EMOM 12 min · cada minuto:»,
 * «AMRAP 20 min · máximo de rondas:», «3 rondas por tiempo (límite 25 min):».
 * @param {CardioRepeat} repeat
 * @returns {string}
 */
export function repeatHeader(repeat) {
  const times = repeat.times ?? 1
  const title = repeat.title ? `${repeat.title} · ` : ''
  switch (repeat.format) {
    case 'emom': {
      const interval = Number(repeat.interval_s) || 0
      const every = interval === 60 ? 'minuto' : formatClock(interval)
      const scope = repeat.interval_scope === 'round'
        ? (interval === 60 ? 'cada minuto' : `cada ${every}`)
        : (interval === 60 ? 'un ejercicio por minuto' : `un ejercicio cada ${every}`)
      return `${title}EMOM ${formatDuration(repeatTotalSeconds(repeat))} · ${scope}:`
    }
    case 'amrap':
      return `${title}AMRAP ${repeat.time_cap_s ? formatDuration(repeat.time_cap_s) : 'sin límite'} · máximo de rondas:`
    case 'for_time':
      return `${title}${plural(times, 'ronda', 'rondas')} por tiempo${repeat.time_cap_s ? ` (límite ${formatDuration(repeat.time_cap_s)})` : ''}:`
    default: {
      const count = containsRepeat(repeat) ? `${plural(times, 'serie', 'series')} de` : `${times} ${times === 1 ? 'vez' : 'veces'}`
      return `${title}${count}${repeat.interval_s ? `, salida cada ${formatClock(repeat.interval_s)}` : ''}:`
    }
  }
}

/**
 * Pie de una repetición: solo si en la última vuelta no se hace la
 * recuperación o el descanso del final.
 * @param {CardioRepeat} repeat
 * @returns {string | null}
 */
export function repeatFooter(repeat) {
  if (!repeat.skip_last_recovery || repeat.format === 'emom' || repeat.format === 'amrap') return null
  const last = repeat.items[repeat.items.length - 1]
  if (!last || last.type === 'repeat') return null
  if (last.type === 'recovery') return 'Sin recuperación tras la última'
  if (last.type === 'rest') return 'Sin descanso tras la última'
  return null
}

function buildRows(items, env, inRepeat) {
  return items.map((item) => {
    if (item.type === 'repeat') {
      return /** @type {CardioRepeatRow} */ ({
        kind: 'repeat', id: item.id, header: repeatHeader(item), footer: repeatFooter(item),
        rows: buildRows(item.items, env, true), note: item.notes ?? null,
      })
    }
    const texts = stepTexts(item, env)
    const intensity = stepIntensity(item, { ...env, inRepeat })
    return /** @type {CardioStepRow} */ ({
      kind: 'step', id: item.id, tone: intensity.tone, level: intensity.level,
      label: texts.label, main: texts.main, targets: texts.targets, note: item.notes ?? null,
    })
  })
}

// --- Textos cortos (tarjetas) ---------------------------------------------

function shortExerciseName(name) {
  // «Wall balls» → «wall balls»; «SkiErg» se queda igual.
  return /^[A-ZÁÉÍÓÚÑ][^A-ZÁÉÍÓÚÑ]*$/.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name
}

function shortStep(step, env, withTarget) {
  const duration = durationText(step, env.sport, { station: step.type === 'station' })
  switch (step.type) {
    // Una estación sin ejercicio (las antiguas de texto) no dice nada en una tarjeta.
    case 'station': return step.exercise?.name || step.label ? shortExerciseName(step.exercise?.name ?? step.label) : null
    case 'other': return step.label ?? 'otro'
    case 'rest': return ['descanso', duration].filter(Boolean).join(' ')
    case 'recovery': return [step.label ?? 'recupera', duration].filter(Boolean).join(' ')
    default: {
      const base = duration ?? step.label ?? 'libre'
      const primary = withTarget ? (step.targets ?? [])[0] : null
      return primary ? joinDurationAndTarget(base, primary, formatTarget(primary, { ...env, style: 'short' }), { style: 'short' }) : base
    }
  }
}

/**
 * Texto corto de un paso o una repetición: «3 × 3 km a 4:24–4:28/km»,
 * «2 × (5 × 400 m)», «10 × 100 m / 1:45», «4 × (1 km + wall balls)», «EMOM 12 min».
 * @param {CardioStep | CardioRepeat} item
 * @param {{ sport: string, context: CardioPlanContext | null }} env
 * @param {{ withTarget?: boolean }} [options]
 * @returns {string | null} null en una estación antigua sin ejercicio
 */
export function shortItemText(item, env, { withTarget = true } = {}) {
  if (item.type !== 'repeat') return shortStep(item, env, withTarget)
  const times = item.times ?? 1
  if (item.format === 'emom') return `EMOM ${formatDuration(repeatTotalSeconds(item))}`
  if (item.format === 'amrap') return item.time_cap_s ? `AMRAP ${formatDuration(item.time_cap_s)}` : 'AMRAP'
  if (item.format === 'for_time') return `${plural(times, 'ronda', 'rondas')} por tiempo`
  const work = item.items.filter((child) => child.type === 'repeat' || !['recovery', 'rest'].includes(child.type))
  const parts = (work.length ? work : item.items)
  const single = parts.length === 1 && parts[0].type !== 'repeat'
  const innerParts = parts.map((child) => shortItemText(child, env, { withTarget: withTarget && single }))
  const inner = innerParts.map((part) => part ?? 'estación').join(' + ')
  const text = `${times} × ${single ? inner : `(${inner})`}`
  return item.interval_s ? `${text} / ${formatClock(item.interval_s)}` : text
}

function buildMainSetText(plan, env) {
  if (!plan) return null
  const items = plan.sections.filter((section) => section.kind === 'main').flatMap((section) => section.items)
  if (!items.length) return null
  if (items.length <= 3) {
    const parts = items.map((item) => shortItemText(item, env))
    return parts.every(Boolean) ? parts.join(' + ') : null
  }
  const repeat = items.find((item) => item.type === 'repeat')
  return repeat ? `${shortItemText(repeat, env)} + …` : null
}

// --- Totales ---------------------------------------------------------------

function totalDistanceText(choice, estimate, sport) {
  if (choice.status === 'exact' || choice.status === 'declared' || choice.status === 'estimated') {
    const approx = choice.status !== 'exact'
    return `${approx ? '≈ ' : ''}${formatTotalDistance(/** @type {number} */ (choice.value), { sport, approx })}`
  }
  if (choice.status === 'partial' && estimate?.distance_m) {
    const parts = [formatTotalDistance(estimate.distance_m, { sport })]
    if (estimate.distance_missing_s > 0) parts.push(`${formatTotalDuration(estimate.distance_missing_s)} por tiempo`)
    if (estimate.distance_missing_open > 0) parts.push('tramo libre')
    return parts.join(' + ')
  }
  return null
}

function totalDurationText(choice) {
  if (choice.status === 'exact') return formatTotalDuration(/** @type {number} */ (choice.value))
  if (choice.status === 'declared' || choice.status === 'estimated') return `≈ ${formatTotalDuration(/** @type {number} */ (choice.value), { approx: true })}`
  return null
}

function hybridDistanceText(choice, estimate) {
  if (choice.status === 'declared' || !estimate) return null
  const run = estimate.run_distance_m ?? 0
  const stations = estimate.station_count
  if (!stations) return null
  return [run > 0 ? `${formatTotalDistance(run)} de carrera` : null, plural(stations, 'estación', 'estaciones')].filter(Boolean).join(' + ')
}

function sectionTotalText(section, plan, context) {
  const estimate = computePlanEstimate({ ...plan, declared: undefined, sections: [section] }, context)
  return estimate.duration_status === 'exact' && estimate.duration_s ? formatTotalDuration(estimate.duration_s) : null
}

function chartWeight(occurrence, env) {
  const time = estimateStepTime(occurrence.step, { ...env, sectionKind: occurrence.sectionKind })
  if (time.seconds) return Math.round(time.seconds)
  if (occurrence.windowS) return occurrence.windowS
  const duration = occurrence.step.duration
  if (duration?.type === 'distance' && duration.value) {
    // Solo para dibujar la barra, nunca para totales.
    const secondsPerMeter = env.sport === 'swim' ? 1.2 : env.sport === 'bike' ? 0.12 : 0.3
    return Math.max(10, Math.round(duration.value * secondsPerMeter))
  }
  return occurrence.step.type === 'station' ? 120 : 60
}

function buildChart(plan, env) {
  /** @type {CardioSessionView['chart']} */
  const chart = []
  for (const occurrence of expandSteps(plan)) {
    const { level, tone } = stepIntensity(occurrence.step, { ...env, sectionKind: occurrence.sectionKind, inRepeat: occurrence.inRepeat })
    const weight = chartWeight(occurrence, env)
    const last = chart[chart.length - 1]
    if (last && last.level === level && last.tone === tone && !occurrence.inRepeat) last.weight += weight
    else chart.push({ weight, level, tone })
  }
  return chart
}

// --- Vista -----------------------------------------------------------------

/**
 * Vista de una sesión, lista para pintar. La misma fila da la misma vista en
 * los dos lados: las cifras de zona y el ritmo suave salen solo del `context`
 * guardado en la fila. Pura y sin escribir nada.
 *
 * @param {Partial<CardioPlanInput> | Record<string, any> | null | undefined} input salida de `cardioPlanInput` (o la fila preparada para guardar)
 * @returns {CardioSessionView}
 */
export function buildCardioSessionView(input) {
  const row = cardioPlanInput(input)
  const read = readCardioPlan(row)
  const category = resolveCardioCategory(row)
  const totals = resolveCardioTotals(read, row)
  const plan = read.plan
  const context = read.source === 'steps' ? plan?.context ?? null : null
  const env = { sport: category.sport, context, soft: category.soft }
  const estimate = totals.estimate

  const distanceText = (category.sport === 'hybrid' ? hybridDistanceText(totals.distance, estimate) : null)
    ?? totalDistanceText(totals.distance, estimate, category.sport)
  const durationText = totalDurationText(totals.duration)
  const structure = row.structure && typeof row.structure === 'object' ? row.structure : {}

  return {
    source: read.source,
    category,
    title: trimOrNull(row.name) ?? (category.sport === 'other' ? category.label : category.typeLabel ?? category.sportLabel),
    metricsText: joinDot([distanceText, durationText]) || null,
    mainSetText: buildMainSetText(plan, env),
    message: read.message,
    messageLong: (read.message?.length ?? 0) > LONG_MESSAGE_CHARS,
    freeText: read.freeText,
    sections: (plan?.sections ?? []).map((section) => ({
      id: section.id,
      kind: section.kind,
      title: section.kind === 'main' ? section.title ?? SECTION_TITLES.main : SECTION_TITLES[section.kind],
      totalText: plan ? sectionTotalText(section, plan, context) : null,
      note: section.notes ?? null,
      rows: buildRows(section.items, { ...env, sectionKind: section.kind }, false),
    })),
    notes: trimOrNull(row.coach_notes) ?? trimOrNull(row.notes) ?? trimOrNull(structure.notes),
    chart: plan ? buildChart(plan, env) : [],
    estimate,
    totals: {
      distance: { text: distanceText, status: totals.distance.computed, declared: totals.distance.status === 'declared', value: totals.distance.value },
      duration: { text: durationText, status: totals.duration.computed, declared: totals.duration.status === 'declared', value: totals.duration.value },
    },
  }
}

/**
 * Vista de una fila de la base de datos para un público: el atleta no recibe
 * los datos internos del bloque de IA.
 * @param {Record<string, any> | null | undefined} row
 * @param {{ audience?: 'athlete' | 'coach' }} [options]
 * @returns {CardioSessionView}
 */
export function cardioSessionViewForRow(row, { audience = 'coach' } = {}) {
  return buildCardioSessionView(cardioPlanInput(row, { audience }))
}

function isShownTotal(total) {
  return Boolean(total.text) && (total.declared || total.status === 'exact' || total.status === 'estimated')
}

/**
 * Etiqueta del aviso «Hoy toca» (diseño §5.6): `{nombre} · {tiempo}` si el
 * tiempo es exacto, previsto o estimado; si no, `{nombre} · {distancia}` si la
 * distancia lo es; si no, el nombre.
 * @param {CardioSessionView} view
 * @returns {string}
 */
export function cardioNotificationLabel(view) {
  if (isShownTotal(view.totals.duration)) return `${view.title}${SEPARATOR}${view.totals.duration.text}`
  if (isShownTotal(view.totals.distance)) return `${view.title}${SEPARATOR}${view.totals.distance.text}`
  return view.title
}

function rowLines(rows, indent) {
  const lines = []
  for (const row of rows) {
    if (row.kind === 'repeat') {
      lines.push(`${indent}${row.header}`)
      lines.push(...rowLines(row.rows, `${indent}  `))
      if (row.footer) lines.push(`${indent}  ${row.footer}`)
      if (row.note) lines.push(...row.note.split('\n').map((line) => `${indent}  ${line}`))
      continue
    }
    const main = row.label && /^(Descanso|Recupera)\b/.test(row.main) ? row.main.charAt(0).toLowerCase() + row.main.slice(1) : row.main
    lines.push(`${indent}- ${row.label ? `${row.label}: ` : ''}${main}`)
    for (const target of row.targets) lines.push(`${indent}  ${target}`)
    if (row.note) lines.push(...row.note.split('\n').map((line) => `${indent}  ${line}`))
  }
  return lines
}

/**
 * Líneas de texto de la vista, exactamente lo que ve el atleta. Las usan el
 * MCP (`athlete_view`), el contexto de la IA y el paso de «Por pasos» a «Texto».
 * @param {CardioSessionView} view
 * @param {{ header?: boolean, notes?: boolean }} [options] `header: false` quita categoría, nombre y totales
 * @returns {string[]}
 */
export function cardioViewToLines(view, { header = true, notes = true } = {}) {
  const lines = []
  if (header) {
    lines.push(view.category.label, view.title)
    if (view.metricsText) lines.push(view.metricsText)
  }
  if (view.message) lines.push(`Indicaciones: ${view.message}`)
  if (view.freeText) lines.push(...view.freeText.split('\n'))
  for (const section of view.sections) {
    lines.push(`${section.title}${section.totalText ? `${SEPARATOR}${section.totalText}` : ''}`)
    if (section.note) lines.push(...section.note.split('\n').map((line) => `  ${line}`))
    lines.push(...rowLines(section.rows, ''))
  }
  if (notes && view.notes) lines.push(`Notas del entrenador: ${view.notes}`)
  return lines
}

/**
 * La vista como un solo texto (líneas unidas con saltos de línea).
 * @param {CardioSessionView} view
 * @param {{ header?: boolean, notes?: boolean }} [options]
 * @returns {string}
 */
export function cardioViewToText(view, options = {}) {
  return cardioViewToLines(view, options).join('\n')
}
