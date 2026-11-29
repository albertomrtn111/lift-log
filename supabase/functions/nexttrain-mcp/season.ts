import { z } from 'npm:zod@4.3.6'
import { cardioSessionMetrics } from '../../../src/lib/cardio/structure.js'
import {
  SEASON_DISCIPLINES,
  aggregateSeasonVolume,
  measureFor,
  normalizeTargetValue,
  percentOf,
  seasonDiscipline,
  seasonSessionDiscipline,
  strengthTarget,
  targetAmount,
  targetColumn,
  weekTiming,
} from '../../../src/lib/season/volume.js'
import { loggedSetsFromRows, strengthWeekWarnings } from '../../../src/lib/season/strength.js'
import { NO_GROUP, OTHER_GROUPS, VOLUME_MUSCLE_GROUPS, catalogGroupOf, groupResolver, isTargetGroup, sortGroups } from '../../../src/lib/season/muscle-groups.js'
import { SEASON_STRENGTH_ENABLED } from '../../../src/lib/season/strength-flag.js'
import { buildStrengthSchedule } from './schedule.ts'
import { registerStrengthAdjustmentTools } from './strength-adjustments.ts'
import { keyLiftProgressFor, registerKeyLiftTools } from './season-key-lifts.ts'
import { adjustExercise, adjustmentFor, adjustmentIndex, describeAdjustment } from '../../../src/lib/training/week-adjustments.js'
import { loadSkippedDays } from './strength-skips.ts'
import {
  addDays,
  allRows,
  createToolRunner,
  type Db,
  defaultHelpers,
  idempotentWriteAnnotations,
  inBatches,
  isoDate,
  mondayOf,
  readOnlyAnnotations,
  resolveTimeZone,
  type Row,
  rows,
  toUtcDate,
  type ToolHelpers,
  writeAnnotations,
} from './shared.ts'

// Plan de temporada (pestaña Temporada de la app): objetivo de volumen por
// semana y disciplina, con fases y tipo de semana. Programado y realizado se
// calculan con src/lib/season/volume.js y strength.js, los mismos módulos que
// la app, para que las cifras coincidan con Temporada, Planificación y
// Analítica. La fuerza se mide en sesiones, series y RIR (NXT-190).

type Server = any

const disciplineEnum = z.enum(['run', 'bike', 'swim', 'strength', 'other'])
const weekTypeEnum = z.enum(['carga', 'descarga', 'test', 'competicion', 'transicion'])
const phaseTypeEnum = z.enum(['base', 'construccion', 'especifico', 'taper', 'competicion', 'transicion'])
const optionalCoachId = z.string().uuid().optional().describe('Solo hace falta si el entrenador pertenece a más de un espacio de trabajo.')

const targetValue = z.number().min(0).max(100000)
const LEGACY_MEASURE_HELP = 'Valores en la magnitud de cada disciplina: fuerza en sesiones; el resto en minutos (primary_unit time) o km (primary_unit distance).'
const MEASURE_HELP = 'El cardio va en minutos (primary_unit time) o km (primary_unit distance). La fuerza va en un número (sesiones, como siempre; conserva series y RIR) o en un objeto {sessions, sets, rir}: sets son las series de trabajo de la semana (todos los ejercicios; en una superserie cuenta cada ejercicio) y rir el RIR medio, de 0 a 10 en medios (1.5). En el objeto, una clave omitida se conserva y null la borra.'

const rirValue = z.number().min(0).max(10).refine((value) => Number.isInteger(value * 2), 'El RIR va de 0 a 10 en medios (por ejemplo 1.5).')
const strengthValue = z.strictObject({
  sessions: z.number().int().min(0).max(100).nullable().optional().describe('Sesiones de fuerza de la semana.'),
  sets: z.number().int().min(0).max(1000).nullable().optional().describe('Series de trabajo de la semana.'),
  rir: rirValue.nullable().optional().describe('RIR medio de la semana, de 0 a 10 en medios.'),
}).refine((value) => Object.keys(value).length > 0, 'Indica sessions, sets o rir.')

const strengthFocusEnum = z.enum(['hipertrofia', 'fuerza', 'potencia', 'pico', 'mantenimiento', 'recuperacion'])

/** Opciones de las herramientas de temporada: strength enciende las series y el RIR de la fase 1 (strength-flag.js) */
export type SeasonOptions = { strength: boolean }

/**
 * Esquemas de entrada. Con strength apagado son los de antes de la fase 1: la
 * fuerza solo en sesiones y las fases sin enfoque de fuerza.
 */
function seasonSchemas(strength: boolean) {
  const measureHelp = strength ? MEASURE_HELP : LEGACY_MEASURE_HELP
  // { run: 180, bike: null, strength: { sets: 58, rir: 1.5 } } → null borra el objetivo de esa disciplina.
  const targetsSchema = z.strictObject({
    run: targetValue.nullable().optional(),
    bike: targetValue.nullable().optional(),
    swim: targetValue.nullable().optional(),
    strength: (strength ? z.union([targetValue, strengthValue]) : targetValue).nullable().optional(),
    other: targetValue.nullable().optional(),
  })

  const weekChange = z.strictObject({
    week_number: z.number().int().min(1).max(60).optional().describe('Número de semana (1 = la primera). Indica week_number o week_start.'),
    week_start: isoDate.optional().describe('Lunes de la semana.'),
    week_type: weekTypeEnum.optional(),
    notes: z.string().trim().max(2000).nullable().optional().describe('null vacía la nota.'),
    targets: targetsSchema.optional().describe(`Objetivos de la semana; omitir una disciplina la conserva y null la borra. ${measureHelp}`),
    ...(strength ? { muscle_targets: muscleTargetsSchema.optional().describe(MUSCLE_HELP) } : {}),
  }).refine((week) => week.week_number !== undefined || week.week_start !== undefined, 'Indica week_number o week_start.')

  const phaseSchema = z.strictObject({
    name: z.string().trim().min(1).max(80),
    phase_type: phaseTypeEnum,
    from_week: z.number().int().min(1).max(60).describe('Semana en que empieza la fase (1 = la primera).'),
    to_week: z.number().int().min(1).max(60).describe('Semana en que termina la fase (incluida).'),
    focus: z.string().trim().max(500).optional(),
    ...(strength
      ? { strength_focus: strengthFocusEnum.optional().describe('Enfoque de fuerza del bloque: hipertrofia, fuerza, potencia, pico, mantenimiento o recuperacion.') }
      : {}),
  })

  return { measureHelp, targetsSchema, weekChange, phaseSchema }
}

const MUSCLE_HELP = 'Series objetivo de la semana por grupo muscular, un número por grupo: { "Cuádriceps": 14, "Pecho": 12 }. Solo el grupo principal de cada ejercicio; null borra el objetivo de ese grupo y omitirlo lo conserva. Grupos: Pecho, Espalda, Hombros, Bíceps, Tríceps, Cuádriceps, Isquiotibiales, Glúteos, Aductores, Gemelos, Tibial anterior y Abdomen.'
const muscleTargetsSchema = z.partialRecord(z.enum(VOLUME_MUSCLE_GROUPS as [string, ...string[]]), z.number().int().min(0).max(300).nullable())

// ---------------------------------------------------------------------------
// Lógica pura (exportada para las pruebas)
// ---------------------------------------------------------------------------

export function isMonday(date: string) {
  return toUtcDate(date).getUTCDay() === 1
}

export function weekStartOf(startDate: string, weekNumber: number) {
  return addDays(startDate, (weekNumber - 1) * 7)
}

export function targetList(targets: Row | undefined, { keepNull }: { keepNull: boolean }) {
  return Object.entries(targets ?? {})
    .filter(([, value]) => value !== undefined && (keepNull || value !== null))
    .map(([discipline, value]) => ({ discipline, value }))
}

/** Fases con semanas → fechas, validando que caben y no se solapan */
export function phasesToDates(phases: Row[], startDate: string, weekCount: number) {
  const sorted = [...phases].sort((a, b) => a.from_week - b.from_week)
  for (const [index, phase] of sorted.entries()) {
    if (phase.to_week < phase.from_week) throw new Error(`La fase «${phase.name}» termina antes de empezar.`)
    if (phase.to_week > weekCount) throw new Error(`La fase «${phase.name}» llega a la semana ${phase.to_week} y la temporada tiene ${weekCount}.`)
    if (index > 0 && phase.from_week <= sorted[index - 1].to_week) throw new Error('Las fases no pueden solaparse.')
  }
  return sorted.map((phase) => ({
    name: phase.name,
    phase_type: phase.phase_type,
    start_date: weekStartOf(startDate, phase.from_week),
    end_date: addDays(weekStartOf(startDate, phase.to_week), 6),
    focus: phase.focus ?? null,
    ...(phase.strength_focus ? { strength_focus: phase.strength_focus } : {}),
  }))
}

/** Cambios de semanas → {week_start, ...} validando que pertenecen a la temporada */
export function normalizeWeekChanges(changes: Row[], startDate: string, weekCount: number, disciplines: string[]) {
  const seen = new Set<string>()
  return changes.map((change) => {
    const weekStart = change.week_start ?? weekStartOf(startDate, change.week_number)
    if (change.week_start && change.week_number !== undefined && weekStartOf(startDate, change.week_number) !== change.week_start) {
      throw new Error(`week_number ${change.week_number} no corresponde al lunes ${change.week_start}.`)
    }
    if (!isMonday(weekStart)) throw new Error(`La semana debe indicarse por su lunes; ${weekStart} no lo es (lunes: ${mondayOf(weekStart)}).`)
    const number = Math.round((toUtcDate(weekStart).getTime() - toUtcDate(startDate).getTime()) / (7 * 86_400_000)) + 1
    if (number < 1 || number > weekCount) throw new Error(`La semana del ${weekStart} está fuera de la temporada (${weekCount} semanas desde ${startDate}).`)
    if (seen.has(weekStart)) throw new Error(`La semana del ${weekStart} aparece dos veces.`)
    seen.add(weekStart)
    const targets = targetList(change.targets, { keepNull: true })
    const foreign = targets.find((target) => !disciplines.includes(target.discipline))
    if (foreign) throw new Error(`La disciplina ${foreign.discipline} no está en la temporada (${disciplines.join(', ')}).`)
    const normalized: Row = { week_start: weekStart, week_number: number }
    if (change.week_type !== undefined) normalized.week_type = change.week_type
    if (change.notes !== undefined) normalized.notes = change.notes
    if (change.targets !== undefined) normalized.targets = targets
    if (change.muscle_targets !== undefined) {
      if (!disciplines.includes('strength')) throw new Error('La temporada no tiene fuerza: no admite series por grupo.')
      normalized.muscle_targets = muscleTargetList(change.muscle_targets)
    }
    return normalized
  })
}

/** { Cuádriceps: 14, Pecho: null } → [{ group, sets }] para la función SQL */
export function muscleTargetList(targets: Row | undefined) {
  return Object.entries(targets ?? {})
    .filter(([, sets]) => sets !== undefined)
    .map(([group, sets]) => ({ group, sets }))
}

/**
 * Series por grupo iguales en todas las semanas (base_muscle_targets) como
 * cambios de semana; las de week_changes mandan sobre la base.
 */
export function withBaseMuscleTargets(weekChanges: Row[], base: Row | undefined, startDate: string, weekCount: number) {
  const baseList = muscleTargetList(base).filter((target) => target.sets !== null)
  if (!baseList.length) return weekChanges
  const byWeek = new Map(weekChanges.map((change) => [change.week_start, change]))
  const result = [...weekChanges]
  for (let number = 1; number <= weekCount; number++) {
    const weekStart = weekStartOf(startDate, number)
    const change = byWeek.get(weekStart)
    if (change) {
      const own = new Set((change.muscle_targets ?? []).map((target: Row) => target.group))
      change.muscle_targets = [...baseList.filter((target) => !own.has(target.group)), ...change.muscle_targets ?? []]
    } else {
      result.push({ week_start: weekStart, week_number: number, muscle_targets: baseList })
    }
  }
  return result.sort((a, b) => a.week_start.localeCompare(b.week_start))
}

function phaseFor(phases: Row[], weekStart: string) {
  const weekEnd = addDays(weekStart, 6)
  return [...phases]
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .find((phase) => phase.start_date <= weekEnd && phase.end_date >= weekStart) ?? null
}

function rounded(value: number | null | undefined, measure: string) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null
  return measure === 'km' || measure === 'rir' ? Math.round(Number(value) * 10) / 10 : Math.round(Number(value))
}

/** Fuerza de una semana: sesiones (como siempre en target/planned/done), series y RIR */
function strengthCell(targetRow: Row | undefined, value: Row | undefined, withVolume: boolean, muscleTargets?: Row[]) {
  const target = strengthTarget(targetRow)
  const measureCell = (measure: 'sessions' | 'sets' | 'rir') => {
    const cell: Row = { target: target[measure] }
    if (withVolume) {
      cell.planned = measure === 'rir' ? rounded(value?.planned?.rir, 'rir') : rounded(value?.planned?.[measure] ?? 0, measure)
      cell.done = measure === 'rir' ? rounded(value?.done?.rir, 'rir') : rounded(value?.done?.[measure] ?? 0, measure)
    }
    return cell
  }
  // target/planned/done de la fuerza siguen siendo sesiones, como antes de las series y el RIR.
  const cell: Row = { ...measureCell('sessions'), sets: measureCell('sets'), rir: measureCell('rir') }
  if (withVolume) {
    if (value?.programNames?.length) cell.programs = value.programNames
    if (value?.doneEstimated) cell.sets.done_with_estimated_date = value.doneEstimated
    // Fase 3: ajustes de semana del programa, ya aplicados a lo programado
    if (value?.adjustments?.length) cell.adjustments = value.adjustments
  }
  const groups = muscleGroupCells(muscleTargets, value?.groups, withVolume)
  if (groups) cell.muscle_groups = groups
  return cell
}

/**
 * Series por grupo de una semana (fase 2): los grupos con objetivo o con series,
 * y aparte «Sin grupo» y «Otros grupos» (cuentan en el total, no por grupo).
 */
function muscleGroupCells(muscleTargets: Row[] | undefined, groups: Row | undefined, withVolume: boolean) {
  const targets = new Map<string, number>((muscleTargets ?? []).map((target: Row) => [target.muscle_group, Number(target.target_sets)]))
  const keys = sortGroups([...new Set([
    ...targets.keys(),
    ...(withVolume ? Object.entries(groups ?? {}).filter(([, value]) => (value as Row).planned > 0 || (value as Row).done > 0).map(([key]) => key) : []),
  ])])
  if (!keys.length) return null
  return Object.fromEntries(keys.map((key) => {
    const entry: Row = isTargetGroup(key) ? { target: targets.get(key) ?? null } : {}
    if (withVolume) {
      const value = groups?.[key]
      Object.assign(entry, { planned: value?.planned ?? 0, done: value?.done ?? 0, days: value?.days ?? 0 })
    }
    return [key === NO_GROUP ? 'sin_grupo' : key === OTHER_GROUPS ? 'otros_grupos' : key, entry]
  }))
}

/**
 * Vista de la temporada para el modelo: por semana y disciplina, objetivo,
 * programado y realizado en la magnitud de la disciplina (la fuerza también en
 * series y RIR); totales a la fecha y avisos de Planificación.
 */
export function buildSeasonView(
  season: Row, volume: Row | null, today: string, filter: { from_date?: string; to_date?: string } = {},
  options: SeasonOptions = { strength: SEASON_STRENGTH_ENABLED },
) {
  const disciplines = SEASON_DISCIPLINES.filter((discipline) => (season.disciplines ?? []).includes(discipline))
  const measures = Object.fromEntries(disciplines.map((discipline) => [discipline, measureFor(discipline, season.primary_unit)]))
  const phases = [...season.season_phases ?? []].sort((a: Row, b: Row) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.start_date.localeCompare(b.start_date))
  const allWeeks = [...season.season_weeks ?? []].sort((a: Row, b: Row) => a.week_start.localeCompare(b.week_start))

  const totals = Object.fromEntries(disciplines.map((discipline) => [discipline, {
    measure: measures[discipline], target_total: 0, target_to_date: 0, planned_total: 0, done_to_date: 0,
    ...(discipline === 'strength' && options.strength ? { sets: { target_total: 0, target_to_date: 0, planned_total: 0, done_to_date: 0 } } : {}),
  }])) as Record<string, Row>

  const weeks = allWeeks.map((week: Row, index: number) => {
    const timing = weekTiming(week.week_start, today)
    const targetsByDiscipline = new Map<string, Row>((week.season_week_targets ?? []).map((target: Row) => [target.discipline, target]))
    const cells = Object.fromEntries(disciplines.map((discipline) => {
      const measure = measures[discipline]
      const value = volume?.[week.week_start]?.[discipline]
      const total = totals[discipline]
      if (discipline === 'strength' && options.strength) {
        const cell = strengthCell(targetsByDiscipline.get(discipline), value, Boolean(volume), week.season_week_muscle_targets)
        for (const [bucket, item] of [[total, cell], [total.sets, cell.sets]] as Array<[Row, Row]>) {
          if (item.target !== null) {
            bucket.target_total += item.target
            if (timing !== 'future') bucket.target_to_date += item.target
          }
          if (volume) {
            bucket.planned_total += item.planned ?? 0
            if (timing !== 'future') bucket.done_to_date += item.done ?? 0
          }
        }
        return [discipline, cell]
      }
      const target = targetAmount(targetsByDiscipline.get(discipline), measure)
      const cell: Row = { target }
      if (target !== null) {
        total.target_total += target
        if (timing !== 'future') total.target_to_date += target
      }
      if (volume) {
        cell.planned = rounded(value?.planned?.[measure] ?? 0, measure)
        cell.done = rounded(value?.done?.[measure] ?? 0, measure)
        if (value?.doneMissingData) cell.done_without_data = value.doneMissingData
        total.planned_total += cell.planned ?? 0
        if (timing !== 'future') total.done_to_date += cell.done ?? 0
      }
      return [discipline, cell]
    }))
    const phase = phaseFor(phases, week.week_start)
    const result: Row = {
      week_number: index + 1,
      week_start: week.week_start,
      week_end: addDays(week.week_start, 6),
      week_type: week.week_type,
      notes: week.notes ?? null,
      timing,
      phase: phase?.name ?? null,
      disciplines: cells,
    }
    if (options.strength && phase?.strength_focus) result.strength_focus = phase.strength_focus
    if (options.strength && volume && disciplines.includes('strength')) {
      const warnings = strengthWarningsFor(week, targetsByDiscipline.get('strength'), volume[week.week_start]?.strength)
      if (warnings.length) result.warnings = warnings
    }
    return result
  })

  for (const total of Object.values(totals) as Row[]) {
    for (const bucket of [total, total.sets].filter(Boolean)) {
      for (const key of ['target_total', 'target_to_date', 'planned_total', 'done_to_date']) bucket[key] = rounded(bucket[key], total.measure)
      if (!volume) {
        delete bucket.planned_total
        delete bucket.done_to_date
      }
    }
  }

  const current = weeks.find((week) => week.timing === 'current') ?? null
  const visible = weeks.filter((week) => (!filter.from_date || week.week_end >= filter.from_date) && (!filter.to_date || week.week_start <= filter.to_date))
  const event = Array.isArray(season.target_event) ? season.target_event[0] : season.target_event
  return {
    season: {
      id: season.id,
      name: season.name,
      status: season.status,
      start_date: season.start_date,
      end_date: season.end_date,
      primary_unit: season.primary_unit,
      disciplines,
      notes: season.notes ?? null,
      target_event: event ? { id: event.id, title: event.title, event_date: event.event_date } : null,
      total_weeks: weeks.length,
      current_week_number: current?.week_number ?? null,
      updated_at: season.updated_at,
    },
    measures,
    phases: phases.map((phase: Row) => {
      const covered = weeks.filter((week) => week.week_end >= phase.start_date && week.week_start <= phase.end_date)
      return {
        name: phase.name, phase_type: phase.phase_type, start_date: phase.start_date, end_date: phase.end_date, focus: phase.focus ?? null,
        ...(options.strength && phase.strength_focus ? { strength_focus: phase.strength_focus } : {}),
        from_week: covered[0]?.week_number ?? null, to_week: covered[covered.length - 1]?.week_number ?? null,
      }
    }),
    weeks: visible,
    totals,
  }
}

/** Avisos de fuerza de una semana, los mismos que Planificación */
function strengthWarningsFor(week: Row, targetRow: Row | undefined, value: Row | undefined) {
  if (!value) return []
  return strengthWeekWarnings({
    weekType: week.week_type,
    target: targetRow ? strengthTarget(targetRow) : null,
    planned: { sessions: value.planned?.sessions ?? 0, sets: value.planned?.sets ?? 0, rir: value.planned?.rir ?? null },
    programNames: value.programNames ?? [],
  }).map((warning: Row) => warning.message)
}

function isEmptyStructure(value: unknown) {
  return value == null
    || (Array.isArray(value) && value.length === 0)
    || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length === 0)
}

function numberOrNull(value: unknown) {
  const number = Number(value)
  return value === null || value === undefined || !Number.isFinite(number) ? null : number
}

const PROGRAM_FIELDS = 'id, name, status, weeks, total_weeks, effective_from, effective_to, created_at, training_days(id, name, order_index, default_weekday)'

function dayFormatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: resolveTimeZone(timeZone), year: 'numeric', month: '2-digit', day: '2-digit' })
}

/**
 * Programado y realizado del cliente por semana y disciplina, como loadVolume()
 * en la app: sin los días de fuerza quitados por el coach, con las series y el
 * RIR prescritos y las series registradas en la app por su fecha real (en la
 * zona del espacio). Sin Modo Sala.
 */
export async function loadSeasonVolume(
  db: Db, coachId: string, clientId: string, weekStarts: string[], clock: { timeZone: string; today: string },
  options: SeasonOptions = { strength: SEASON_STRENGTH_ENABLED },
) {
  if (!weekStarts.length) return {}
  const from = weekStarts[0]
  const to = addDays(weekStarts[weekStarts.length - 1], 6)
  // Lo hecho solo existe hasta hoy: las semanas futuras no leen series.
  const setsTo = clock.today < to ? clock.today : to
  const [cardio, strava, sessions, programsResult, clientPrograms, skips, muscleGroups, adjustmentRows] = await Promise.all([
    allRows(() => db.from('cardio_sessions')
      .select('id, scheduled_date, activity_type, training_type, structure, planned_structure, target_distance_km, target_duration_min, is_completed, actual_distance_km, actual_duration_min, source_provider, strava_activity_id')
      .eq('coach_id', coachId).eq('client_id', clientId).gte('scheduled_date', from).lte('scheduled_date', to)
      .order('scheduled_date', { ascending: true }).order('id', { ascending: true }), 'las sesiones de cardio'),
    allRows(() => db.from('strava_activities')
      .select('id, start_date_local, sport_type, activity_type, distance_meters, moving_time_seconds, cardio_session_id, matched_planned_session_id, is_deleted')
      .eq('coach_id', coachId).eq('client_id', clientId).gte('start_date_local', `${from}T00:00:00`).lte('start_date_local', `${to}T23:59:59`)
      .order('start_date_local', { ascending: true }).order('id', { ascending: true }), 'las actividades de Strava'),
    allRows(() => db.from('scheduled_strength_sessions')
      .select('id, program_id, day_id, scheduled_date, is_completed')
      .eq('coach_id', coachId).eq('client_id', clientId).gte('scheduled_date', from).lte('scheduled_date', to)
      .order('scheduled_date', { ascending: true }).order('id', { ascending: true }), 'las sesiones de fuerza'),
    db.from('training_programs').select(PROGRAM_FIELDS)
      .eq('coach_id', coachId).eq('client_id', clientId).eq('status', 'active')
      .order('created_at', { ascending: false }).limit(10),
    // Series y RIR solo con la fase 1 encendida; sin ella, la fuerza se cuenta en sesiones como antes.
    options.strength
      ? allRows(() => db.from('training_programs').select('id').eq('coach_id', coachId).eq('client_id', clientId).order('id', { ascending: true }), 'los programas de fuerza')
      : Promise.resolve([] as Row[]),
    loadSkippedDays(db, coachId, clientId),
    // Grupo de cada ejercicio, como en Analítica (fase 2)
    options.strength
      ? allRows(() => db.from('muscle_groups').select('name, legacy_key, counts_for_volume').order('name', { ascending: true }), 'los grupos musculares')
      : Promise.resolve([] as Row[]),
    // Fase 3: ajustes de semana del programa (lo programado sale ya ajustado)
    options.strength
      ? allRows(() => db.from('strength_week_adjustments').select('id, program_id, week_index, sets_mode, sets_value, rir_delta, note')
        .eq('client_id', clientId).order('id', { ascending: true }), 'los ajustes de semana')
      : Promise.resolve([] as Row[]),
  ])
  const adjustments = adjustmentIndex(adjustmentRows as any)
  const activePrograms = rows(programsResult, 'los programas de fuerza')
  const resolveGroup = groupResolver(muscleGroups as Array<{ name: string; legacy_key?: string | null; counts_for_volume?: boolean | null }>)
  const groupOf = (exercise: Row | undefined) => resolveGroup({ catalog_group: catalogGroupOf(exercise), muscle_group: exercise?.muscle_group })
  const known = new Set(activePrograms.map((program) => program.id))
  const missingIds = [...new Set(sessions.map((session) => session.program_id))].filter((id) => id && !known.has(id))
  const otherPrograms = missingIds.length
    ? rows(await db.from('training_programs').select(PROGRAM_FIELDS).eq('coach_id', coachId).eq('client_id', clientId).in('id', missingIds), 'los programas de fuerza')
    : []

  // Ejercicios de todos los programas del cliente: lo prescrito de los días programados y el día de cada serie registrada.
  const programIds = clientPrograms.map((program) => program.id)
  const exercises = programIds.length ? await inBatches(db, 'training_exercises', 'id, day_id, program_id, sets, rir, muscle_group, exercise_catalog ( primary_group )', 'program_id', programIds) : []
  const exercisesByDay = new Map<string, Row[]>()
  const exerciseById = new Map<string, Row>()
  for (const exercise of exercises) {
    exerciseById.set(exercise.id, exercise)
    exercisesByDay.set(exercise.day_id, [...exercisesByDay.get(exercise.day_id) ?? [], exercise])
  }
  const setRows = setsTo >= from && exercises.length
    ? await inBatches(db, 'training_exercise_sets', 'id, exercise_id, rir, performed_at, performed_at_estimated', 'exercise_id', exercises.map((exercise) => exercise.id),
      (query) => query.gte('performed_at', `${addDays(from, -1)}T00:00:00Z`).lte('performed_at', `${addDays(setsTo, 1)}T23:59:59.999Z`))
    : []
  const toDay = dayFormatter(clock.timeZone)

  const disciplineOf = (session: Row) => seasonSessionDiscipline(session)
  // Una importación de Strava sin plan no es algo que el coach programara.
  const plannedCardio = cardio
    .filter((session) => session.source_provider !== 'strava' || !isEmptyStructure(session.planned_structure))
    .map((session) => {
      const metrics = cardioSessionMetrics(session)
      return { date: session.scheduled_date, discipline: disciplineOf(session), minutes: metrics.durationMin, km: metrics.distanceKm }
    })
  const doneCardio = cardio
    .filter((session) => session.is_completed || Number(session.actual_duration_min) > 0 || Number(session.actual_distance_km) > 0)
    .map((session) => ({
      id: session.id, date: session.scheduled_date, discipline: disciplineOf(session),
      minutes: numberOrNull(session.actual_duration_min), km: numberOrNull(session.actual_distance_km), stravaActivityId: session.strava_activity_id,
    }))
  const stravaActivities = strava
    .filter((activity) => !activity.is_deleted)
    .map((activity) => ({
      id: activity.id, date: String(activity.start_date_local).slice(0, 10), discipline: seasonDiscipline(activity.sport_type, activity.activity_type),
      minutes: Number(activity.moving_time_seconds) > 0 ? Number(activity.moving_time_seconds) / 60 : null,
      km: Number(activity.distance_meters) > 0 ? Number(activity.distance_meters) / 1000 : null,
      cardioSessionId: activity.cardio_session_id, matchedSessionId: activity.matched_planned_session_id,
    }))
  // Los días quitados por el coach no cuentan como programados, igual que en Planificación.
  const plannedStrength = buildStrengthSchedule({
    activePrograms, programs: [...activePrograms, ...otherPrograms], sessions, startDate: from, endDate: to, skips,
  })
    .filter((item) => !item.skipped_by_coach)
    .map((item) => {
      const adjustment = adjustmentFor(adjustments, item.program_id, item.week)
      return {
        date: item.date, dayId: item.day_id, programName: item.program_name,
        adjustment: adjustment ? describeAdjustment(adjustment) : null,
        exercises: (exercisesByDay.get(item.day_id) ?? []).map((exercise) => ({ ...adjustExercise(exercise, adjustment), group: groupOf(exercise) })),
      }
    })

  return aggregateSeasonVolume({
    weekStarts, plannedCardio, plannedStrength, doneCardio, stravaActivities,
    doneStrength: sessions.filter((session) => session.is_completed === true).map((session) => ({ date: session.scheduled_date, dayId: session.day_id })),
    loggedStrengthSets: loggedSetsFromRows(
      setRows.map((row) => ({ ...row, training_exercises: exerciseById.get(row.exercise_id) ?? null })),
      (date: Date) => toDay.format(date),
      groupOf,
    ),
  })
}

// Con la fase 1 apagada no se leen sus columnas (la migración puede no estar aplicada).
function seasonSelect(strength: boolean) {
  const targets = strength
    ? 'discipline, target_minutes, target_km, target_sessions, target_sets, target_rir'
    : 'discipline, target_minutes, target_km, target_sessions'
  const phases = strength ? 'name, phase_type, start_date, end_date, focus, strength_focus, sort_order' : 'name, phase_type, start_date, end_date, focus, sort_order'
  const muscle = strength ? ', season_week_muscle_targets ( muscle_group, target_sets )' : ''
  // Fase 4: levantamientos clave
  const keyLifts = strength ? ', season_key_lifts ( id, season_week_id, catalog_exercise_id, target_e1rm, note, exercise_catalog ( name ) )' : ''
  return `id, name, start_date, end_date, primary_unit, disciplines, status, notes, updated_at, target_event_id, target_event:client_events ( id, title, event_date ), season_weeks ( id, week_start, week_type, notes, season_week_targets ( ${targets} )${muscle} ), season_phases ( ${phases} )${keyLifts}`
}

// P0001 y 42501 son los mensajes propios de las funciones SQL; el resto se oculta.
function rpcError(error: any, fallback: string) {
  return new Error(error && ['P0001', '42501'].includes(error.code) ? error.message : fallback)
}

async function loadSeason(db: Db, coachId: string, clientId: string, seasonId: string | undefined, options: SeasonOptions) {
  let query = db.from('season_plans').select(seasonSelect(options.strength)).eq('coach_id', coachId).eq('client_id', clientId)
  query = seasonId ? query.eq('id', seasonId) : query.eq('status', 'active')
  const { data, error } = await query.maybeSingle()
  if (error) throw new Error('No se ha podido cargar la temporada.')
  if (!data && seasonId) throw new Error('Temporada no encontrada en este cliente.')
  return data as Row | null
}

const EMPTY_TARGET = { target_minutes: null, target_km: null, target_sessions: null, target_sets: null, target_rir: null }

/**
 * Objetivo de una disciplina tras un cambio, como nexttrain_season_apply_targets:
 * null lo borra; un número va en la magnitud de la disciplina (en fuerza,
 * sesiones, conservando series y RIR); un objeto de fuerza cambia solo sus claves.
 */
export function previewTarget(discipline: string, unit: string, current: Row | undefined, value: unknown) {
  if (value === null || value === undefined) return null
  if (discipline !== 'strength') {
    const measure = measureFor(discipline as any, unit as any)
    return { discipline, ...EMPTY_TARGET, [targetColumn(measure)]: normalizeTargetValue(value, measure) }
  }
  const next: Row = { ...EMPTY_TARGET, ...current, discipline }
  if (typeof value === 'number') next.target_sessions = normalizeTargetValue(value, 'sessions')
  else {
    for (const measure of ['sessions', 'sets', 'rir']) {
      if (measure in (value as Row)) next[targetColumn(measure as any)] = normalizeTargetValue((value as Row)[measure], measure as any)
    }
  }
  return [next.target_sessions, next.target_sets, next.target_rir].every((item) => item === null || item === undefined) ? null : next
}

/** Aplica cambios de semanas sobre la temporada leída, para previsualizar sin guardar */
export function applyWeekChangesPreview(season: Row, changes: Row[]) {
  const weeks = (season.season_weeks ?? []).map((week: Row) => ({
    ...week, season_week_targets: [...week.season_week_targets ?? []], season_week_muscle_targets: [...week.season_week_muscle_targets ?? []],
  }))
  for (const change of changes) {
    const week = weeks.find((item: Row) => item.week_start === change.week_start)
    if (!week) continue
    if (change.week_type !== undefined) week.week_type = change.week_type
    if (change.notes !== undefined) week.notes = change.notes?.trim() || null
    for (const target of change.targets ?? []) {
      const current = week.season_week_targets.find((item: Row) => item.discipline === target.discipline)
      week.season_week_targets = week.season_week_targets.filter((item: Row) => item.discipline !== target.discipline)
      const next = previewTarget(target.discipline, season.primary_unit, current, target.value)
      if (next) week.season_week_targets.push(next)
    }
    for (const target of change.muscle_targets ?? []) {
      week.season_week_muscle_targets = week.season_week_muscle_targets.filter((item: Row) => item.muscle_group !== target.group)
      if (target.sets !== null) week.season_week_muscle_targets.push({ muscle_group: target.group, target_sets: target.sets })
    }
  }
  return { ...season, season_weeks: weeks }
}

// ---------------------------------------------------------------------------
// Herramientas
// ---------------------------------------------------------------------------

export function registerSeasonTools(server: Server, db: Db, helpers: ToolHelpers = defaultHelpers, options: SeasonOptions = { strength: SEASON_STRENGTH_ENABLED }) {
  const run = createToolRunner(db, helpers)
  const { measureHelp, targetsSchema, weekChange, phaseSchema } = seasonSchemas(options.strength)
  // Ajustar una semana del programa (adjust_strength_week, remove_strength_week_adjustment). Desde
  // NXT-196 funciona sin temporada: se registra siempre (el aviso de descarga de la temporada, no).
  registerStrengthAdjustmentTools(server, db, helpers)
  // Fase 4: levantamientos clave y revisión del bloque (update_season_key_lifts, review_strength_block)
  if (options.strength) {
    registerKeyLiftTools(server, db, helpers, {
      loadSeasonForTools: (database, coachId, clientId, seasonId) => loadSeason(database, coachId, clientId, seasonId, options),
      loadSeasonVolume: (database, coachId, clientId, weekStarts, clock) => loadSeasonVolume(database, coachId, clientId, weekStarts, clock, options),
      buildSeasonView: (season, volume, today, filter) => buildSeasonView(season, volume, today, filter, options),
    })
  }
  const strengthHelp = options.strength
    ? ' En la fuerza, target/planned/done son sesiones y sets y rir llevan objetivo, programado (series prescritas de los días del calendario; RIR medio pesado por series) y hecho (series registradas en la app por su fecha real, como Analítica; sin Modo Sala). Una sesión de fuerza hecha es una marcada o un día con series registradas. key_lifts da los levantamientos clave con su e1RM objetivo, lo conseguido (Epley, series de 1 a 12 reps de la app) y el punto de partida; se cambian con update_season_key_lifts. strength.muscle_groups da por grupo muscular el objetivo, lo programado, lo hecho y los días de la semana con el grupo (solo el grupo principal de cada ejercicio; sin_grupo y otros_grupos cuentan en el total pero no por grupo). Para una sola semana, get_week_progress.'
    : ''

  server.registerTool('get_season_plan', {
    title: 'Ver plan de temporada',
    description: `Temporada del cliente (la activa o la indicada): fases${options.strength ? ' (con su enfoque de fuerza)' : ''}, tipo de cada semana (carga, descarga, test, competicion, transicion) y, por semana y disciplina, objetivo, programado y realizado, con totales a la fecha${options.strength ? ' y los avisos de Planificación' : ''}. ${measureHelp}${strengthHelp} Si no hay temporada activa devuelve season null, el historial de temporadas y los próximos eventos que pueden ser su objetivo. Usa season.updated_at como expected_updated_at para editar.`,
    inputSchema: z.strictObject({
      coach_id: optionalCoachId,
      client_id: z.string().uuid(),
      season_id: z.string().uuid().optional().describe('Temporada concreta (también archivadas o en borrador); por defecto, la activa.'),
      include_volume: z.boolean().default(true).describe('Calcular programado y realizado (más lento). false devuelve solo objetivos.'),
      from_date: isoDate.optional().describe('Mostrar solo las semanas desde esta fecha.'),
      to_date: isoDate.optional().describe('Mostrar solo las semanas hasta esta fecha.'),
    }),
    annotations: readOnlyAnnotations,
  }, (input: Row) => run('get_season_plan', { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se ha podido cargar la temporada.' },
    async ({ coachId, today, timeZone, log }) => {
      const [season, history, events] = await Promise.all([
        loadSeason(db, coachId, input.client_id, input.season_id, options),
        db.from('season_plans').select('id, name, status, start_date, end_date, updated_at')
          .eq('coach_id', coachId).eq('client_id', input.client_id).order('start_date', { ascending: false }).limit(20),
        db.from('client_events').select('id, title, event_date, event_type, priority')
          .eq('coach_id', coachId).eq('client_id', input.client_id).eq('status', 'planned').gte('event_date', today)
          .order('event_date', { ascending: true }).limit(20),
      ])
      const seasons = rows(history, 'las temporadas')
      const upcomingEvents = rows(events, 'los eventos')
      if (!season) {
        log.result_count = 0
        return {
          client_id: input.client_id, today, season: null, seasons, upcoming_events: upcomingEvents,
          note: 'Este cliente no tiene temporada activa. Créala con create_season_plan (puedes usar dry_run para previsualizarla).',
        }
      }
      const weekStarts = (season.season_weeks ?? []).map((week: Row) => week.week_start).sort()
      const volume = input.include_volume ? await loadSeasonVolume(db, coachId, input.client_id, weekStarts, { timeZone, today }, options) : null
      const view = buildSeasonView(season, volume, today, { from_date: input.from_date, to_date: input.to_date }, options)
      log.record_id = season.id
      log.result_count = view.weeks.length
      // Fase 4: levantamientos clave con lo conseguido (solo si se calcula el volumen)
      const keyLifts = options.strength && input.include_volume
        ? { key_lifts: await keyLiftProgressFor(db, coachId, input.client_id, season, { timeZone, today }) }
        : {}
      return { client_id: input.client_id, today, ...view, ...keyLifts, seasons, upcoming_events: upcomingEvents }
    }))

  // NXT-175: llega con la fase 1 (interruptor de la temporada con fuerza).
  if (options.strength) server.registerTool('get_week_progress', {
    title: 'Cómo va la semana',
    description: 'Cómo va una semana (lunes a domingo) de un cliente: por disciplina, lo programado en el calendario y lo hecho y, si la semana es de su temporada, el objetivo, el % y los avisos de Planificación (descarga con el programa igual, series o RIR fuera del objetivo, semana sin programa). Cardio en sesiones, minutos y km (lo hecho junta NexTrain y Strava sin contar dos veces). Fuerza en sesiones, series y RIR: programado = series prescritas de los días del calendario (sin los quitados; en una superserie cuenta cada ejercicio) y RIR pesado por series; hecho = series registradas en la app por su fecha real, como Analítica (las de Modo Sala no cuentan) y sesiones marcadas o con series. Mismas cifras que la tarjeta de temporada de Planificación.',
    inputSchema: z.strictObject({
      coach_id: optionalCoachId,
      client_id: z.string().uuid(),
      date: isoDate.optional().describe('Cualquier día de la semana; por defecto, hoy.'),
    }),
    annotations: readOnlyAnnotations,
  }, (input: Row) => run('get_week_progress', { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se ha podido calcular la semana.' },
    async ({ coachId, today, timeZone, log }) => {
      const weekStart = mondayOf(input.date ?? today)
      const [season, volume] = await Promise.all([
        loadSeason(db, coachId, input.client_id, undefined, options),
        loadSeasonVolume(db, coachId, input.client_id, [weekStart], { timeZone, today }, options),
      ])
      const progress = buildWeekProgress(season, volume, weekStart, today)
      log.record_id = season?.id ?? null
      log.result_count = Object.keys(progress.disciplines).length
      return {
        client_id: input.client_id, today, ...progress,
        note: 'Las series hechas son las registradas en la app por su fecha real; las de Modo Sala no cuentan. Para toda la temporada, get_season_plan.',
      }
    }))

  server.registerTool('create_season_plan', {
    title: 'Crear plan de temporada',
    description: `Crea la temporada de un cliente en una sola transacción: semanas desde un lunes, disciplinas, volumen base para todas las semanas, progresión por semana (week_changes: objetivos, tipo y notas) y fases por número de semana. ${measureHelp} Solo puede haber una temporada activa: si ya existe, falla salvo replace_active (que la archiva). Usa dry_run para enseñarme la temporada completa sin guardar y créala solo cuando la confirme.`,
    inputSchema: z.strictObject({
      coach_id: optionalCoachId,
      client_id: z.string().uuid(),
      name: z.string().trim().min(1).max(120),
      start_date: isoDate.describe('Lunes de la primera semana.'),
      weeks: z.number().int().min(1).max(60),
      primary_unit: z.enum(['time', 'distance']).default('time').describe('time: objetivos de cardio en minutos (recomendado si hay varias disciplinas); distance: en km.'),
      disciplines: z.array(disciplineEnum).min(1).max(5),
      target_event_id: z.string().uuid().optional().describe('Evento objetivo (list_client_events o get_season_plan.upcoming_events).'),
      notes: z.string().trim().max(2000).optional(),
      status: z.enum(['active', 'draft']).default('active').describe('La app muestra la temporada activa; draft queda guardada sin mostrarse.'),
      replace_active: z.boolean().default(false).describe('Archivar la temporada activa actual del cliente.'),
      base_targets: targetsSchema.optional().describe(`Objetivo igual para todas las semanas. ${measureHelp}`),
      week_changes: z.array(weekChange).max(60).optional().describe('Ajustes por semana sobre el volumen base: progresión, descargas, tests y competición.'),
      ...(options.strength ? { base_muscle_targets: muscleTargetsSchema.optional().describe(`Series por grupo iguales en todas las semanas; las de week_changes mandan. ${MUSCLE_HELP}`) } : {}),
      phases: z.array(phaseSchema).max(12).optional(),
      dry_run: z.boolean().default(false).describe('true: valida y devuelve la temporada resultante sin guardar.'),
    }),
    annotations: writeAnnotations,
  }, (input: Row) => run('create_season_plan', { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se ha podido crear la temporada.' },
    async ({ coachId, today, log }) => {
      if (!isMonday(input.start_date)) throw new Error(`La temporada empieza en lunes; ${input.start_date} no lo es (lunes de esa semana: ${mondayOf(input.start_date)}).`)
      const disciplines = [...new Set(input.disciplines as string[])]
      const base = targetList(input.base_targets, { keepNull: false })
      const foreign = base.find((target) => !disciplines.includes(target.discipline))
      if (foreign) throw new Error(`La disciplina ${foreign.discipline} no está en la temporada (${disciplines.join(', ')}).`)
      if (input.base_muscle_targets && !disciplines.includes('strength')) throw new Error('La temporada no tiene fuerza: no admite series por grupo.')
      const weekChanges = withBaseMuscleTargets(
        normalizeWeekChanges(input.week_changes ?? [], input.start_date, input.weeks, disciplines),
        input.base_muscle_targets, input.start_date, input.weeks,
      )
      const phases = phasesToDates(input.phases ?? [], input.start_date, input.weeks)
      const payload = {
        name: input.name, start_date: input.start_date, weeks: input.weeks, primary_unit: input.primary_unit, disciplines,
        target_event_id: input.target_event_id ?? null, notes: input.notes ?? null, status: input.status,
        replace_active: input.replace_active, base_targets: base, week_changes: weekChanges, phases,
      }

      if (input.dry_run) {
        // Misma temporada que se guardaría, con la vista de get_season_plan y sin programado ni realizado.
        const preview: Row = {
          id: null, name: input.name, start_date: input.start_date, end_date: addDays(input.start_date, input.weeks * 7 - 1),
          primary_unit: input.primary_unit, disciplines, status: input.status, notes: input.notes ?? null, updated_at: null,
          season_phases: phases.map((phase, index) => ({ ...phase, sort_order: index + 1 })),
          season_weeks: Array.from({ length: input.weeks }, (_, index) => ({
            week_start: weekStartOf(input.start_date, index + 1), week_type: 'carga', notes: null, season_week_targets: [], season_week_muscle_targets: [],
          })),
        }
        const withBase = applyWeekChangesPreview(preview, preview.season_weeks.map((week: Row) => ({ week_start: week.week_start, targets: base })))
        const view = buildSeasonView(applyWeekChangesPreview(withBase, weekChanges), null, today, {}, options)
        const { data: active } = await db.from('season_plans').select('id, name').eq('coach_id', coachId).eq('client_id', input.client_id).eq('status', 'active').maybeSingle()
        return {
          saved: false, ...view,
          warnings: active && input.status === 'active'
            ? [input.replace_active ? `Al guardar se archivará la temporada activa «${active.name}».` : `Ya hay una temporada activa («${active.name}»): guardar fallará salvo replace_active.`]
            : [],
        }
      }

      const { data, error } = await db.rpc('create_nexttrain_season_plan', { p_coach_id: coachId, p_client_id: input.client_id, p_payload: payload })
      if (error || !data?.id) throw rpcError(error, 'No se ha podido crear la temporada. No se guardó ningún cambio.')
      log.record_id = data.id
      return {
        created: true,
        season: { id: data.id, name: data.name, status: data.status, start_date: data.start_date, end_date: data.end_date, updated_at: data.updated_at },
        week_count: data.week_count, target_count: data.target_count, phase_count: data.phase_count,
        archived_season_ids: data.archived_season_ids ?? [],
        note: 'Usa get_season_plan para ver la temporada con programado y realizado.',
      }
    }))

  server.registerTool('update_season_plan', {
    title: 'Editar plan de temporada',
    description: `Cambia nombre, notas, evento objetivo, estado (active, draft, archived), disciplinas, duración o fases de una temporada en una sola transacción. Quitar una disciplina borra sus objetivos; alargar añade semanas de carga al final y acortar borra las últimas; phases sustituye todas las fases ([] las quita)${options.strength ? '; cada fase puede llevar strength_focus (hipertrofia, fuerza, potencia, pico, mantenimiento o recuperacion)' : ''}. Para objetivos, tipo o notas de semanas usa update_season_weeks. Lee antes get_season_plan y envía expected_updated_at. Con dry_run devuelve lo que cambiaría sin guardar.`,
    inputSchema: z.strictObject({
      coach_id: optionalCoachId,
      client_id: z.string().uuid(),
      season_id: z.string().uuid(),
      expected_updated_at: z.string().datetime({ offset: true }).describe('season.updated_at de get_season_plan.'),
      name: z.string().trim().min(1).max(120).optional(),
      notes: z.string().trim().max(2000).nullable().optional().describe('null vacía las notas.'),
      target_event_id: z.string().uuid().nullable().optional().describe('null quita el evento objetivo.'),
      status: z.enum(['active', 'draft', 'archived']).optional(),
      replace_active: z.boolean().default(false).describe('Al activarla, archivar la otra temporada activa del cliente.'),
      disciplines: z.array(disciplineEnum).min(1).max(5).optional(),
      weeks: z.number().int().min(1).max(60).optional(),
      phases: z.array(phaseSchema).max(12).optional(),
      dry_run: z.boolean().default(false),
    }).refine((input) => ['name', 'notes', 'target_event_id', 'status', 'disciplines', 'weeks', 'phases'].some((key) => (input as Row)[key] !== undefined), 'No hay cambios que guardar.'),
    annotations: idempotentWriteAnnotations,
  }, (input: Row) => run('update_season_plan', { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se ha podido editar la temporada.' },
    async ({ coachId, log }) => {
      log.record_id = input.season_id
      const season = await loadSeason(db, coachId, input.client_id, input.season_id, options) as Row
      if (season.updated_at !== input.expected_updated_at && new Date(season.updated_at).getTime() !== new Date(input.expected_updated_at).getTime()) {
        throw new Error('La temporada cambió; vuelve a leer get_season_plan.')
      }
      const weekCount = input.weeks ?? (season.season_weeks ?? []).length
      const payload: Row = { expected_updated_at: input.expected_updated_at, replace_active: input.replace_active }
      for (const key of ['name', 'notes', 'target_event_id', 'status', 'weeks']) if (input[key] !== undefined) payload[key] = input[key]
      if (input.disciplines !== undefined) payload.disciplines = [...new Set(input.disciplines as string[])]
      if (input.phases !== undefined) payload.phases = phasesToDates(input.phases, season.start_date, weekCount)

      if (input.dry_run) {
        const removedDisciplines = payload.disciplines ? (season.disciplines as string[]).filter((item) => !payload.disciplines.includes(item)) : []
        const removedTargets = (season.season_weeks ?? []).reduce((sum: number, week: Row) => sum + (week.season_week_targets ?? [])
          .filter((target: Row) => removedDisciplines.includes(target.discipline) || weekStartIndex(season, week.week_start) > weekCount).length, 0)
        const currentWeeks = (season.season_weeks ?? []).length
        return {
          saved: false,
          changes: payload,
          effects: {
            removed_disciplines: removedDisciplines,
            removed_targets: removedTargets,
            added_weeks: Math.max(0, weekCount - currentWeeks),
            removed_weeks: Math.max(0, currentWeeks - weekCount),
            new_end_date: addDays(season.start_date, weekCount * 7 - 1),
          },
        }
      }

      const { data, error } = await db.rpc('update_nexttrain_season_plan', {
        p_coach_id: coachId, p_client_id: input.client_id, p_season_id: input.season_id, p_payload: payload,
      })
      if (error || !data?.id) throw rpcError(error, 'No se ha podido editar la temporada. No se guardó ningún cambio.')
      return {
        updated: true,
        season: { id: data.id, name: data.name, status: data.status, start_date: data.start_date, end_date: data.end_date, disciplines: data.disciplines, updated_at: data.updated_at },
        week_count: data.week_count, target_count: data.target_count, phase_count: data.phase_count,
        removed_weeks: data.removed_weeks ?? 0, removed_targets: data.removed_targets ?? 0,
        archived_season_ids: data.archived_season_ids ?? [],
      }
    }))

  server.registerTool('update_season_weeks', {
    title: 'Editar semanas de la temporada',
    description: `Cambia objetivos, tipo (carga, descarga, test, competicion, transicion) y notas de una o varias semanas en una sola transacción: progresiones, descargas, semanas de test o de competición. ${measureHelp} En targets, omitir una disciplina la conserva y null borra su objetivo.${options.strength ? ' Por ejemplo, una descarga de fuerza: { strength: { sets: 32, rir: 3 } }. muscle_targets fija las series de la semana por grupo muscular.' : ''} Lee antes get_season_plan y envía expected_updated_at. Con dry_run devuelve las semanas resultantes (antes y después) sin guardar.`,
    inputSchema: z.strictObject({
      coach_id: optionalCoachId,
      client_id: z.string().uuid(),
      season_id: z.string().uuid(),
      expected_updated_at: z.string().datetime({ offset: true }).describe('season.updated_at de get_season_plan.'),
      weeks: z.array(weekChange).min(1).max(60),
      dry_run: z.boolean().default(false),
    }),
    annotations: idempotentWriteAnnotations,
  }, (input: Row) => run('update_season_weeks', { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se han podido editar las semanas.' },
    async ({ coachId, today, log }) => {
      log.record_id = input.season_id
      const season = await loadSeason(db, coachId, input.client_id, input.season_id, options) as Row
      if (season.updated_at !== input.expected_updated_at && new Date(season.updated_at).getTime() !== new Date(input.expected_updated_at).getTime()) {
        throw new Error('La temporada cambió; vuelve a leer get_season_plan.')
      }
      const changes = normalizeWeekChanges(input.weeks, season.start_date, (season.season_weeks ?? []).length, season.disciplines)

      if (input.dry_run) {
        const changed = new Set(changes.map((change) => change.week_start))
        const pick = (view: Row) => view.weeks.filter((week: Row) => changed.has(week.week_start))
        return {
          saved: false,
          before: pick(buildSeasonView(season, null, today, {}, options)),
          after: pick(buildSeasonView(applyWeekChangesPreview(season, changes), null, today, {}, options)),
        }
      }

      const { data, error } = await db.rpc('update_nexttrain_season_plan', {
        p_coach_id: coachId, p_client_id: input.client_id, p_season_id: input.season_id,
        p_payload: { expected_updated_at: input.expected_updated_at, week_changes: changes },
      })
      if (error || !data?.id) throw rpcError(error, 'No se han podido editar las semanas. No se guardó ningún cambio.')
      log.result_count = changes.length
      return {
        updated: true,
        season: { id: data.id, name: data.name, status: data.status, updated_at: data.updated_at },
        changed_weeks: changes.map((change) => change.week_number),
        target_count: data.target_count,
        note: 'Usa get_season_plan para ver el resultado con programado y realizado.',
      }
    }))
}

/**
 * Una semana del cliente (NXT-175): por disciplina, programado y hecho y, si la
 * semana es de su temporada, el objetivo y los avisos de Planificación.
 */
export function buildWeekProgress(season: Row | null, volume: Row, weekStart: string, today: string) {
  const weeks = [...season?.season_weeks ?? []].sort((a: Row, b: Row) => a.week_start.localeCompare(b.week_start))
  const index = weeks.findIndex((week: Row) => week.week_start === weekStart)
  const seasonWeek = index >= 0 ? weeks[index] : null
  const value = volume[weekStart] ?? {}
  const timing = weekTiming(weekStart, today)
  const targets = new Map<string, Row>((seasonWeek?.season_week_targets ?? []).map((target: Row) => [target.discipline, target]))
  const hasData = (discipline: string) => {
    const cell = value[discipline]
    return Boolean(cell && (cell.planned?.sessions > 0 || cell.done?.sessions > 0 || cell.done?.sets > 0))
  }
  const disciplines = SEASON_DISCIPLINES.filter((discipline) => seasonWeek ? (season!.disciplines ?? []).includes(discipline) || hasData(discipline) : hasData(discipline))

  const cells = Object.fromEntries(disciplines.map((discipline) => {
    const cell = value[discipline] ?? {}
    if (discipline === 'strength') {
      const strength = strengthCell(targets.get('strength'), cell, true, seasonWeek?.season_week_muscle_targets)
      const { target, planned, done, ...rest } = strength
      return ['strength', {
        sessions: { target, planned, done },
        ...rest,
        percent_of_target: {
          sets_planned: percentOf(strength.sets.target, strength.sets.planned),
          sets_done: percentOf(strength.sets.target, strength.sets.done),
        },
      }]
    }
    const measure = measureFor(discipline, season?.primary_unit ?? 'time')
    const target = seasonWeek ? targetAmount(targets.get(discipline), measure) : null
    const amount = (source: Row | undefined) => ({
      sessions: source?.sessions ?? 0, minutes: rounded(source?.minutes ?? 0, 'minutes'), km: rounded(source?.km ?? 0, 'km'),
    })
    const result: Row = {
      target: target === null ? null : { [measure]: rounded(target, measure) },
      planned: amount(cell.planned),
      done: amount(cell.done),
    }
    if (cell.doneMissingData) result.done_without_data = cell.doneMissingData
    if (target !== null) {
      result.percent_of_target = {
        planned: percentOf(target, cell.planned?.[measure] ?? 0),
        done: percentOf(target, cell.done?.[measure] ?? 0),
      }
    }
    return [discipline, result]
  }))

  return {
    week_start: weekStart,
    week_end: addDays(weekStart, 6),
    timing,
    season: season
      ? seasonWeek
        ? {
          id: season.id, name: season.name, primary_unit: season.primary_unit, week_number: index + 1, total_weeks: weeks.length,
          week_type: seasonWeek.week_type, notes: seasonWeek.notes ?? null, phase: phaseFor(season.season_phases ?? [], weekStart)?.name ?? null,
          strength_focus: phaseFor(season.season_phases ?? [], weekStart)?.strength_focus ?? null,
        }
        : { id: season.id, name: season.name, note: `Esta semana está fuera de la temporada (${season.start_date} a ${season.end_date}).` }
      : null,
    disciplines: cells,
    warnings: seasonWeek && (season!.disciplines ?? []).includes('strength') ? strengthWarningsFor(seasonWeek, targets.get('strength'), value.strength) : [],
  }
}

function weekStartIndex(season: Row, weekStart: string) {
  return Math.round((toUtcDate(weekStart).getTime() - toUtcDate(season.start_date).getTime()) / (7 * 86_400_000)) + 1
}
