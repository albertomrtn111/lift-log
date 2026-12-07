import test from 'node:test'
import assert from 'node:assert/strict'
import {
    adjustOptionToTarget,
    compareToTarget,
    dayRange,
    equalizeOptions,
    equivalenceTarget,
    isUnevenRange,
    optionTotals,
    optionsRange,
    targetFromTotals,
    uncountedReason,
} from '../src/lib/nutrition/diet-macros.js'

// Valores de la tabla `foods` (por 100 g)
const arroz = { kcal: 360, protein_g: 7, carbs_g: 78, fat_g: 0.7, serving_size_g: 100, food_group: 'carbs' }
const pasta = { kcal: 350, protein_g: 12, carbs_g: 72, fat_g: 1.5, serving_size_g: 100, food_group: 'carbs' }
const patata = { kcal: 77, protein_g: 2, carbs_g: 17.5, fat_g: 0.1, serving_size_g: 100, food_group: 'carbs' }
const pollo = { kcal: 110, protein_g: 23, carbs_g: 0, fat_g: 1.5, serving_size_g: 100, food_group: 'protein' }
const salmon = { kcal: 208, protein_g: 20, carbs_g: 0, fat_g: 13, serving_size_g: 100, food_group: 'protein' }
const aceite = { kcal: 884, protein_g: 0, carbs_g: 0, fat_g: 100, serving_size_g: 100, food_group: 'fat' }

test('tells unlinked foods with a quantity apart from free text', () => {
    assert.equal(uncountedReason({ food: pollo, quantity_g: 150 }), null, 'vinculado y con gramos: suma')
    assert.equal(uncountedReason({ food: null, name: 'Cualquier carne magra', quantity_value: 200, quantity_unit: 'g' }), 'unlinked')
    assert.equal(uncountedReason({ food: null, name: 'Huevos', quantity_value: 2, quantity_unit: 'uds' }), 'unlinked')
    assert.equal(uncountedReason({ food: null, name: 'Huevos', quantity_value: 2, quantity_unit: '' }), 'unlinked')
    assert.equal(uncountedReason({ food: null, name: 'Verdura variada', quantity_value: 1, quantity_unit: 'libre' }), 'free')
    assert.equal(uncountedReason({ food: null, name: 'Café', quantity_value: null, quantity_unit: '' }), 'free')
    assert.equal(uncountedReason({ food: pollo, quantity_g: null, quantity_value: 1, quantity_unit: 'libre' }), 'free')
    assert.equal(uncountedReason({ food: null, name: 'Pasta', quantity_value: 100, quantity_unit: 'g', is_alternative: true }), null, 'las alternativas no suman nunca')
})

test('measures how far apart the options of a meal are', () => {
    const range = optionsRange([
        { kcal: 486, protein_g: 34, carbs_g: 81, fat_g: 5 },
        { kcal: 673, protein_g: 30, carbs_g: 70, fat_g: 30 },
        { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
    ])
    assert.equal(range.count, 2, 'una opción sin macros no cuenta')
    assert.deepEqual(range.min, { kcal: 486, protein_g: 30, carbs_g: 70, fat_g: 5 })
    assert.deepEqual(range.max, { kcal: 673, protein_g: 34, carbs_g: 81, fat_g: 30 })
    assert.equal(isUnevenRange(range), true)

    const close = optionsRange([{ kcal: 500, protein_g: 30, carbs_g: 60, fat_g: 15 }, { kcal: 540, protein_g: 32, carbs_g: 62, fat_g: 16 }])
    assert.equal(isUnevenRange(close), false, '40 kcal de diferencia es la misma comida')
    assert.equal(isUnevenRange(optionsRange([{ kcal: 500, protein_g: 30, carbs_g: 60, fat_g: 15 }])), false, 'una sola opción')
    assert.equal(optionsRange([]), null)
})

test('adds up the day from the cheapest and the richest option of each meal', () => {
    const day = dayRange([
        { min: { kcal: 435, protein_g: 20, carbs_g: 60, fat_g: 5 }, max: { kcal: 673, protein_g: 34, carbs_g: 81, fat_g: 30 } },
        null,
        { min: { kcal: 83, protein_g: 4, carbs_g: 10, fat_g: 1 }, max: { kcal: 1148, protein_g: 60, carbs_g: 120, fat_g: 40 } },
    ])
    assert.equal(day.meals, 2)
    assert.equal(day.min.kcal, 518)
    assert.equal(day.max.kcal, 1821)
    assert.equal(day.max.protein_g, 94)
    assert.equal(dayRange([null]), null)
})

test('rounds an option into a meal target', () => {
    assert.deepEqual(targetFromTotals({ kcal: 486.4, protein_g: 33.6, carbs_g: 80.5, fat_g: 4.9 }), { kcal: 486, protein_g: 34, carbs_g: 81, fat_g: 5 })
})

test('equalizes kcal and protein to the reference and leaves carbs and fat free', () => {
    const reference = [
        { id: 'arroz', food: arroz, quantity_g: 80 },
        { id: 'pollo', food: pollo, quantity_g: 150 },
        { id: 'aceite', food: aceite, quantity_g: 10 },
    ]
    const pastaOption = [
        { id: 'pasta', food: pasta, quantity_g: 150 },
        { id: 'pollo', food: pollo, quantity_g: 100 },
        { id: 'aceite', food: aceite, quantity_g: 20 },
    ]
    // El salmón trae proteína y grasa juntas: con kcal y proteína sí cuadra
    const salmonOption = [
        { id: 'patata', food: patata, quantity_g: 500 },
        { id: 'salmon', food: salmon, quantity_g: 250 },
    ]

    const result = equalizeOptions([reference, pastaOption, salmonOption], 0)
    assert.equal(result.items[0], reference, 'la referencia queda igual')
    assert.deepEqual(result.target, equivalenceTarget(optionTotals(reference)))
    assert.equal(result.target.carbs_g, null)
    assert.equal(result.target.fat_g, null)
    assert.equal(result.changed, 2)
    assert.equal(result.stillOff, 0)

    for (const items of result.items.slice(1)) {
        const totals = optionTotals(items)
        assert.ok(Math.abs(totals.kcal - result.target.kcal) / result.target.kcal <= 0.05, `kcal ${totals.kcal} frente a ${result.target.kcal}`)
        assert.ok(Math.abs(totals.protein_g - result.target.protein_g) <= 4, `proteína ${totals.protein_g} frente a ${result.target.protein_g}`)
        assert.equal(compareToTarget(totals, result.target).status, 'ok')
    }
})

test('a breakfast with eggs keeps its eggs when equalized to an oat breakfast', () => {
    const avena = { kcal: 389, protein_g: 16.9, carbs_g: 66.3, fat_g: 6.9, serving_size_g: 100, food_group: 'carbs' }
    const batido = { kcal: 46, protein_g: 8, carbs_g: 3.5, fat_g: 0.2, serving_size_g: 100, food_group: 'dairy' }
    const huevo = { kcal: 143, protein_g: 12.6, carbs_g: 0.7, fat_g: 9.5, serving_size_g: 100, unit_weight_g: 60, food_group: 'protein' }
    const pan = { kcal: 247, protein_g: 13, carbs_g: 41, fat_g: 4.2, serving_size_g: 100, food_group: 'carbs' }
    const oats = [
        { id: 'batido', food: batido, quantity_g: 250 },
        { id: 'avena', food: avena, quantity_g: 60 },
    ]
    const eggs = [
        { id: 'huevo', food: huevo, quantity_g: 180, unit_based: true },
        { id: 'pan', food: pan, quantity_g: 80 },
    ]
    const result = equalizeOptions([oats, eggs], 0)
    const eggCount = result.items[1].find(item => item.id === 'huevo').quantity_g / 60
    assert.ok(eggCount >= 2, `quedan ${eggCount} huevos`)
    assert.equal(compareToTarget(optionTotals(result.items[1]), result.target).status, 'ok')
})

test('kcal next to some macros only counts in the editor and only if it adds something', () => {
    const items = [
        { id: 'arroz', food: arroz, quantity_g: 100 },
        { id: 'pollo', food: pollo, quantity_g: 100 },
    ]
    const target = { kcal: 600, protein_g: 40 }
    // Por defecto (MCP e IA) las kcal se ignoran si hay algún macro
    const plain = adjustOptionToTarget(items, target)
    assert.ok(Math.abs(plain.totals.protein_g - 40) <= 4)
    // En el editor cuentan: proteína y kcal a la vez
    const withKcal = adjustOptionToTarget(items, target, { includeKcal: true })
    assert.ok(Math.abs(withKcal.totals.protein_g - 40) <= 4, `proteína ${withKcal.totals.protein_g}`)
    assert.ok(Math.abs(withKcal.totals.kcal - 600) <= 30, `kcal ${withKcal.totals.kcal}`)
    // Unas kcal que solo repiten 4 × proteína no añaden nada y no fuerzan HC ni grasa a 0
    const derived = adjustOptionToTarget(items, { kcal: 160, protein_g: 40 }, { includeKcal: true })
    assert.ok(derived.totals.carbs_g > 20, `hidratos ${derived.totals.carbs_g}`)
})

test('reports options that cannot reach the reference', () => {
    const reference = [{ id: 'pollo', food: pollo, quantity_g: 200 }]
    // Sin ningún alimento con proteína: por mucho que se escale el arroz no llega
    const onlyRice = [{ id: 'arroz', food: arroz, quantity_g: 50 }]
    const result = equalizeOptions([reference, onlyRice], 0)
    assert.equal(result.stillOff, 1)
    assert.equal(compareToTarget(optionTotals(result.items[1]), result.target).status, 'off')
})
