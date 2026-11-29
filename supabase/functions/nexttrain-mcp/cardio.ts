import { z } from 'npm:zod@4.3.6'
import { cardioDraftFromInput, cardioPlanOutput, editableCardioPlan, prepareMcpCardioPlan, requestedSport } from './cardio-plan.js'
import { loadAthleteThresholds } from './profile.ts'
import { CARDIO_PLAN_COLUMNS } from '../../../src/lib/cardio/plan-model.js'
import { CARDIO_PRESET_KEYS, buildCardioPreset, hasUnlinkedStations, linkCatalogExercises } from '../../../src/lib/cardio/plan-presets.js'
import { buildCardioPlanContext } from '../../../src/lib/cardio/plan-context.ts'
import { CARDIO_SPORT_KEYS, cardioTypeListForAI } from '../../../src/lib/cardio/taxonomy.js'
import {
  createToolRunner,
  type Db,
  defaultHelpers,
  idempotentWriteAnnotations,
  isoDate as date,
  readOnlyAnnotations as annotations,
  type Row,
  type ToolHelpers,
  writeAnnotations as write,
} from './shared.ts'

// Sesiones de cardio por pasos (MCP 0.28.0). La preparación, la lectura y la
// vista son las de la web (src/lib/cardio/*): lo que devuelve `athlete_view`
// es exactamente lo que verá el atleta. Diseño docs/cardio-builder/diseno.md §8.

const scope = { client_id: z.string().uuid(), coach_id: z.string().uuid().optional() }
const mode = z.enum(['quick', 'structured']).describe('quick: texto libre (description es el entrenamiento). structured: por pasos (sections, preset o blocks). Si envías sections, preset o blocks se da por structured.')
const id = z.string().trim().min(1).max(80).optional().describe('Conserva el id al editar: así se mantiene lo guardado de ese paso. Sin id es un paso nuevo.')
const notes = z.string().trim().max(800).optional()
const clock = z.union([z.number().min(0).max(86400), z.string().trim().max(12)])

const target = z.strictObject({
  type: z.enum(['pace', 'time', 'hr', 'zone', 'power', 'speed', 'cadence', 'rpe', 'text']).describe(
    'pace: ritmo en segundos (o «m:ss») por per_m metros; min es el más rápido. time: tiempo del tramo («400 m en 1:24–1:26»), en segundos o «m:ss». '
    + 'hr: pulso en ppm (solo max = «por debajo de»; solo min = «por encima de»). zone: zona del atleta (metric hr, pace o power; de 1 a 5, potencia hasta 6). '
    + 'power: vatios o % FTP (unit). speed: km/h. cadence: rpm o pasos/min. rpe: esfuerzo de 1 a 10. text: texto («trote suave», «ritmo de competición»).'),
  min: clock.optional(),
  max: clock.optional(),
  per_m: z.union([z.literal(100), z.literal(500), z.literal(1000)]).optional().describe('Solo pace: 1000 en carrera, 100 en natación, 500 en remo o SkiErg.'),
  metric: z.enum(['hr', 'pace', 'power']).optional().describe('Solo zone.'),
  unit: z.enum(['w', 'pct_ftp']).optional().describe('Solo power.'),
  note: z.string().trim().max(160).optional().describe('Aclaración entre paréntesis tras las cifras («techo 168»).'),
  text: z.string().trim().max(200).optional().describe('En text, el objetivo. En los demás, el texto original (opcional).'),
})

const step = z.strictObject({
  id,
  type: z.enum(['active', 'recovery', 'rest', 'station', 'other']).describe(
    'active: en movimiento (correr, pedalear, nadar). recovery: recuperar en movimiento (trote, caminar). rest: descanso parado (0 m; no lleva distancia). '
    + 'station: ejercicio o estación (Hyrox, circuito); sus metros no suman a los km de la sesión. other: cualquier otra cosa.'),
  label: z.string().trim().max(160).optional().describe('Nombre propio del paso («Caminar», «Entre series»).'),
  duration: z.strictObject({
    type: z.enum(['distance', 'time', 'reps', 'calories', 'hr_below', 'open']).describe('distance: metros. time: segundos. reps: repeticiones. calories: kcal. hr_below: hasta bajar de value ppm. open: sin duración fija (sin value).'),
    value: z.number().positive().max(1_000_000).optional(),
  }).describe('Cuánto dura el paso. Obligatorio.'),
  targets: z.array(target).max(4).optional().describe('De 0 a 4 objetivos; como mucho uno de cada tipo.'),
  notes: notes.describe('Nota del paso; el atleta la ve en su propia línea.'),
  swim: z.strictObject({
    stroke: z.enum(['free', 'back', 'breast', 'fly', 'im', 'choice']).optional(),
    drill: z.string().trim().max(120).optional(),
    equipment: z.array(z.enum(['pull_buoy', 'paddles', 'fins', 'snorkel', 'kickboard'])).max(5).optional(),
  }).optional().describe('Solo natación: estilo, ejercicio técnico y material.'),
  exercise: z.strictObject({
    name: z.string().trim().min(1).max(120),
    catalog_id: z.string().uuid().nullable().optional(),
  }).optional().describe('Solo station. Sin catalog_id se busca en el catálogo por nombre o alias; si no está, queda el nombre.'),
  load: z.strictObject({ kg: z.number().positive().max(500), count: z.number().int().min(1).max(4).optional() }).optional().describe('Carga de la estación: 2 × 24 kg es { kg: 24, count: 2 }.'),
  height_m: z.number().positive().max(5).optional().describe('Altura del objetivo (wall balls).'),
})

const repeatFields = {
  id,
  type: z.literal('repeat'),
  format: z.enum(['rounds', 'emom', 'amrap', 'for_time']).optional().describe('rounds (por defecto): times veces. emom: times rondas, cada interval_s segundos. amrap: máximo de rondas en time_cap_s. for_time: times rondas lo antes posible (time_cap_s opcional).'),
  times: z.number().int().min(1).max(100).optional().describe('Veces o rondas; obligatorio salvo en amrap.'),
  interval_s: z.number().positive().max(3600).optional().describe('rounds: «salida cada» en segundos (natación). emom: duración de cada ventana.'),
  interval_scope: z.enum(['step', 'round']).optional().describe('Solo emom. step (por defecto): un paso por ventana, alternando (6 rondas × 2 pasos × 60 s = 12 min). round: todos los pasos dentro de la misma ventana (6 × 60 s = 6 min).'),
  time_cap_s: z.number().positive().max(86400).optional().describe('amrap (obligatorio) o for_time: tiempo límite en segundos.'),
  skip_last_recovery: z.boolean().optional().describe('En rondas, por defecto true: en la última vuelta no se hacen la recuperación o el descanso del final (4 repeticiones = 3 recuperaciones). false: también tras la última.'),
  title: z.string().trim().max(160).optional(),
  notes,
}
const innerRepeat = z.strictObject({ ...repeatFields, items: z.array(step).min(1).max(60) })
const repeat = z.strictObject({
  ...repeatFields,
  items: z.array(z.union([step, innerRepeat])).min(1).max(60).describe('Pasos, o una repetición dentro (solo un nivel más). En emom y amrap, solo pasos.'),
})
const section = z.strictObject({
  id,
  kind: z.enum(['warmup', 'main', 'cooldown']).describe('warmup: calentamiento (como mucho uno, el primero). main: parte principal (uno o varios). cooldown: vuelta a la calma (como mucho una, la última).'),
  title: z.string().trim().max(160).optional().describe('Solo main: nombre del bloque («Bloque A · Series»).'),
  notes,
  items: z.array(z.union([step, repeat])).max(60),
})

// Contrato antiguo (hasta 0.27.0): se sigue aceptando y se guarda por pasos.
const block = z.strictObject({
  id: z.string().trim().min(1).max(160).optional(), label: z.string().trim().max(160).optional(),
  type: z.enum(['warmup', 'continuous', 'intervals', 'cooldown', 'station']),
  description: z.string().trim().max(800).optional(), notes: z.string().trim().max(800).optional(),
  distance_m: z.number().positive().max(300000).optional().describe('Distancia total del bloque sin repeticiones, en metros.'),
  duration_min: z.number().positive().max(1440).optional(),
  repetitions: z.number().int().min(1).max(100).optional(),
  distance_per_rep_m: z.number().positive().max(100000).optional().describe('Distancia de CADA repetición en metros.'),
  duration_per_rep_seconds: z.number().positive().max(86400).optional(),
  recovery_seconds: z.number().min(0).max(3600).optional().describe('Segundos por recuperación, nunca el total acumulado.'),
  recovery_distance_m: z.number().min(0).max(100000).optional().describe('Metros por recuperación activa.'),
  recovery_type: z.enum(['active', 'passive']).optional().describe('passive: parado (0 m). active: en movimiento.'),
  recovery_after_last_rep: z.boolean().optional().describe('Por defecto false: N repeticiones tienen N−1 recuperaciones.'),
  recovery_target_pace: z.string().trim().max(80).optional(),
  target_pace: z.string().trim().max(80).optional(), target_hr: z.string().trim().max(80).optional(), target_rpe: z.string().trim().max(40).optional(),
})

const preset = z.strictObject({
  key: z.enum(CARDIO_PRESET_KEYS as [string, ...string[]]).describe(
    'Esqueleto con las mismas cantidades que la web. run_rodaje, run_tirada_larga, run_series, run_tempo, run_fartlek, run_progressive, run_cuestas, run_run_walk, bike_series, '
    + 'swim_tecnica, swim_series, hyrox_simulation (simulación completa), hyrox_half (media simulación: 4 × 1 km + estación), hyrox_run_stations (4 × [1 km + 50 wall balls]), hybrid_emom (EMOM 12 min) y hybrid_amrap (AMRAP 20 min).'),
  division: z.enum(['open', 'pro', 'doubles']).optional().describe('Solo Hyrox; por defecto open.'),
  category: z.enum(['women', 'men', 'mixed']).optional().describe('Solo Hyrox; por defecto women. mixed solo en doubles.'),
  half: z.enum(['first', 'second']).optional().describe('Solo hyrox_half: las 4 primeras estaciones (por defecto) o las 4 últimas.'),
})

const plan = {
  planning_mode: mode.optional(),
  sport: z.enum(CARDIO_SPORT_KEYS as [string, ...string[]]).optional().describe('run, bike, swim, hybrid (híbrido o Hyrox) u other (pádel, elíptica…; el nombre de la sesión es su etiqueta).'),
  session_type: z.string().trim().min(1).max(40).optional().describe(`Tipo de sesión del deporte (deporte/tipo): ${cardioTypeListForAI().join('; ')}.`),
  activity_type: z.string().trim().min(1).max(80).optional().describe('Alternativa antigua a sport (Running, Bicicleta, Natación, Híbrido, Hyrox…).'),
  training_type: z.string().trim().max(120).optional().describe('Alternativa antigua a session_type (rodaje, series, umbral, tirada larga…).'),
  description: z.string().trim().max(6000).optional().describe('Por pasos: indicaciones para el atleta; se le muestran encima de los pasos; no repitas aquí los pasos. En texto libre (quick): el entrenamiento.'),
  pool_length_m: z.union([z.literal(25), z.literal(50)]).optional().describe('Solo natación: largo de la piscina.'),
  sections: z.array(section).min(1).max(6).optional().describe('Plan por pasos: bloques con pasos y repeticiones, en metros y segundos. Sustituye todos los pasos; conserva los id de los que siguen.'),
  preset: preset.optional().describe('Carga un esqueleto en vez de sections. preview_cardio_session devuelve el editable_plan resultante para ajustarlo.'),
  blocks: z.array(block).max(30).optional().describe('Contrato antiguo de bloques; se convierte a pasos. Mejor usa sections.'),
  declared: z.strictObject({
    distance_m: z.number().positive().max(300000).nullable().optional(),
    duration_s: z.number().positive().max(86400).nullable().optional(),
  }).optional().describe('Total previsto (lo mismo que target_distance_km y target_duration_min). Lo devuelve editable_plan.'),
  target_distance_km: z.number().positive().max(300).optional().describe('Por pasos: distancia prevista, solo si el total calculado no es exacto. Texto libre: la distancia de la sesión.'),
  target_distance_m: z.number().positive().max(300000).optional().describe('Igual que target_distance_km, en metros (natación). No enviar ambos.'),
  target_duration_min: z.number().positive().max(1440).optional().describe('Por pasos: tiempo previsto, solo si el total calculado no es exacto. Texto libre: el tiempo de la sesión.'),
  coach_notes: z.string().trim().max(3000).optional(),
}

/** Esquema de entrada del plan (sin client_id, nombre ni fecha). Lo usan las pruebas. */
export const cardioPlanInputSchema = z.strictObject(plan)

const PLAN_KEYS = ['planning_mode', 'sport', 'session_type', 'activity_type', 'training_type', 'pool_length_m', 'sections', 'preset', 'blocks', 'declared', 'target_distance_km', 'target_distance_m', 'target_duration_min']
const SESSION_EXTRA = ['client_id', 'coach_id', 'is_completed', 'actual_distance_km', 'actual_duration_min', 'created_at']
const fields = [...new Set([...CARDIO_PLAN_COLUMNS, ...SESSION_EXTRA])].join(', ')

function sessionOutput(row: Row) {
  const { structure: _structure, planned_structure: _planned, ...rest } = row
  return rest
}

function issuesMessage(error: unknown) {
  const issues = (error as { issues?: Array<{ where: string; message: string }> })?.issues
  if (!Array.isArray(issues) || issues.length < 2) return error instanceof Error ? error.message : 'El plan no es válido.'
  return issues.slice(0, 4).map((issue) => `${issue.where}: ${issue.message}`).join(' ') + (issues.length > 4 ? ` (y ${issues.length - 4} más)` : '')
}

function sameZones(a: Row | null, b: unknown) {
  if (!a || !b || typeof b !== 'object') return false
  const strip = ({ captured_at: _at, ...rest }: Row) => JSON.stringify(rest)
  return strip(a) === strip(b as Row)
}

export function registerCardioTools(server: any, db: Db, helpers: ToolHelpers = defaultHelpers) {
  const run = createToolRunner(db, helpers)
  function scoped(tool: string, input: any, action: (coach: string, today: string) => Promise<unknown>) {
    return run(tool, { coachId: input.coach_id, clientId: input.client_id, fallbackError: 'No se ha podido gestionar la sesión de cardio.' },
      ({ coachId, log, today }) => {
        log.record_id = input.session_id ?? null
        return action(coachId, today)
      })
  }
  async function read(coachId: string, input: any) {
    const { data, error } = await db.from('cardio_sessions').select(fields)
      .eq('coach_id', coachId).eq('client_id', input.client_id).eq('id', input.session_id).maybeSingle()
    if (error || !data) throw new Error('Sesión de cardio no encontrada en este cliente y espacio.')
    return data
  }

  /** Umbrales del atleta → contexto de la sesión. Si no se pueden leer, se mantiene el guardado. */
  async function contextFor(clientId: string, sport: string, today: string, current: Row | null) {
    try {
      const context = buildCardioPlanContext(await loadAthleteThresholds(db, clientId), { sport, today })
      const stored = current?.structure?.context
      return context && sameZones(context, stored) ? stored : context
    } catch {
      return undefined
    }
  }

  /** Enlaza las estaciones con el catálogo común (solo lectura). Sin catálogo, quedan por nombre. */
  async function linkStations(sections: any[]) {
    if (!hasUnlinkedStations(sections)) return sections
    try {
      const [exercises, aliases] = await Promise.all([
        db.from('exercise_catalog').select('id, name').eq('is_active', true),
        db.from('exercise_catalog_aliases').select('alias_key, catalog_exercise_id'),
      ])
      if (exercises.error) return sections
      return linkCatalogExercises(sections, { exercises: exercises.data ?? [], aliases: aliases.error ? [] : aliases.data ?? [] })
    } catch {
      return sections
    }
  }

  async function prepare(input: any, { clientId, today, current }: { clientId: string; today: string; current: Row | null }) {
    const existing = current ? editableCardioPlan(current) : null
    const name = input.name ?? current?.name ?? null
    const sport = requestedSport(input)?.sport ?? (input.preset ? buildCardioPreset(input.preset.key).sport : null) ?? existing?.sport ?? 'run'
    const draftInfo = cardioDraftFromInput(input, { existing, name })
    const structured = draftInfo.mode === 'structured'
    const context = structured ? await contextFor(clientId, sport, today, current) : undefined
    // Las series de bici eligen su objetivo según el contexto del atleta.
    const { draft, notices, suggestedName } = input.preset && context ? cardioDraftFromInput(input, { existing, name, context }) : draftInfo
    if (structured) draft.structure.sections = await linkStations(draft.structure.sections)
    let prepared
    try {
      // Sin umbrales (null) se quita el contexto; si no se han podido leer (undefined), al editar se mantiene el guardado.
      const planContext = !structured ? undefined : context === undefined ? (current ? undefined : null) : context
      prepared = prepareMcpCardioPlan(draft, { previous: current, context: planContext })
    } catch (error) {
      throw new Error(issuesMessage(error))
    }
    return { prepared, warnings: [...notices, ...prepared.warnings], suggestedName, name }
  }

  server.registerTool('preview_cardio_session', {
    title: 'Comprobar sesión de cardio sin guardar',
    description: 'Prepara una sesión igual que schedule_cardio_session, sin guardar nada. Devuelve athlete_view (exactamente lo que verá el atleta), totals (distancia y tiempo exactos, previstos o estimados), warnings y el editable_plan. Con preset devuelve el esqueleto (por ejemplo una simulación Hyrox con sus cargas) para ajustarlo antes de programarlo.',
    inputSchema: z.strictObject({ ...scope, ...plan, name: z.string().trim().min(1).max(160).optional(), scheduled_date: date.optional() }), annotations,
  }, (input: any) => scoped('preview_cardio_session', input, async (_coachId, today) => {
    const { prepared, warnings, suggestedName, name } = await prepare(input, { clientId: input.client_id, today, current: null })
    const row = { id: null, name: name ?? suggestedName, scheduled_date: input.scheduled_date ?? null, ...prepared.columns,
      coach_notes: input.coach_notes ?? null, notes: input.coach_notes ?? null }
    return { saved: false, suggested_name: suggestedName, ...cardioPlanOutput(row), warnings }
  }))

  server.registerTool('schedule_cardio_session', {
    title: 'Programar sesión de cardio',
    description: 'Añade una sesión de cardio por petición explícita. Por pasos (recomendado): sport, session_type, description (indicaciones) y sections con pasos y repeticiones, o un preset. En texto libre: planning_mode quick y description. Los totales se calculan solos; target_distance_km y target_duration_min son el total previsto y solo se usan si el cálculo no es exacto. Comprueba antes con preview_cardio_session.',
    inputSchema: z.strictObject({ ...scope, ...plan, name: z.string().trim().min(1).max(160), scheduled_date: date }), annotations: write,
  }, (input: any) => scoped('schedule_cardio_session', input, async (coachId, today) => {
    const { prepared, warnings } = await prepare(input, { clientId: input.client_id, today, current: null })
    const columns = prepared.columns
    const { data, error } = await db.from('cardio_sessions').insert({
      coach_id: coachId, client_id: input.client_id, name: input.name,
      scheduled_date: input.scheduled_date, date: input.scheduled_date,
      activity_type: columns.activity_type, training_type: columns.training_type,
      description: columns.description, structure: columns.structure, planned_structure: columns.planned_structure,
      target_distance_km: columns.target_distance_km, target_duration_min: columns.target_duration_min, target_pace: columns.target_pace,
      coach_notes: input.coach_notes ?? null, notes: input.coach_notes ?? null, is_completed: false,
    }).select(fields).single()
    if (error || !data) throw new Error('No se ha podido guardar la sesión de cardio.')
    return { created: true, session: sessionOutput(data), ...cardioPlanOutput(data), warnings }
  }))

  server.registerTool('get_cardio_session', {
    title: 'Leer cardio para editar',
    description: 'Lee una sesión del cliente con athlete_view (lo que ve el atleta), totals, editable_plan (el plan con los id de cada paso, listo para update_cardio_session) y expected_updated_at. stored_version 1 indica una sesión antigua: al editarla por pasos se guarda en el formato nuevo con la misma vista.',
    inputSchema: z.strictObject({ ...scope, session_id: z.string().uuid() }), annotations,
  }, (input: any) => scoped('get_cardio_session', input, async coachId => {
    const session = await read(coachId, input)
    return { session: sessionOutput(session), ...cardioPlanOutput(session), expected_updated_at: session.updated_at,
      note: 'Para editar, envía a update_cardio_session los campos de editable_plan que cambien (sections entero, con sus id). La edición no modifica resultados reales, finalización ni datos de Strava.' }
  }))

  server.registerTool('update_cardio_session', {
    title: 'Editar sesión de cardio',
    description: 'Edita una sesión existente, sin duplicarla. Lee antes get_cardio_session y envía expected_updated_at. sections sustituye todos los pasos: conserva los id de los que siguen (así se mantiene lo guardado de cada uno); sin id son nuevos y los que faltan se quitan. Cambiar solo el nombre, la fecha, las indicaciones (description) o las notas conserva el plan tal cual. Los totales se recalculan al cambiar los pasos; los resultados reales nunca se modifican.',
    inputSchema: z.strictObject({ ...scope, ...plan,
      session_id: z.string().uuid(), expected_updated_at: z.string().datetime({ offset: true }).nullable(),
      name: z.string().trim().min(1).max(160).optional(), scheduled_date: date.optional(),
    }), annotations: idempotentWriteAnnotations,
  }, (input: any) => scoped('update_cardio_session', input, async (coachId, today) => {
    const current = await read(coachId, input)
    if (current.updated_at !== input.expected_updated_at && Date.parse(current.updated_at) !== Date.parse(input.expected_updated_at)) throw new Error('La sesión cambió; vuelve a leer get_cardio_session.')
    const payload: Row = { updated_at: new Date().toISOString() }
    if (input.name !== undefined) payload.name = input.name
    if (input.scheduled_date !== undefined) { payload.scheduled_date = input.scheduled_date; payload.date = input.scheduled_date }
    let warnings: string[] = []
    if (PLAN_KEYS.some((key) => input[key] !== undefined)) {
      const result = await prepare(input, { clientId: input.client_id, today, current })
      warnings = result.warnings
      Object.assign(payload, result.prepared.columns)
      if (input.coach_notes !== undefined) { payload.coach_notes = input.coach_notes; payload.notes = input.coach_notes }
    } else {
      // Solo nombre, fecha, indicaciones o notas: el plan se conserva sin volver a prepararlo.
      const structure = current.structure && typeof current.structure === 'object' && !Array.isArray(current.structure) ? { ...current.structure } : null
      const planned = current.planned_structure && typeof current.planned_structure === 'object' && !Array.isArray(current.planned_structure) ? { ...current.planned_structure } : null
      if (input.description !== undefined) {
        if (structure?.mode === 'free_text' && !input.description.trim()) throw new Error('El texto libre requiere description.')
        payload.description = input.description
        if (structure) structure.description = input.description
        if (planned) planned.description = input.description
      }
      if (input.coach_notes !== undefined) {
        payload.coach_notes = input.coach_notes; payload.notes = input.coach_notes
        if (structure) structure.notes = input.coach_notes
        if (planned) planned.notes = input.coach_notes
      }
      if (input.description !== undefined || input.coach_notes !== undefined) {
        if (structure) payload.structure = structure
        if (planned) payload.planned_structure = planned
      }
    }
    let query = db.from('cardio_sessions').update(payload).eq('coach_id', coachId).eq('client_id', input.client_id).eq('id', input.session_id)
    query = input.expected_updated_at === null ? query.is('updated_at', null) : query.eq('updated_at', input.expected_updated_at)
    const { data, error } = await query.select(fields).maybeSingle()
    if (error || !data) throw new Error('No se ha podido editar la sesión o cambió durante el guardado. Vuelve a leer get_cardio_session.')
    return { updated: true, session: sessionOutput(data), ...cardioPlanOutput(data), warnings }
  }))
}
