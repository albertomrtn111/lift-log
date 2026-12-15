import test from 'node:test'
import assert from 'node:assert/strict'
import {
    adherencePct,
    copyFreeMeals,
    createFreeMeal,
    defaultFreeMeals,
    freeDietProblem,
    freeMealKey,
    freeMealsFromStructure,
    freeMealsToInput,
    quantityText,
} from '../src/lib/nutrition/free-diet.ts'

const item = (quantity, name) => ({ key: `${quantity}${name}`, quantity, name, notes: '' })
const meal = (dayType, name, ...rows) => ({
    ...createFreeMeal(dayType, name),
    options: rows.map((items, index) => ({ key: `${index}`, name: `Opción ${index + 1}`, notes: '', items })),
})

test('keeps the quantity exactly as the coach wrote it', () => {
    const quantities = ['2 filetes', '1/2 plato', '2-3 puñados', 'al gusto', '']
    const [saved] = freeMealsToInput([meal('default', 'Comida', quantities.map((q, i) => item(q, `Alimento ${i}`)))], ['default'])
    const items = saved.options[0].items
    assert.deepEqual(items.map(i => quantityText(i.quantity_value, i.quantity_unit)), quantities)
    assert.ok(items.every(i => i.quantity_value === null && i.food_id === undefined && i.kcal === undefined))
})

test('drops empty meals, options and rows and renumbers the rest', () => {
    const saved = freeMealsToInput([
        createFreeMeal('default', 'Desayuno'),
        meal('default', 'Comida', [item('', '')], [item('', ''), item('2 filetes', 'Pollo')]),
        createFreeMeal('default', 'Cena'),
    ], ['default'])
    assert.equal(saved.length, 1)
    assert.equal(saved[0].order_index, 0)
    assert.equal(saved[0].options.length, 1)
    assert.deepEqual(saved[0].options[0].items.map(i => [i.order_index, i.name]), [[0, 'Pollo']])
})

test('repeated names stay selectable for the athlete', () => {
    const rows = [[item('1', 'A')], [item('1', 'B')], [item('1', 'C')]]
    const repeated = meal('default', 'Comida', ...rows)
    repeated.options[1].name = 'Opción 1'
    repeated.options[2].name = 'opción 1'
    const saved = freeMealsToInput([repeated, meal('default', 'Comida', [item('1', 'D')])], ['default'])
    assert.deepEqual(saved[0].options.map(o => o.name), ['Opción 1', 'Opción 1 (2)', 'opción 1 (3)'])
    assert.deepEqual(saved.map(m => m.name), ['Comida', 'Comida (2)'])
})

test('only saves the day types in use', () => {
    const base = [meal('default', 'Comida', [item('1 plato', 'Lentejas')])]
    const all = [...base, ...copyFreeMeals(base, 'training'), ...copyFreeMeals(base, 'rest')]
    assert.deepEqual(freeMealsToInput(all, ['default']).map(m => m.day_type), ['default'])
    assert.deepEqual(freeMealsToInput(all, ['training', 'rest']).map(m => m.day_type), ['training', 'rest'])
})

test('explains what is missing before saving', () => {
    const ok = [meal('default', 'Comida', [item('', 'Verdura')])]
    assert.equal(freeDietProblem('Dieta', ok, ['default']), null)
    assert.match(freeDietProblem(' ', ok, ['default']), /nombre/)
    assert.match(freeDietProblem('Dieta', defaultFreeMeals('default'), ['default']), /al menos un alimento/)
    assert.match(freeDietProblem('Dieta', [meal('default', 'Cena', [item('2 filetes', '')])], ['default']), /Cena/)
    assert.match(freeDietProblem('Dieta', copyFreeMeals(ok, 'training'), ['training', 'rest']), /descanso/)
})

test('reads a saved diet back in order, joining number and unit', () => {
    const [read] = freeMealsFromStructure([{
        day_type: 'default', name: 'Comida', order_index: 0,
        options: [{ name: 'A', order_index: 0, notes: null, items: [
            { name: 'Fruta', order_index: 1, quantity_value: 1.5, quantity_unit: 'piezas' },
            { name: 'Pollo', order_index: 0, quantity_value: null, quantity_unit: '2 filetes' },
        ] }],
    }])
    assert.deepEqual(read.options[0].items.map(i => [i.quantity, i.name]), [['2 filetes', 'Pollo'], ['1,5 piezas', 'Fruta']])
})

test('daily adherence comes from the meals done', () => {
    assert.equal(adherencePct(0, 5), null)
    assert.equal(adherencePct(3, 5), 60)
    assert.equal(adherencePct(5, 5), 100)
    assert.equal(adherencePct(1, 0), null)
    assert.equal(freeMealKey({ day_type: 'default', name: ' Comida ' }), freeMealKey({ day_type: 'default', name: 'comida' }))
})
