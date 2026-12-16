// Dieta por opciones SIN macros: cada alimento es texto libre con una cantidad
// también libre («2 filetes», «un puñado», «al gusto»). No usa el catálogo de
// alimentos ni calcula nada, así que no comparte modelo con el editor de macros.

import type { DayType, DietMealInput, DietMealWithOptions } from '@/data/nutrition/types'

export interface FreeItem {
    /** Clave estable para React (no se guarda) */
    key: string
    quantity: string
    name: string
    notes: string
}

export interface FreeOption {
    key: string
    name: string
    notes: string
    items: FreeItem[]
}

export interface FreeMeal {
    key: string
    day_type: DayType
    name: string
    options: FreeOption[]
}

export const FREE_DIET_MEALS = ['Desayuno', 'Almuerzo', 'Comida', 'Merienda', 'Cena']

const newKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

export function createFreeItem(): FreeItem {
    return { key: newKey(), quantity: '', name: '', notes: '' }
}

export function createFreeOption(index: number): FreeOption {
    return { key: newKey(), name: `Opción ${index + 1}`, notes: '', items: [createFreeItem()] }
}

export function createFreeMeal(dayType: DayType, name: string): FreeMeal {
    return { key: newKey(), day_type: dayType, name, options: [createFreeOption(0)] }
}

export function defaultFreeMeals(dayType: DayType): FreeMeal[] {
    return FREE_DIET_MEALS.map(name => createFreeMeal(dayType, name))
}

export function copyFreeOption(option: FreeOption, name = option.name): FreeOption {
    return { ...option, key: newKey(), name, items: option.items.map(item => ({ ...item, key: newKey() })) }
}

/** Copia las comidas a otro tipo de día (p. ej. al separar entreno y descanso) */
export function copyFreeMeals(meals: FreeMeal[], dayType: DayType): FreeMeal[] {
    return meals.map(meal => ({
        ...meal,
        key: newKey(),
        day_type: dayType,
        options: meal.options.map(option => copyFreeOption(option)),
    }))
}

/** Cantidad tal y como se lee: «2 filetes», «un puñado» */
export function quantityText(value: number | null | undefined, unit: string | null | undefined) {
    const number = value === null || value === undefined ? '' : String(value).replace('.', ',')
    return `${number} ${unit ?? ''}`.trim()
}

const itemHasContent = (item: FreeItem) => item.name.trim() !== '' || item.quantity.trim() !== ''
const optionHasContent = (option: FreeOption) => option.items.some(itemHasContent)
export const mealHasContent = (meal: FreeMeal) => meal.options.some(optionHasContent)

export function freeMealsFromStructure(meals: DietMealWithOptions[]): FreeMeal[] {
    const byOrder = (a: { order_index: number }, b: { order_index: number }) => a.order_index - b.order_index
    return [...meals].sort(byOrder).map(meal => ({
        key: newKey(),
        day_type: meal.day_type,
        name: meal.name,
        options: [...meal.options].sort(byOrder).map(option => ({
            key: newKey(),
            name: option.name,
            notes: option.notes ?? '',
            items: [...option.items].sort(byOrder).map(item => ({
                key: newKey(),
                quantity: quantityText(item.quantity_value, item.quantity_unit),
                name: item.name,
                notes: item.notes ?? '',
            })),
        })),
    }))
}

/** Qué impide guardar, en palabras para el entrenador (null si está bien) */
export function freeDietProblem(name: string, meals: FreeMeal[], dayTypes: DayType[]): string | null {
    if (!name.trim()) return 'Ponle un nombre a la dieta.'
    for (const meal of meals.filter(item => dayTypes.includes(item.day_type) && mealHasContent(item))) {
        if (!meal.name.trim()) return 'Hay una comida sin nombre.'
        if (meal.options.some(option => option.items.some(item => item.quantity.trim() && !item.name.trim()))) {
            return `En ${meal.name.trim()} hay una cantidad sin alimento.`
        }
    }
    const labels: Partial<Record<DayType, string>> = { training: ' en el día de entreno', rest: ' en el día de descanso' }
    const empty = dayTypes.find(dayType => !meals.some(meal => meal.day_type === dayType && mealHasContent(meal)))
    return empty ? `Escribe al menos un alimento${labels[empty] ?? ''}.` : null
}

/** El atleta elige y marca por nombre: dos iguales se distinguen con «(2)» */
function uniqueNames(names: string[]) {
    const used = new Set<string>()
    return names.map(name => {
        let unique = name
        for (let n = 2; used.has(unique.toLowerCase()); n += 1) unique = `${name} (${n})`
        used.add(unique.toLowerCase())
        return unique
    })
}

/**
 * Entrada de la capa de datos. Las comidas, opciones y filas vacías no se
 * guardan. La cantidad va entera como texto (sin separar el número) para que
 * «1/2 plato» o «2-3 puñados» se lean tal cual se escribieron.
 */
export function freeMealsToInput(meals: FreeMeal[], dayTypes: DayType[]): DietMealInput[] {
    return dayTypes.flatMap(dayType => {
        const dayMeals = meals.filter(meal => meal.day_type === dayType && mealHasContent(meal))
        const mealNames = uniqueNames(dayMeals.map(meal => meal.name.trim()))
        return dayMeals.map((meal, mealIndex) => {
            const options = meal.options.filter(optionHasContent)
            const optionNames = uniqueNames(options.map((option, index) => option.name.trim() || `Opción ${index + 1}`))
            return {
                day_type: dayType,
                name: mealNames[mealIndex],
                order_index: mealIndex,
                options: options.map((option, optionIndex) => ({
                    name: optionNames[optionIndex],
                    order_index: optionIndex,
                    notes: option.notes.trim(),
                    items: option.items.filter(itemHasContent).map((item, itemIndex) => ({
                        item_type: 'food' as const,
                        name: item.name.trim(),
                        quantity_value: null,
                        quantity_unit: item.quantity.trim() || null,
                        notes: item.notes.trim(),
                        order_index: itemIndex,
                    })),
                })),
            }
        })
    })
}

// ---------------------------------------------------------------------------
// Atleta
// ---------------------------------------------------------------------------

/**
 * Identifica una comida del plan sin usar su id: al editar la dieta las comidas
 * se vuelven a crear y lo que el atleta ya marcó hoy se perdería.
 */
export function freeMealKey(meal: { day_type: string; name: string }) {
    return `${meal.day_type}|${meal.name.trim().toLowerCase()}`
}

/** Porcentaje del día según las comidas hechas (null si no hay ninguna) */
export function adherencePct(done: number, total: number) {
    if (total <= 0 || done <= 0) return null
    return Math.min(100, Math.round((done / total) * 100))
}
