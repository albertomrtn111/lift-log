import assert from 'node:assert/strict'
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@2.3.0'
import { registerAgendaTools } from './agenda.ts'
import { registerCardioTools } from './cardio.ts'
import { registerCoachWriteTools } from './coach-writes.ts'
import { registerClientTools } from './clients.ts'
import { registerHistoryTools } from './history.ts'
import { registerNutritionTools } from './nutrition.ts'
import { outputSchemas, withOutputSchemas } from './output-schemas.ts'
import { registerPrompts } from './prompts.ts'
import { registerProfileTools } from './profile.ts'
import { registerCoachProfileTools } from './coach-profile.ts'
import { registerScheduleTools } from './schedule.ts'
import { registerSeasonTools } from './season.ts'
import { registerStrengthSkipTools } from './strength-skips.ts'
import { registerStrengthWeekTools } from './strength-weeks.ts'
import { jsonResult, type ToolHelpers, toolError } from './shared.ts'

// Comprueba con el SDK real lo que las demás pruebas simulan: los esquemas se publican
// en tools/list y el resultado de tools/call lleva structuredContent validado.
const coach = '22222222-2222-4222-8222-222222222222'
const clients = [{ id: '11111111-1111-4111-8111-111111111111', full_name: 'Ana', status: 'active', start_date: '2026-01-01', next_checkin_date: '2026-10-15', checkin_frequency_days: 7 }]

const db = {
  from() {
    const query: any = {
      select() { return query }, order() { return query }, eq() { return query }, ilike() { return query }, range() { return query },
      then(resolve: any) { return Promise.resolve({ data: clients, error: null }).then(resolve) },
    }
    return query
  },
  rpc: () => Promise.resolve({ data: [], error: null }),
}
const helpers: ToolHelpers = {
  resolveCoach: async () => ({ coachId: coach, timeZone: 'Europe/Madrid' }),
  requireClient: async () => ({}),
  jsonResult, toolError, audit() {},
  now: () => new Date('2026-10-15T23:30:00Z'),
}

function server() {
  const instance = withOutputSchemas(new McpServer({ name: 'nexttrain-test', version: '0.0.0' }))
  registerClientTools(instance, db, helpers)
  registerProfileTools(instance, db, helpers)
  registerCoachProfileTools(instance, db, helpers)
  registerScheduleTools(instance, db, helpers)
  registerHistoryTools(instance, db, helpers)
  registerNutritionTools(instance, db, helpers)
  registerCardioTools(instance, db, helpers)
  registerAgendaTools(instance, db, helpers)
  registerCoachWriteTools(instance, db, helpers)
  // Con la fase 1 encendida, para que get_week_progress también publique su esquema de salida
  registerSeasonTools(instance, db, helpers, { strength: true })
  registerStrengthSkipTools(instance, db, helpers)
  registerStrengthWeekTools(instance, db, helpers)
  registerPrompts(instance)
  return instance
}

async function call(method: string, params: Record<string, unknown>) {
  const handler = createMcpHandler(server)
  const response = await handler.fetch(new Request('http://localhost/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }))
  const body = await response.text()
  const json = body.trim().startsWith('{') ? body : body.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5)).join('')
  const message = JSON.parse(json)
  if (message.error) throw new Error(JSON.stringify(message.error))
  return message.result
}

Deno.test('tools/list publishes an object outputSchema for every tool', async () => {
  const { tools } = await call('tools/list', {})
  const withoutSchema = tools.filter((tool: any) => tool.outputSchema?.type !== 'object').map((tool: any) => tool.name)
  assert.deepEqual(withoutSchema, [])
  // Las herramientas de index.ts no se registran aquí; el resto debe estar completo.
  const indexTools = ['who_am_i', 'get_client_overview', 'get_athlete_goal', 'set_athlete_goal', 'list_workspace_library', 'add_to_library', 'list_exercise_catalog', 'create_strength_program', 'create_coach_task', 'list_studio_sessions', 'get_studio_session', 'create_studio_session', 'update_studio_session', 'record_studio_sets', 'create_studio_request', 'list_training_groups', 'create_training_group', 'update_training_group', 'create_group_session', 'set_group_attendance', 'get_agenda', 'link_external_patient', 'list_exercise_media', 'attach_exercise_link', 'list_pending_reports', 'create_session_report', 'send_session_report']
  assert.equal(tools.length, Object.keys(outputSchemas).length - indexTools.length)
})

Deno.test('tools/call returns structuredContent together with the compact text', async () => {
  const result = await call('tools/call', { name: 'list_clients', arguments: {} })
  assert.equal(result.isError, undefined)
  assert.equal(result.structuredContent.today, '2026-10-16')
  assert.deepEqual(result.structuredContent.clients[0].attention_flags, ['sin_checkin', 'checkin_atrasado'])
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
})

Deno.test('prompts/list and prompts/get serve the guided workflows', async () => {
  const { prompts } = await call('prompts/list', {})
  assert.deepEqual(prompts.map((prompt: any) => prompt.name), ['revision_semanal', 'preparar_bloque_siguiente', 'planificar_temporada', 'bandeja_del_dia'])
  assert.deepEqual(prompts[0].arguments.map((argument: any) => [argument.name, argument.required]), [['cliente', true], ['checkin_id', false]])
  const result = await call('prompts/get', { name: 'revision_semanal', arguments: { cliente: 'Ana' } })
  assert.equal(result.messages[0].role, 'user')
  assert.match(result.messages[0].content.text, /get_checkins/)
})
