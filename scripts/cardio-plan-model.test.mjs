import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  CARDIO_PLAN_COLUMNS, CARDIO_PLAN_SELECT, cardioPlanInput, expandSteps, fromV1Blocks, isCardioPlanV2,
  normalizeCardioPlanV2, readCardioPlan,
} from '../src/lib/cardio/plan-model.js'
import { parseLegacyTarget } from '../src/lib/cardio/plan-targets.js'

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/cardio/${name}.json`, import.meta.url), 'utf8'))
const v1Rows = Object.fromEntries(fixture('v1-rows').map(({ key, row }) => [key, row]))
const textRows = Object.fromEntries(fixture('text-rows').map(({ key, row }) => [key, row]))
const v2Rows = Object.fromEntries(fixture('v2-examples').map(({ key, row }) => [key, row]))
const readRow = (row) => readCardioPlan(cardioPlanInput(row))

test('las columnas que leen todos y la fila plana', () => {
  assert.deepEqual([...CARDIO_PLAN_COLUMNS], ['id', 'name', 'scheduled_date', 'activity_type', 'training_type', 'description', 'structure',
    'planned_structure', 'target_distance_km', 'target_duration_min', 'target_pace', 'coach_notes', 'notes', 'source_provider', 'updated_at'])
  assert.equal(CARDIO_PLAN_SELECT, CARDIO_PLAN_COLUMNS.join(', '))
  const input = cardioPlanInput({ id: 'x', name: 'Rodaje', target_distance_km: '8.5', client_id: 'otro', actual_distance_km: 9 })
  assert.deepEqual(Object.keys(input), [...CARDIO_PLAN_COLUMNS])
  assert.equal(input.target_distance_km, 8.5)
  assert.equal(input.description, null)
  assert.ok(!('client_id' in input))
})

test('el atleta no recibe aiPlan y la fila original no cambia', () => {
  const row = { ...v1Rows['umbral-3x3'] }
  row.structure = { ...row.structure, aiPlan: { block: 'interno' } }
  row.planned_structure = { ...row.planned_structure, aiPlan: { block: 'interno' } }
  const athlete = cardioPlanInput(row, { audience: 'athlete' })
  assert.ok(!('aiPlan' in athlete.structure))
  assert.ok(!('aiPlan' in athlete.planned_structure))
  assert.deepEqual(athlete.structure.blocks, row.structure.blocks)
  assert.ok('aiPlan' in row.structure, 'no se modifica la fila')
  assert.ok('aiPlan' in cardioPlanInput(row, { audience: 'coach' }).structure)
})

test('cada forma guardada se lee con su fuente (diseño §3.5)', () => {
  for (const row of Object.values(v1Rows)) assert.equal(readRow(row).source, 'blocks_v1', row.id)
  for (const key of ['umbral-3x3', 'series-2x5x400', 'rodaje-45', 'hyrox-simulacion', 'emom-estaciones']) assert.equal(readRow(v2Rows[key]).source, 'steps', key)
  assert.equal(readRow(v2Rows['texto-libre']).source, 'text')
  assert.equal(readRow(textRows['texto-libre']).source, 'text')
  assert.equal(readRow(textRows['sin-modo']).source, 'text')
  assert.equal(readRow(textRows['sin-modo']).freeText, 'Rodaje de 40 min a ritmo cómodo')
  assert.equal(readRow(textRows['strava-carrera-vacia']).source, 'empty')
  assert.equal(readRow(textRows['strava-bici-vacia']).source, 'empty')
  assert.equal(readRow({}).source, 'empty')
  assert.equal(readCardioPlan(null).source, 'empty')
})

test('texto libre con bloques antiguos en planned_structure: se ignoran los bloques, como hoy', () => {
  const read = readRow(textRows['texto-libre-bloques-antiguos'])
  assert.equal(read.source, 'text')
  assert.equal(read.plan, null)
  assert.equal(read.freeText, '300 m + 4×50 m + 4×200 m + 100 m')
})

test('planned_structure vacío ([]) con los bloques en structure, y planned_structure como array antiguo', () => {
  const fartlek = readRow(v1Rows['fartlek-calentamiento'])
  assert.equal(fartlek.source, 'blocks_v1')
  assert.deepEqual(fartlek.plan.sections.map((section) => section.kind), ['warmup', 'main', 'cooldown'])
  const legacyArray = readRow({ structure: { mode: 'structured', trainingType: 'rodaje', blocks: [] }, planned_structure: [{ type: 'continuous', distance: 5 }] })
  assert.equal(legacyArray.source, 'blocks_v1')
  assert.deepEqual(legacyArray.plan.sections[0].items[0].duration, { type: 'distance', value: 5000 })
})

test('un bloque que no se reconoce pasa a un paso «otro» y nunca vacía el plan', () => {
  const read = readRow({ structure: { mode: 'structured', trainingType: 'rodaje', description: 'Mi sesión', blocks: [
    { type: 'drills', description: 'Skipping y talones', duration: 5 },
    { type: 'continuous', distance: 6, label: 'Continuo' },
  ] } })
  assert.equal(read.source, 'blocks_v1')
  const [other, active] = read.plan.sections[0].items
  assert.deepEqual(other, { id: 'st-v1-1', type: 'other', duration: { type: 'time', value: 300 }, notes: 'Skipping y talones' })
  assert.equal(active.type, 'active')
  assert.equal(read.message, 'Mi sesión', 'con bloques raros no se toma la indicación por un resumen')
})

test('indicaciones v1: se ocultan los dos textos automáticos y se ven las escritas', () => {
  assert.equal(readRow(v1Rows['fartlek-calentamiento']).message, null, 'resumen del editor web, varios bloques')
  assert.equal(readRow(v1Rows['series-resumen-web']).message, null, 'resumen del editor web')
  assert.equal(readRow(v1Rows['rodaje-suave']).message, null, 'resumen de un solo bloque')
  assert.equal(readRow(v1Rows['correr-caminar']).message, null, 'descripciones de los bloques unidas (MCP)')
  assert.equal(readRow(v1Rows['series-mcp-joined']).message, null)
  assert.equal(readRow(v1Rows['rodaje-rectas']).message, null)
  assert.equal(readRow(v1Rows['umbral-3x3']).message, v1Rows['umbral-3x3'].description)
  assert.equal(readRow(v1Rows['natacion-6x100']).message, 'Técnica · respiración cada 3 brazadas en todo el calentamiento', 'lleva «·» pero no es un resumen')
  assert.equal(readRow(v1Rows['hibrido-estaciones']).message.startsWith('Jueves · día híbrido'), true)
  assert.ok(readRow(v1Rows['series-indicacion-larga']).message.length > 250)
  // Sin indicación en structure, se usa la columna.
  const row = { ...v1Rows['umbral-3x3'], structure: { ...v1Rows['umbral-3x3'].structure, description: '' } }
  assert.equal(readRow(row).message, row.description)
  // El plan convertido lleva la indicación ya filtrada.
  assert.equal(readRow(v1Rows['fartlek-calentamiento']).plan.description, '')
})

test('de v1 a v2: Umbral 3 × 3 km sale como el ejemplo 1 del diseño', () => {
  const plan = readRow(v1Rows['umbral-3x3']).plan
  const example = normalizeCardioPlanV2(v2Rows['umbral-3x3'].structure)
  // Los ids salen de la posición y el texto leído de un campo antiguo lleva la pista de su campo.
  const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([name]) => name !== key))
  const strip = (items) => items.map((raw) => {
    const item = without(raw, 'id')
    if (item.type === 'repeat') return { ...item, items: strip(item.items) }
    return item.targets ? { ...item, targets: item.targets.map((target) => without(target, 'hint')) } : item
  })
  assert.deepEqual(plan.sections.map((section) => section.kind), example.sections.map((section) => section.kind))
  assert.deepEqual(strip(plan.sections[0].items), strip(example.sections[0].items))
  assert.deepEqual(strip(plan.sections[1].items), strip(example.sections[1].items))
  assert.deepEqual(strip(plan.sections[2].items)[0].targets, strip(example.sections[2].items)[0].targets)
  assert.equal(plan.sport, 'run')
  assert.equal(plan.sessionType, 'series')
})

test('fromV1Blocks: bloques de sesión, agrupación y cualquier orden', () => {
  const sections = fromV1Blocks([
    { type: 'continuous', label: 'Calentamiento suave', duration: 10 },
    { type: 'warmup', duration: 5 },
    { type: 'continuous', label: 'Continuo', distance: 3 },
    { type: 'continuous', label: 'Enfriamiento', duration: 5 },
    { type: 'intervals', sets: 2, workDistance: 0.4 },
    { type: 'cooldown', duration: 5 },
  ])
  assert.deepEqual(sections.map((section) => [section.kind, section.items.length]), [['warmup', 2], ['main', 1], ['cooldown', 1], ['main', 1], ['cooldown', 1]])
  assert.equal(sections[0].items[0].label, 'Calentamiento suave', 'una etiqueta propia se conserva')
  assert.equal(sections[1].items[0].label, undefined, '«Continuo» es la etiqueta por defecto')
})

test('fromV1Blocks: series, recuperaciones y unidades', () => {
  const [section] = fromV1Blocks([
    { type: 'intervals', label: 'Bloque 2', description: 'Rectas', sets: 4, workDuration: 0.3333333333333333, restDuration: 1 },
    { type: 'intervals', sets: 3, workDistance: 1, restDuration: 0.5, restType: 'passive', restAfterLastRep: true },
    { type: 'intervals', sets: 2, workDistance: 1, restDistance: 0.2, restType: 'passive' },
    { type: 'intervals', sets: 0, workDistance: 0.05 },
  ])
  const [noType, passive, passiveWithDistance, badSets] = section.items
  assert.deepEqual(noType, { id: 'rep-v1-1', type: 'repeat', format: 'rounds', times: 4, skip_last_recovery: true, title: 'Bloque 2', notes: 'Rectas', items: [
    { id: 'st-v1-1-w', type: 'active', duration: { type: 'time', value: 20 } },
    { id: 'st-v1-1-r', type: 'recovery', duration: { type: 'time', value: 60 } },
  ] }, 'una pausa antigua sin tipo no se da por parada')
  assert.equal(passive.items[1].type, 'rest')
  assert.deepEqual(passive.items[1].duration, { type: 'time', value: 30 })
  assert.equal(passive.skip_last_recovery, false, 'restAfterLastRep: true')
  assert.equal(passiveWithDistance.items[1].type, 'recovery', 'con distancia no es un descanso parado')
  assert.equal(badSets.times, 1)
  assert.deepEqual(badSets.items[0].duration, { type: 'distance', value: 50 })
})

test('fromV1Blocks: estaciones en híbrido y pausas en carrera', () => {
  const hybrid = readRow(v1Rows['hibrido-estaciones']).plan
  const station = hybrid.sections[1].items[0]
  assert.equal(station.type, 'station')
  assert.equal(station.exercise, undefined)
  assert.deepEqual(station.duration, { type: 'time', value: 600 })
  assert.deepEqual(station.targets, [{ type: 'rpe', min: 5, max: 6, text: '5–6/10' }])
  assert.match(station.notes, /\n- 8 burpees\n/, 'se conservan los saltos de línea')
  const walk = readRow(v1Rows['correr-caminar']).plan.sections[1].items
  assert.deepEqual(walk[1], { id: 'st-v1-3', type: 'other', label: 'Caminar 2 min recuperando', duration: { type: 'time', value: 120 }, targets: [{ type: 'rpe', min: 1, max: 2, text: '1–2' }] })
  assert.equal(walk[3].label, undefined, 'más de 60 caracteres: va a la nota')
  assert.match(walk[3].notes, /^Caminar 1 min 30 s; si te cuesta/)
})

test('fromV1Blocks: distancia y tiempo a la vez, y el antiguo intensity', () => {
  const [section] = fromV1Blocks([{ type: 'warmup', distance: 2, duration: 12, intensity: 'suave', description: '2 km suaves', notes: 'sin reloj' }])
  assert.deepEqual(section.items[0], {
    id: 'st-v1-1', type: 'active', duration: { type: 'distance', value: 2000 },
    targets: [{ type: 'time', min: 720, max: 720 }, { type: 'text', text: 'suave', hint: 'pace' }],
    notes: '2 km suaves\nsin reloj',
  })
})

test('lectura de los textos de objetivo (diseño §3.5)', () => {
  const cases = [
    [['<145', 'hr'], { type: 'hr', max: 145, text: '<145' }],
    [['≤155 ppm', 'hr'], { type: 'hr', max: 155, text: '≤155 ppm' }],
    [['< 160', 'hr'], { type: 'hr', max: 160, text: '< 160' }],
    [['>150', 'hr'], { type: 'hr', min: 150, text: '>150' }],
    [['145', 'hr'], { type: 'hr', min: 145, max: 145, text: '145' }],
    [['162-166 (techo 168)', 'hr'], { type: 'hr', min: 162, max: 166, note: 'techo 168', text: '162-166 (techo 168)' }],
    [['160–168 ppm; techo orientativo 170 ppm', 'hr'], { type: 'hr', min: 160, max: 168, note: 'techo orientativo 170 ppm', text: '160–168 ppm; techo orientativo 170 ppm' }],
    [['<=150 (subidas <=155)', 'hr'], { type: 'hr', max: 150, note: 'subidas <=155', text: '<=150 (subidas <=155)' }],
    [['Z2', 'hr'], { type: 'zone', metric: 'hr', min: 2, max: 2, text: 'Z2' }],
    [['Z1–Z2', 'hr'], { type: 'zone', metric: 'hr', min: 1, max: 2, text: 'Z1–Z2' }],
    [['zona 3', 'hr'], { type: 'zone', metric: 'hr', min: 3, max: 3, text: 'zona 3' }],
    [['4:24-4:28/km', 'pace'], { type: 'pace', per_m: 1000, min: 264, max: 268, text: '4:24-4:28/km' }],
    [['4:30–4:25/km', 'pace'], { type: 'pace', per_m: 1000, min: 265, max: 270, text: '4:30–4:25/km' }],
    [['6:00', 'pace', 'run'], { type: 'pace', per_m: 1000, min: 360, max: 360, text: '6:00' }],
    [['1:45', 'pace', 'swim'], { type: 'pace', per_m: 100, min: 105, max: 105, text: '1:45' }],
    [['1:55/500 m', 'pace'], { type: 'pace', per_m: 500, min: 115, max: 115, text: '1:55/500 m' }],
    [['suave', 'pace'], { type: 'text', text: 'suave', hint: 'pace' }],
    [['trote suave', 'pace'], { type: 'text', text: 'trote suave', hint: 'pace' }],
    [['Por FC y sensaciones, no ritmo fijo', 'pace'], { type: 'text', text: 'Por FC y sensaciones, no ritmo fijo', hint: 'pace' }],
    [['2/10', 'rpe'], { type: 'rpe', min: 2, max: 2, text: '2/10' }],
    [['1–2', 'rpe'], { type: 'rpe', min: 1, max: 2, text: '1–2' }],
    [['6–7/10', 'rpe'], { type: 'rpe', min: 6, max: 7, text: '6–7/10' }],
    [['3-4/10', 'rpe'], { type: 'rpe', min: 3, max: 4, text: '3-4/10' }],
    [['230-250 W', null], { type: 'power', unit: 'w', min: 230, max: 250, text: '230-250 W' }],
    [['88-94% FTP', null], { type: 'power', unit: 'pct_ftp', min: 88, max: 94, text: '88-94% FTP' }],
    [['85-90 rpm', null], { type: 'cadence', min: 85, max: 90, text: '85-90 rpm' }],
    [['28-30 km/h', null], { type: 'speed', min: 28, max: 30, text: '28-30 km/h' }],
    [['Z2', 'pace', 'bike'], { type: 'zone', metric: 'power', min: 2, max: 2, text: 'Z2' }],
  ]
  for (const [args, expected] of cases) assert.deepEqual(parseLegacyTarget(...args), expected, args[0])
  // Solo se rellenan cifras si se entiende todo el texto.
  assert.deepEqual(parseLegacyTarget('162-166 si hace calor más', 'hr'), { type: 'text', text: '162-166 si hace calor más', hint: 'hr' })
  assert.deepEqual(parseLegacyTarget('4:24 y luego bajar', 'pace'), { type: 'text', text: '4:24 y luego bajar', hint: 'pace' })
  assert.equal(parseLegacyTarget('  ', 'hr'), null)
  assert.equal(parseLegacyTarget(undefined, 'hr'), null)
  // Un número suelto en el campo de esfuerzo es esfuerzo, no ritmo ni pulso.
  assert.deepEqual(parseLegacyTarget('7', 'rpe'), { type: 'rpe', min: 7, max: 7, text: '7' })
  assert.deepEqual(parseLegacyTarget('7', 'pace'), { type: 'text', text: '7', hint: 'pace' })
})

test('lectura de planes v2: solo claves del esquema, ids, rangos ordenados y tipos válidos', () => {
  const plan = normalizeCardioPlanV2({
    mode: 'structured', version: 2, sport: 'run', description: ' Hola ', aiPlan: { x: 1 }, estimate: { distance_m: 1 }, blocks: [{ type: 'continuous' }],
    context: { easy_pace_s_per_km: 330 }, declared: { distance_m: 13000, duration_s: 0 }, pool_length_m: 33,
    sections: [{ kind: 'raro', items: [
      { type: 'active', duration: { type: 'distance', value: '400' }, targets: [{ type: 'pace', min: 270, max: 264, per_m: 1000 }, { type: 'nada' }, { type: 'hr' }], extra: true },
      { type: 'repeat', times: 300, items: [{ type: 'saltar', duration: { type: 'time' } }] },
      { type: 'repeat', format: 'amrap', time_cap_s: 1200, interval_scope: 'round', items: [] },
    ] }],
  })
  assert.equal(plan.description, 'Hola')
  assert.ok(!('aiPlan' in plan) && !('estimate' in plan) && !('blocks' in plan))
  assert.deepEqual(plan.declared, { distance_m: 13000, duration_s: null })
  assert.equal(plan.pool_length_m, undefined)
  assert.deepEqual(plan.context, { easy_pace_s_per_km: 330 })
  const [section] = plan.sections
  assert.equal(section.kind, 'main')
  assert.equal(section.id, 'sec-1')
  assert.deepEqual(section.items[0], { id: 'st-1-1', type: 'active', duration: { type: 'distance', value: 400 }, targets: [{ type: 'pace', min: 264, max: 270, per_m: 1000 }] })
  assert.equal(section.items[1].times, 100)
  assert.deepEqual(section.items[1].items[0], { id: 'st-1-2-1', type: 'other', duration: { type: 'open' } })
  assert.deepEqual(section.items[2], { id: 'rep-1-3', type: 'repeat', format: 'amrap', skip_last_recovery: false, items: [], time_cap_s: 1200 })
  assert.ok(isCardioPlanV2({ mode: 'structured', version: 2, sections: [] }))
  assert.ok(!isCardioPlanV2({ mode: 'structured', version: 1, sections: [] }))
  assert.ok(!isCardioPlanV2({ mode: 'free_text', version: 2, sections: [] }))
})

test('una fila v2 se lee de structure y no de la sombra v1', () => {
  const row = structuredClone(v2Rows['umbral-3x3'])
  row.structure.blocks = [{ type: 'continuous', distance: 99, description: 'sombra' }]
  const read = readRow(row)
  assert.equal(read.source, 'steps')
  assert.equal(read.plan.sections.length, 3)
  assert.equal(read.message, row.structure.description)
  assert.equal(readRow({ ...row, structure: { ...row.structure, description: '' } }).message, null, 'en v2 las indicaciones pueden ir vacías')
})

test('expandSteps despliega repeticiones anidadas, EMOM y AMRAP', () => {
  const series = expandSteps(readRow(v2Rows['series-2x5x400']).plan)
  // 1 calentamiento + 2 × (5 × 400 m + 4 descansos) + 1 «entre series» + 1 vuelta a la calma
  assert.equal(series.length, 21)
  assert.equal(series.filter((occurrence) => occurrence.step.id === 'st-2').length, 10)
  assert.equal(series.filter((occurrence) => occurrence.step.id === 'st-3').length, 8)
  assert.equal(series.filter((occurrence) => occurrence.step.id === 'st-4').length, 1)
  assert.equal(series[0].inRepeat, false)
  assert.equal(series[1].inRepeat, true)

  const emom = expandSteps(readRow(v2Rows['emom-estaciones']).plan)
  const windows = emom.filter((occurrence) => occurrence.format === 'emom')
  assert.equal(windows.length, 12)
  assert.ok(windows.every((occurrence) => occurrence.windowS === 60))

  const plan = normalizeCardioPlanV2({ mode: 'structured', version: 2, sport: 'hybrid', sections: [{ kind: 'main', items: [
    { type: 'repeat', format: 'emom', times: 3, interval_s: 60, interval_scope: 'round', items: [{ type: 'station', duration: { type: 'reps', value: 5 } }, { type: 'station', duration: { type: 'reps', value: 10 } }] },
    { type: 'repeat', format: 'amrap', time_cap_s: 1200, items: [{ type: 'station', duration: { type: 'distance', value: 25 } }, { type: 'active', duration: { type: 'distance', value: 400 } }] },
  ] }] })
  const occurrences = expandSteps(plan)
  assert.deepEqual(occurrences.slice(0, 6).map((occurrence) => occurrence.windowS), [60, 0, 60, 0, 60, 0])
  assert.equal(occurrences.filter((occurrence) => occurrence.amrap).length, 2, 'un AMRAP se despliega una vez')
})
