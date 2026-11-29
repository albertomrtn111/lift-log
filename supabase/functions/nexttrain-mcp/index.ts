import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@2.3.0'
import { pipeline } from 'npm:@supabase/middleware@1.0.0'
import { withOAuthProtectedResource, withSupabase } from 'npm:@supabase/server@1.9.0'
import { z } from 'npm:zod@4.3.6'
import { registerHistoryTools } from './history.ts'
import { registerNutritionTools } from './nutrition.ts'
import { registerCardioTools } from './cardio.ts'
import { registerClientTools } from './clients.ts'
import { loadAthleteProfile, profileSummary, registerProfileTools } from './profile.ts'
import { registerCoachProfileTools } from './coach-profile.ts'
import { loadCatalogView, registerLibraryTools, rolePermissions } from './library.ts'
import { registerStudioTools } from './studio.ts'
import { registerStudioReportTools } from './studio-reports.ts'
import { registerScheduleTools } from './schedule.ts'
import { withOutputSchemas } from './output-schemas.ts'
import { registerAgendaTools } from './agenda.ts'
import { registerCoachWriteTools } from './coach-writes.ts'
import { registerStrengthSkipTools } from './strength-skips.ts'
import { registerStrengthWeekTools } from './strength-weeks.ts'
import { registerPrompts } from './prompts.ts'
import { registerSeasonTools } from './season.ts'
import { SEASON_STRENGTH_ENABLED } from '../../../src/lib/season/strength-flag.js'
import { type Caller, callerFromClaims, checkSession, closedSessionResponse, createAudit, unavailableResponse } from './access.ts'
import {
  addDays,
  createToolRunner,
  type Db,
  defaultHelpers,
  idempotentWriteAnnotations,
  isoDate,
  jsonResult,
  readOnlyAnnotations,
  type Row,
  toolError,
  type ToolHelpers,
  toUtcDate,
  writeAnnotations,
} from './shared.ts'
import { SUPERSET_FIELD_DESCRIPTION, SUPERSET_TOOL_NOTE } from './strength-blocks.ts'
import { cardioListItem } from './cardio-plan.js'
import { CARDIO_PLAN_SELECT } from '../../../src/lib/cardio/plan-model.js'

const optionalCoachId = z.string().uuid().optional().describe(
  'Solo hace falta si el entrenador pertenece a más de un espacio de trabajo.',
)
const athleteGoalType = z.enum([
  'recomposition',
  'definition',
  'muscle_gain',
  'endurance',
  'competition',
  'health',
  'other',
])

// Solo ejercicios de la biblioteca: el grupo muscular y el nombre final los pone el catálogo.
const strengthExerciseSchema = z.object({
  catalog_exercise_id: z.string().uuid().optional().describe(
    'ID de list_exercise_catalog. Si se omite, name debe coincidir con un ejercicio o alias de la biblioteca.',
  ),
  name: z.string().trim().min(1).max(160).describe('Nombre del ejercicio en la biblioteca (list_exercise_catalog).'),
  sets: z.number().int().min(1).max(20).optional(),
  reps: z.string().trim().max(80).optional(),
  rir: z.number().min(0).max(10).optional(),
  rest_seconds: z.number().int().min(0).max(1800).optional(),
  notes: z.string().trim().max(800).optional(),
  superset: z.string().trim().min(1).max(40).optional().describe(SUPERSET_FIELD_DESCRIPTION),
})

const strengthDaySchema = z.object({
  name: z.string().trim().min(1).max(120),
  weekday: z.number().int().min(1).max(7).describe('1=lunes, 7=domingo'),
  exercises: z.array(strengthExerciseSchema).min(1).max(30),
})

function daysBetween(start: string, end: string) {
  return Math.floor((toUtcDate(end).getTime() - toUtcDate(start).getTime()) / 86_400_000)
}

function asNumber(value: unknown) {
  if (value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function createNextTrainServer(supabase: Db, caller: Caller) {
  const server = withOutputSchemas(new McpServer({
    name: 'nexttrain',
    title: 'NexTrain',
    version: '0.29.0',
    websiteUrl: 'https://nexttrain.ascenttech.cloud',
  }, {
    // Los clientes que cargan herramientas bajo demanda buscan por palabras: aquí van las del día a día del coach.
    instructions: [
      'NexTrain: herramientas del entrenador para leer y cambiar todo lo de sus atletas. Empieza con list_clients para obtener el client_id.',
      'Cómo trabaja el entrenador (metodología, reglas maestras, criterios de revisión y tono): get_coach_profile. Léelo antes de planificar, revisar o escribir al atleta y respétalo.',
      'Ficha del atleta (edad, sexo, altura, peso de referencia, notas, umbrales y zonas de FC, ritmo y potencia, perfil IA y cuestionario de alta): get_athlete_profile.',
      'Objetivos nutricionales (calorías, macros, proteína, hidratos, grasas, distintos en días de entreno y descanso): leer con get_current_nutrition; cambiarlos con create_macro_plan (nuevo bloque con fecha de inicio) o update_macro_plan (editar el plan vigente por plan_id).',
      'Dieta con comidas y alimentos: get_diet_plan, preview_diet_plan, create_diet_plan, update_diet_plan.',
      'Fuerza: create_strength_program, update_strength_program, update_strength_program_days; para superseries, biseries, triseries, series gigantes o circuitos, la misma etiqueta en el campo superset de 2 o más ejercicios seguidos. Cardio: schedule_cardio_session y update_cardio_session por pasos (sections con calentamiento, parte principal y vuelta a la calma; repeticiones, EMOM, AMRAP y estaciones), o con un preset (por ejemplo hyrox_simulation con división y categoría); preview_cardio_session devuelve lo que verá el atleta sin guardar. Una semana concreta del programa (notas para el atleta, descarga, series, reps o RIR de un ejercicio solo esa semana): get_strength_program_week y plan_strength_week. Temporada: create_season_plan, update_season_plan. Objetivo del atleta: set_athlete_goal.',
      // Fase 1 de la temporada con fuerza (interruptor en src/lib/season/strength-flag.js)
      ...(SEASON_STRENGTH_ENABLED ? ['Temporada con fuerza: get_season_plan, create_season_plan y update_season_weeks planifican la fuerza en sesiones, series y RIR. Cómo va una semana (programado, hecho y objetivo): get_week_progress.'] : []),
    ].join('\n'),
  }))
  // Todas las herramientas registran quién las usó (cuenta y asistente) con el mismo ayudante.
  const helpers: ToolHelpers = { ...defaultHelpers, audit: createAudit(supabase, caller) }
  const run = createToolRunner(supabase, helpers)

  server.registerTool(
    'who_am_i',
    {
      title: 'Comprobar acceso de entrenador',
      description: 'Devuelve los espacios a los que pertenece la cuenta conectada, con su rol y lo que puede hacer en cada uno. Si hay varios, las demás herramientas piden coach_id.',
      inputSchema: z.object({}),
      annotations: readOnlyAnnotations,
    },
    async () => {
      const { data, error } = await supabase
        .from('coach_memberships')
        .select('coach_id, role, status, coaches(name)')
        .eq('status', 'active')
        .in('role', ['owner', 'admin', 'coach'])

      await helpers.audit('who_am_i', { status: error ? 'error' : 'ok', result_count: data?.length ?? 0 })
      if (error) return toolError('No se ha podido comprobar la cuenta conectada.')
      return jsonResult({
        trainer_access: (data ?? []).map((access: Row) => ({ ...access, ...rolePermissions(access.role) })),
      })
    },
  )

  registerClientTools(server, supabase, helpers)
  registerProfileTools(server, supabase, helpers)
  registerCoachProfileTools(server, supabase, helpers)
  registerLibraryTools(server, supabase, helpers)
  registerStudioTools(server, supabase, helpers)
  registerStudioReportTools(server, supabase, helpers)

  server.registerTool(
    'get_client_overview',
    {
      title: 'Ver estado de un cliente',
      description: 'Resume ficha básica (edad, sexo, altura, notas), evolución, adherencia, bienestar, molestias, objetivo actual, próximos eventos y planificación de un cliente.',
      inputSchema: z.object({
        client_id: z.string().uuid(),
        coach_id: optionalCoachId,
      }),
      annotations: readOnlyAnnotations,
    },
    ({ client_id, coach_id }) => run('get_client_overview', {
      coachId: coach_id,
      clientId: client_id,
      fallbackError: 'No se ha podido cargar el cliente.',
    }, async ({ coachId, client, today }) => {

      const [checkinsResult, cardioResult, eventsResult, programsResult, goalResult, professionalsResult, profile] = await Promise.all([
        supabase
          .from('checkins')
          .select('id, submitted_at, period_start, period_end, weight_kg, weight_avg_kg, steps_avg, training_adherence_pct, nutrition_adherence_pct, sleep_avg_h, energy, hunger, stress, performance, injuries, notes, status')
          .eq('coach_id', coachId)
          .eq('client_id', client_id)
          .not('submitted_at', 'is', null)
          .order('submitted_at', { ascending: false })
          .limit(8),
        supabase
          .from('cardio_sessions')
          .select(`${CARDIO_PLAN_SELECT}, is_completed, actual_distance_km, actual_duration_min, rpe, feedback_notes`)
          .eq('coach_id', coachId)
          .eq('client_id', client_id)
          .gte('scheduled_date', addDays(today, -30))
          .lte('scheduled_date', addDays(today, 30))
          .order('scheduled_date', { ascending: true }),
        supabase
          .from('client_events')
          .select('id, title, event_date, event_type, status, priority, target, location')
          .eq('coach_id', coachId)
          .eq('client_id', client_id)
          .gte('event_date', today)
          .order('event_date', { ascending: true })
          .limit(10),
        supabase
          .from('training_programs')
          .select('id, name, weeks, total_weeks, status, effective_from, effective_to, training_days(id, name, default_weekday)')
          .eq('coach_id', coachId)
          .eq('client_id', client_id)
          .in('status', ['active', 'draft'])
          .order('created_at', { ascending: false })
          .limit(5),
        supabase
          .from('athlete_current_goals')
          .select('id, goal_type, title, start_date, target_date, notes, updated_at')
          .eq('coach_id', coachId)
          .eq('client_id', client_id)
          .maybeSingle(),
        // Dato de apoyo: si falla, el resumen del cliente sigue saliendo.
        supabase.rpc('client_professionals_list', { p_client_id: client_id }),
        // Igual que los profesionales: si la ficha falla, el resumen sigue saliendo sin ella.
        loadAthleteProfile(supabase, coachId, client_id, today).then(profileSummary).catch(() => null),
      ])

      const failed = [checkinsResult, cardioResult, eventsResult, programsResult, goalResult].find((item) => item.error)
      if (failed?.error) throw new Error('No se ha podido construir el resumen completo del cliente.')

      const checkins = checkinsResult.data ?? []
      const latest = checkins[0] ?? null
      const previous = checkins[1] ?? null
      const metricDelta = (key: string) => {
        const current = asNumber(latest?.[key])
        const before = asNumber(previous?.[key])
        return current == null || before == null ? null : Number((current - before).toFixed(2))
      }

      const attentionFlags: string[] = []
      if (!latest) attentionFlags.push('No hay check-ins enviados.')
      if (latest?.training_adherence_pct != null && latest.training_adherence_pct < 70) attentionFlags.push('Adherencia al entrenamiento por debajo del 70%.')
      if (latest?.nutrition_adherence_pct != null && latest.nutrition_adherence_pct < 70) attentionFlags.push('Adherencia nutricional por debajo del 70%.')
      if (latest?.sleep_avg_h != null && Number(latest.sleep_avg_h) < 6) attentionFlags.push('Media de sueño inferior a 6 horas.')
      if (latest?.energy != null && latest.energy <= 4) attentionFlags.push('Energía baja en el último check-in.')
      if (latest?.stress != null && latest.stress >= 7) attentionFlags.push('Estrés alto en el último check-in.')
      if (latest?.injuries?.trim()) attentionFlags.push('Ha comunicado lesión o molestias.')
      if (client?.next_checkin_date && client.next_checkin_date < today) attentionFlags.push('El próximo check-in está atrasado.')

      return {
        client,
        profile,
        today,
        attention_flags: attentionFlags,
        latest_checkin: latest,
        recent_trend: {
          compared_with: previous?.submitted_at ?? null,
          weight_kg_delta: metricDelta('weight_avg_kg'),
          training_adherence_points_delta: metricDelta('training_adherence_pct'),
          nutrition_adherence_points_delta: metricDelta('nutrition_adherence_pct'),
          sleep_hours_delta: metricDelta('sleep_avg_h'),
          energy_delta: metricDelta('energy'),
          stress_delta: metricDelta('stress'),
        },
        recent_checkins: checkins,
        current_goal: goalResult.data
          ? {
            ...goalResult.data,
            days_until_end: daysBetween(today, goalResult.data.target_date),
            deadline_status: goalResult.data.target_date < today
              ? 'overdue'
              : goalResult.data.target_date === today
                ? 'ends_today'
                : 'upcoming',
          }
          : null,
        // Totales que cuentan (nunca una suma parcial) y el resumen del plan, sin los pasos.
        cardio_window: (cardioResult.data ?? []).map((session: Row) => cardioListItem(session, { plan: false })),
        upcoming_events: eventsResult.data ?? [],
        training_programs: programsResult.data ?? [],
        professionals: professionalsResult.data ?? [],
      }
    }),
  )

  server.registerTool(
    'get_athlete_goal',
    {
      title: 'Consultar objetivo actual del atleta',
      description: 'Devuelve la fase u objetivo actual del atleta, su periodo y los días que faltan para la fecha límite.',
      inputSchema: z.object({
        client_id: z.string().uuid(),
        coach_id: optionalCoachId,
      }),
      annotations: readOnlyAnnotations,
    },
    ({ client_id, coach_id }) => run('get_athlete_goal', {
      coachId: coach_id,
      clientId: client_id,
      fallbackError: 'No se ha podido consultar el objetivo actual.',
    }, async ({ coachId, today }) => {
      const { data, error } = await supabase
        .from('athlete_current_goals')
        .select('id, goal_type, title, start_date, target_date, notes, updated_at')
        .eq('coach_id', coachId)
        .eq('client_id', client_id)
        .maybeSingle()
      if (error) throw new Error('No se ha podido consultar el objetivo actual.')

      const goal = data
        ? {
          ...data,
          days_until_end: daysBetween(today, data.target_date),
          deadline_status: data.target_date < today
            ? 'overdue'
            : data.target_date === today
              ? 'ends_today'
              : 'upcoming',
        }
        : null

      return { client_id, current_goal: goal }
    }),
  )

  server.registerTool(
    'set_athlete_goal',
    {
      title: 'Definir objetivo actual del atleta',
      description: 'Crea o actualiza el objetivo actual del atleta con tipo, descripción y fechas. Úsala tras una petición explícita del entrenador.',
      inputSchema: z.object({
        client_id: z.string().uuid(),
        goal_type: athleteGoalType,
        title: z.string().trim().min(1).max(160),
        start_date: isoDate,
        target_date: isoDate,
        notes: z.string().trim().max(1000).optional(),
        coach_id: optionalCoachId,
      }),
      annotations: idempotentWriteAnnotations,
    },
    async (input) => {
      if (input.target_date < input.start_date) {
        return toolError('La fecha límite debe ser igual o posterior a la fecha de inicio.')
      }

      return run('set_athlete_goal', {
        coachId: input.coach_id,
        clientId: input.client_id,
        fallbackError: 'No se ha podido guardar el objetivo actual.',
      }, async ({ coachId, log }) => {
        const { data, error } = await supabase
          .from('athlete_current_goals')
          .upsert({
            coach_id: coachId,
            client_id: input.client_id,
            goal_type: input.goal_type,
            title: input.title,
            start_date: input.start_date,
            target_date: input.target_date,
            notes: input.notes?.trim() || null,
            updated_at: new Date().toISOString(),
          }, { onConflict: 'coach_id,client_id' })
          .select('id, goal_type, title, start_date, target_date, notes, updated_at')
          .single()

        if (error || !data) throw new Error('No se ha podido guardar el objetivo actual.')
        log.record_id = data.id
        return { saved: true, current_goal: data }
      })
    },
  )

  registerScheduleTools(server, supabase, helpers)

  server.registerTool(
    'list_exercise_catalog',
    {
      title: 'Consultar biblioteca de ejercicios',
      description: 'Lista los ejercicios de fuerza de la biblioteca común. create_strength_program solo admite ejercicios de esta lista (nombre exacto, alias o catalog_exercise_id).',
      inputSchema: z.object({
        search: z.string().trim().max(80).optional().describe('Texto a buscar en el nombre, el grupo o los nombres alternativos.'),
        block: z.string().trim().max(60).optional().describe('Nombre del bloque, por ejemplo Empuje horizontal o Core antirrotación.'),
        primary_group: z.string().trim().max(40).optional().describe('Grupo exacto, por ejemplo Pecho, Espalda o Cuádriceps.'),
        coach_id: optionalCoachId,
      }),
      annotations: readOnlyAnnotations,
    },
    (input) => run('list_exercise_catalog', {
      coachId: input.coach_id,
      fallbackError: 'No se ha podido consultar la biblioteca de ejercicios.',
    }, async ({ coachId, log }) => {
      const exercises = await loadCatalogView(supabase, coachId, {
        search: input.search,
        primaryGroup: input.primary_group,
        block: input.block,
      })

      log.result_count = exercises.length
      return { exercises }
    }),
  )

  server.registerTool(
    'create_strength_program',
    {
      title: 'Crear programa de fuerza',
      description: 'Crea un programa de fuerza completo con días y ejercicios de la biblioteca (consulta list_exercise_catalog). Si algún ejercicio no está en la biblioteca no se crea nada y el error lo indica. Por seguridad se crea en borrador salvo que status sea active. active archiva el programa activo anterior del cliente y no admite fecha de inicio futura. ' + SUPERSET_TOOL_NOTE,
      inputSchema: z.object({
        client_id: z.string().uuid(),
        name: z.string().trim().min(1).max(160),
        effective_from: isoDate,
        weeks: z.number().int().min(1).max(52),
        status: z.enum(['draft', 'active']).default('draft'),
        days: z.array(strengthDaySchema).min(1).max(7),
        coach_id: optionalCoachId,
      }),
      annotations: writeAnnotations,
    },
    (input) => run('create_strength_program', {
      coachId: input.coach_id,
      clientId: input.client_id,
      fallbackError: 'No se ha podido crear el programa de fuerza.',
    }, async ({ coachId, log }) => {
      // Una única transacción en Postgres: si falla un día o ejercicio no queda nada guardado.
      const { data, error } = await supabase.rpc('create_nexttrain_strength_program', {
        p_coach_id: coachId,
        p_client_id: input.client_id,
        p_payload: {
          name: input.name,
          weeks: input.weeks,
          status: input.status,
          effective_from: input.effective_from,
          days: input.days,
        },
      })
      if (error || !data?.id) {
        // P0001 y 42501 son los mensajes propios de la función; el resto se oculta.
        const ownMessage = error && ['P0001', '42501'].includes(error.code) ? error.message : null
        throw new Error(ownMessage ?? 'No se ha podido crear el programa de fuerza. No se guardó ningún cambio.')
      }

      log.record_id = data.id
      return {
        created: true,
        program: {
          id: data.id,
          client_id: input.client_id,
          name: data.name,
          status: data.status,
          effective_from: data.effective_from,
          effective_to: data.effective_to,
          weeks: data.weeks,
          days: data.day_count,
          exercises: data.exercise_count,
        },
        archived_program_ids: data.archived_program_ids ?? [],
      }
    }),
  )

  server.registerTool(
    'create_coach_task',
    {
      title: 'Crear tarea de seguimiento',
      description: 'Añade una tarea a la agenda del entrenador, opcionalmente vinculada a un cliente.',
      inputSchema: z.object({
        task_date: isoDate,
        title: z.string().trim().min(1).max(200),
        description: z.string().trim().max(2000).optional(),
        priority: z.enum(['normal', 'high']).default('normal'),
        client_id: z.string().uuid().optional(),
        coach_id: optionalCoachId,
      }),
      annotations: writeAnnotations,
    },
    (input) => run('create_coach_task', {
      coachId: input.coach_id,
      clientId: input.client_id ?? null,
      fallbackError: 'No se ha podido crear la tarea.',
    }, async ({ coachId, log }) => {
      const { data, error } = await supabase
        .from('coach_tasks')
        .insert({
          coach_id: coachId,
          client_id: input.client_id ?? null,
          task_date: input.task_date,
          title: input.title,
          description: input.description ?? null,
          priority: input.priority,
          status: 'pending',
        })
        .select('id, client_id, task_date, title, priority, status')
        .single()

      if (error) throw new Error('No se ha podido crear la tarea.')
      log.record_id = data.id
      return { created: true, task: data }
    }),
  )

  registerHistoryTools(server, supabase, helpers)
  registerNutritionTools(server, supabase, helpers)
  registerCardioTools(server, supabase, helpers)
  registerAgendaTools(server, supabase, helpers)
  registerCoachWriteTools(server, supabase, helpers)
  registerStrengthSkipTools(server, supabase, helpers)
  registerStrengthWeekTools(server, supabase, helpers)
  registerSeasonTools(server, supabase, helpers)
  registerPrompts(server)

  return server
}

Deno.serve(
  pipeline(
    [withOAuthProtectedResource(), withSupabase({ auth: 'user' })],
    async (request, { supabase, jwtClaims }) => {
      const caller = callerFromClaims(jwtClaims)
      // Solo tokens de usuario con la sesión todavía abierta (desconectar en Ajustes corta al momento).
      const session = await checkSession(supabase, caller)
      if (session === 'closed') return closedSessionResponse()
      if (session === 'unavailable') return unavailableResponse()
      const handler = createMcpHandler(() => createNextTrainServer(supabase, caller))
      return handler.fetch(request)
    },
  ),
)
