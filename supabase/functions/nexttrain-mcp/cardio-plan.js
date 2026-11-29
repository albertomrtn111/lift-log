// Entrada y salida del plan de cardio en el MCP (0.28.0). La preparación, la
// lectura y la vista son las de la web (src/lib/cardio/*), así que lo que
// guarda y enseña el MCP es lo mismo que guarda y enseña la app.
//
// - Entrada por pasos (v2): `sections`, o un esqueleto (`preset`), o los
//   `blocks` del contrato antiguo, que se convierten a pasos y se guardan en v2.
// - Entrada en texto libre (`planning_mode: quick`): sin cambios.
// - `editable_plan`: solo claves del esquema de entrada, con los ids, para que
//   `get` → `update(editable_plan)` deje el mismo plan guardado.

import { cardioPlanInput, fromV1Blocks, readCardioPlan } from '../../../src/lib/cardio/plan-model.js'
import { resolveCardioTotals } from '../../../src/lib/cardio/plan-totals.js'
import { buildCardioPreset } from '../../../src/lib/cardio/plan-presets.js'
import { prepareCardioPlan } from '../../../src/lib/cardio/plan-write.js'
import { cardioSessionViewForRow, cardioViewToLines } from '../../../src/lib/cardio/session-view.js'
import { cardioSportDef, resolveCardioSportAndType } from '../../../src/lib/cardio/taxonomy.js'
import { cardioSessionMetrics } from '../../../src/lib/cardio/structure.js'
import { positiveOrNull } from '../../../src/lib/cardio/plan-format.js'

const BLOCK_LABELS = {
  warmup: 'Calentamiento',
  continuous: 'Continuo',
  intervals: 'Series',
  cooldown: 'Vuelta a la calma',
  station: 'Estación',
}

function positive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function trimOrUndefined(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** Bloque del contrato antiguo del MCP → bloque v1 nativo (sin copiar la etiqueta en la descripción). */
export function normalizeBlock(block, index) {
  if (!block || !BLOCK_LABELS[block.type]) throw new Error(`Bloque ${index + 1}: indica el tipo.`)
  for (const key of ['recovery_seconds', 'recovery_distance_m']) if (block[key] != null && (!Number.isFinite(block[key]) || block[key] < 0)) throw new Error(`Bloque ${index + 1}: recuperación no válida.`)
  const interval = block.type === 'intervals'
  if (interval) {
    if (!Number.isInteger(block.repetitions) || block.repetitions < 1) {
      throw new Error(`Bloque ${index + 1}: indica repetitions para las series.`)
    }
    if (!positive(block.distance_per_rep_m) && !positive(block.duration_per_rep_seconds)) {
      throw new Error(`Bloque ${index + 1}: indica distance_per_rep_m o duration_per_rep_seconds.`)
    }
    if (block.distance_m !== undefined || block.duration_min !== undefined) {
      throw new Error(`Bloque ${index + 1}: las series usan distancia o tiempo por repetición, no totales del bloque.`)
    }
    if (block.recovery_type === 'passive' && positive(block.recovery_distance_m)) {
      throw new Error(`Bloque ${index + 1}: una pausa parada no puede tener distancia. Elige recuperación activa.`)
    }
  } else if (['repetitions', 'distance_per_rep_m', 'duration_per_rep_seconds', 'recovery_seconds', 'recovery_distance_m', 'recovery_type', 'recovery_after_last_rep', 'recovery_target_pace'].some(key => block[key] !== undefined)) {
    throw new Error(`Bloque ${index + 1}: solo los intervalos admiten repeticiones y recuperación.`)
  } else if (!positive(block.distance_m) && !positive(block.duration_min) && !block.target_pace && !block.target_hr && !block.target_rpe) {
    throw new Error(`Bloque ${index + 1}: indica distance_m, duration_min o un objetivo medible.`)
  }

  const native = { id: block.id || `mcp-block-${index + 1}`, type: block.type, label: block.label || BLOCK_LABELS[block.type] }
  const description = trimOrUndefined(block.description)
  if (description) native.description = description
  if (trimOrUndefined(block.notes)) native.notes = block.notes.trim()
  if (interval) {
    native.sets = block.repetitions
    if (positive(block.distance_per_rep_m)) native.workDistance = block.distance_per_rep_m / 1000
    if (positive(block.duration_per_rep_seconds)) native.workDuration = block.duration_per_rep_seconds / 60
    if (positive(block.recovery_seconds)) native.restDuration = block.recovery_seconds / 60
    if (positive(block.recovery_distance_m)) native.restDistance = block.recovery_distance_m / 1000
    native.restAfterLastRep = block.recovery_after_last_rep === true
    native.restType = block.recovery_type ?? (native.restDistance ? 'active' : 'passive')
    if (block.recovery_target_pace) native.restTargetPace = block.recovery_target_pace
    if (block.target_pace) native.workTargetPace = block.target_pace
    if (block.target_hr) native.workTargetHR = block.target_hr
    if (block.target_rpe) native.workTargetRpe = block.target_rpe
  } else {
    if (positive(block.distance_m)) native.distance = block.distance_m / 1000
    if (positive(block.duration_min)) native.duration = block.duration_min
    if (block.target_pace) native.targetPace = block.target_pace
    if (block.target_hr) native.targetHR = block.target_hr
    if (block.target_rpe) native.targetRpe = block.target_rpe
  }
  return native
}

/** Bloques del contrato antiguo → bloques de sesión por pasos. */
export function sectionsFromMcpBlocks(blocks, sport) {
  return fromV1Blocks(blocks.map(normalizeBlock), { sport })
}

// Comodidad del MCP: en rondas y por tiempo, sin decirlo, no se hace la
// recuperación final (4 repeticiones = 3 recuperaciones), como en el contrato antiguo.
function withRepeatDefaults(items) {
  return (items ?? []).map((item) => {
    if (item?.type !== 'repeat') return item
    const format = item.format ?? 'rounds'
    return {
      ...item,
      skip_last_recovery: item.skip_last_recovery ?? (format === 'rounds' || format === 'for_time'),
      items: withRepeatDefaults(item.items),
    }
  })
}

function withSectionDefaults(sections) {
  return (sections ?? []).map((section) => ({ ...section, items: withRepeatDefaults(section.items) }))
}

/**
 * Deporte y tipo pedidos: `sport` y `session_type`, o como antes `activity_type`
 * y `training_type` leídos con la taxonomía («hyrox», «umbral», «tirada larga»).
 * @returns {{ sport: string, sessionType: string | null } | null} null si no se pide nada
 */
export function requestedSport(input) {
  if (input.sport) {
    if (!cardioSportDef(input.sport)) throw new Error('sport: usa run, bike, swim, hybrid u other.')
    return { sport: input.sport, sessionType: input.session_type ?? null }
  }
  if (input.activity_type || input.training_type) {
    const resolved = resolveCardioSportAndType({ training_type: input.training_type ?? null, activity_type: input.activity_type ?? null })
    return { sport: resolved.sport, sessionType: input.session_type ?? resolved.sessionType }
  }
  return input.session_type ? { sport: null, sessionType: input.session_type } : null
}

function targetDistanceKm(input) {
  if (input.target_distance_m != null && input.target_distance_km != null && Math.abs(input.target_distance_m - input.target_distance_km * 1000) > 2) {
    throw new Error('target_distance_m y target_distance_km no coinciden; usa una sola unidad.')
  }
  return input.target_distance_m != null ? input.target_distance_m / 1000 : input.target_distance_km
}

/**
 * Borrador para `prepareCardioPlan` a partir de la entrada del MCP y, al
 * editar, del plan guardado (`existing`, el editable_plan de la fila).
 * @param {any} input entrada de la herramienta
 * @param {{ existing?: any, context?: any, name?: string | null }} [options]
 * @returns {{ draft: any, mode: 'quick' | 'structured', notices: string[], suggestedName: string | null }}
 */
export function cardioDraftFromInput(input, { existing = null, context = null, name = null } = {}) {
  const sources = ['sections', 'blocks', 'preset'].filter((key) => input[key] !== undefined)
  if (sources.length > 1) throw new Error(`Envía solo una de estas: ${sources.join(', ')}.`)
  const mode = input.planning_mode ?? (sources.length ? 'structured' : existing?.planning_mode ?? null)
  if (mode !== 'quick' && mode !== 'structured') throw new Error('Indica planning_mode: quick (texto libre) o structured (por pasos).')

  const preset = input.preset ? buildCardioPreset(input.preset.key, { division: input.preset.division, category: input.preset.category, half: input.preset.half, context }) : null
  const requested = requestedSport(input)
  const sport = requested?.sport ?? preset?.sport ?? existing?.sport ?? 'run'
  const sameSport = sport === (existing?.sport ?? sport)
  const sessionType = requested?.sessionType
    ?? (preset?.sport === sport ? preset.sessionType : null)
    ?? (sameSport ? existing?.session_type ?? null : null)
  const distanceKm = targetDistanceKm(input)
  const notices = [...(preset?.notices ?? [])]
  const common = { coachNotes: input.coach_notes, customName: name }

  if (mode === 'quick') {
    if (sources.length) throw new Error('El texto libre no admite pasos ni bloques; escribe la sesión en description.')
    if (input.target_pace?.trim()) throw new Error('En texto libre, incluye el ritmo en description, no en target_pace.')
    if (input.declared !== undefined || input.pool_length_m !== undefined) throw new Error('En texto libre, el total va en target_distance_km y target_duration_min.')
    const switching = existing && existing.planning_mode !== 'quick'
    const description = input.description ?? (switching ? undefined : existing?.description)
    if (!description?.trim()) throw new Error(switching ? 'Para pasar a texto libre, envía description con el entrenamiento.' : 'El texto libre requiere description.')
    const keep = existing && !switching
    return {
      mode,
      notices,
      suggestedName: null,
      draft: {
        ...common,
        structure: { mode: 'free_text', sport, sessionType },
        description: description.trim(),
        targetDistanceKm: distanceKm !== undefined ? distanceKm : keep ? existing.target_distance_km ?? null : null,
        targetDurationMin: input.target_duration_min !== undefined ? input.target_duration_min : keep ? existing.target_duration_min ?? null : null,
      },
    }
  }

  if (input.target_pace?.trim()) throw new Error('En el plan por pasos, el ritmo va en cada paso (targets), no en target_pace.')
  let sections
  if (input.sections !== undefined) sections = withSectionDefaults(input.sections)
  else if (input.blocks !== undefined) {
    if (!Array.isArray(input.blocks) || !input.blocks.length) throw new Error('blocks necesita al menos un bloque.')
    sections = sectionsFromMcpBlocks(input.blocks, sport)
  } else if (preset) sections = preset.sections
  else if (existing?.planning_mode === 'structured') sections = existing.sections
  else throw new Error('Para el plan por pasos envía sections (o un preset).')
  const replaced = sources.length > 0
  const pool = input.pool_length_m ?? preset?.pool_length_m ?? existing?.pool_length_m
  const declared = input.declared !== undefined
    ? input.declared
    : distanceKm != null || input.target_duration_min != null
      ? undefined
      : replaced ? undefined : existing?.declared
  return {
    mode,
    notices,
    suggestedName: preset?.name ?? null,
    draft: {
      ...common,
      structure: {
        sport,
        sessionType,
        ...(pool ? { pool_length_m: pool } : {}),
        ...(declared ? { declared } : {}),
        sections,
      },
      description: input.description ?? existing?.description ?? '',
      targetDistanceKm: distanceKm ?? null,
      targetDurationMin: input.target_duration_min ?? null,
    },
  }
}

function withoutHints(items) {
  return items.map((item) => {
    if (item.type === 'repeat') return { ...item, items: withoutHints(item.items) }
    if (!item.targets) return item
    return { ...item, targets: item.targets.map(({ hint: _hint, ...target }) => target) }
  })
}

/**
 * Plan editable de una fila guardada, solo con claves de la entrada del MCP
 * (diseño §8): sin `version`, `trainingType`, `estimate`, `context`, `blocks`
 * ni `aiPlan`. Las indicaciones ya van sin los resúmenes automáticos.
 * @param {Record<string, any>} row fila de cardio_sessions
 */
export function editableCardioPlan(row) {
  const input = cardioPlanInput(row)
  const read = readCardioPlan(input)
  const { sport, sessionType } = resolveCardioSportAndType(input)
  if (!read.plan) {
    return {
      planning_mode: 'quick', sport, session_type: sessionType, description: read.freeText ?? '',
      // Un 0 guardado es «sin dato»: así get → update no falla por él.
      target_distance_km: positiveOrNull(input.target_distance_km), target_duration_min: positiveOrNull(input.target_duration_min),
    }
  }
  const totals = resolveCardioTotals(read, input)
  const declared = {
    distance_m: totals.distance.status === 'declared' ? totals.distance.value : null,
    duration_s: totals.duration.status === 'declared' ? totals.duration.value : null,
  }
  return {
    planning_mode: 'structured',
    sport,
    session_type: sessionType,
    description: read.message ?? '',
    ...(read.plan.pool_length_m ? { pool_length_m: read.plan.pool_length_m } : {}),
    ...(declared.distance_m !== null || declared.duration_s !== null ? { declared } : {}),
    sections: read.plan.sections.map((section) => ({ ...section, items: withoutHints(section.items) })),
  }
}

/** 2 si la fila guarda pasos; 1 si guarda bloques antiguos o texto libre. */
export function storedCardioVersion(row) {
  return readCardioPlan(cardioPlanInput(row)).source === 'steps' ? 2 : 1
}

/**
 * Lo que verá el atleta y los totales de una fila (guardada o por guardar).
 * @param {Record<string, any>} row
 */
export function cardioPlanOutput(row) {
  const view = cardioSessionViewForRow(row, { audience: 'athlete' })
  const metrics = cardioSessionMetrics(row)
  return {
    stored_version: storedCardioVersion(row),
    editable_plan: editableCardioPlan(row),
    athlete_view: cardioViewToLines(view),
    totals: {
      metrics_text: view.metricsText,
      main_set_text: view.mainSetText,
      distance_status: view.totals.distance.declared ? 'declared' : view.totals.distance.status,
      duration_status: view.totals.duration.declared ? 'declared' : view.totals.duration.status,
      estimate: view.estimate,
      // Los que cuentan, como en las listas: nunca una suma parcial.
      target_distance_km: metrics.distanceKm,
      target_duration_min: metrics.durationMin,
    },
  }
}

/** Resumen corto del plan para listas: «3 × 3 km a 4:24–4:28/km · ≈ 13 km · ≈ 1 h 10 min». */
export function cardioPlanSummary(row) {
  return cardioListItem(row, { plan: false }).plan_summary
}

/**
 * Prepara las columnas a guardar. `previous` es la fila guardada al editar.
 * @param {any} draft
 * @param {{ previous?: any, context?: any }} [options]
 * @returns {ReturnType<typeof prepareCardioPlan>}
 */
export function prepareMcpCardioPlan(draft, { previous = null, context = undefined } = {}) {
  return prepareCardioPlan(draft, { previous, context })
}

/**
 * Una sesión de cardio para listas (planificación, historial y resumen del
 * cliente): sin `structure` ni `planned_structure` en crudo; con `plan` (como
 * editable_plan), `plan_summary`, la categoría y los totales que cuentan
 * (nunca una suma parcial).
 * @param {Record<string, any>} row
 * @param {{ plan?: boolean }} [options] `plan: false` no añade el plan completo
 */
export function cardioListItem(row, { plan = true } = {}) {
  const { structure: _structure, planned_structure: _planned, ...rest } = row
  const view = cardioSessionViewForRow(row, { audience: 'athlete' })
  const metrics = cardioSessionMetrics(row)
  return {
    ...rest,
    category: view.category.label,
    target_distance_km: metrics.distanceKm,
    target_duration_min: metrics.durationMin,
    plan_summary: [view.mainSetText, view.metricsText].filter(Boolean).join(' · ') || null,
    ...(plan ? { plan: editableCardioPlan(row) } : {}),
  }
}
