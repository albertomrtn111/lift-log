'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import {
    Apple,
    Bed,
    Check,
    ChevronDown,
    Coffee,
    Dumbbell,
    Loader2,
    MessageSquareText,
    Moon,
    Plus,
    Repeat,
    RotateCcw,
    Sandwich,
    Utensils,
    UtensilsCrossed,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { ClientTabSwitcher } from '@/components/ui/client-tab-switcher'
import type { MacroPlan } from '@/types/training'
import type { ClientDietItem, ClientDietMeal, ClientDietOption } from '@/data/diet'
import {
    addNutritionLogEntriesBatch,
    deleteNutritionLogEntry,
    getDayTypeForDate,
    getNutritionLogForDate,
} from '@/data/nutrition/log'
import type { DayType, MealType, NutritionLogEntry, NutritionLogEntryInput } from '@/data/nutrition/tracking-types'
import { doesEntryBelongToMeal } from '@/lib/nutrition/meals'
import { notifyAthleteDataChanged } from '@/lib/athlete-data-events'
import { useAthleteLiveRefresh } from '@/hooks/useAthleteLiveRefresh'
import { DayMacrosPanel, type DayMacros } from './DayMacrosPanel'

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function normalize(value: string) {
    return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

const MEAL_STYLE = [
    { match: ['desayuno'], icon: Coffee, tile: 'bg-amber-500/10 text-amber-600 dark:text-amber-400' },
    { match: ['media manana', 'almuerzo', 'tentempie'], icon: Sandwich, tile: 'bg-orange-500/10 text-orange-600 dark:text-orange-400' },
    { match: ['comida'], icon: UtensilsCrossed, tile: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
    { match: ['merienda'], icon: Apple, tile: 'bg-pink-500/10 text-pink-600 dark:text-pink-400' },
    { match: ['cena'], icon: Moon, tile: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400' },
    { match: ['entreno', 'pre', 'post'], icon: Dumbbell, tile: 'bg-sky-500/10 text-sky-600 dark:text-sky-400' },
]

export function mealStyle(name: string) {
    const key = normalize(name)
    return MEAL_STYLE.find(style => style.match.some(token => key.includes(token)))
        ?? { icon: Utensils, tile: 'bg-violet-500/10 text-violet-600 dark:text-violet-400' }
}

/** A qué comida del diario de macros va cada comida del plan */
function trackerMealFor(meal: ClientDietMeal): { meal_type: MealType; meal_label: string | null; meal_order: number } {
    const key = normalize(meal.name)
    if (key.includes('desayuno')) return { meal_type: 'breakfast', meal_label: null, meal_order: 0 }
    if (key === 'comida' || key.startsWith('comida ')) return { meal_type: 'lunch', meal_label: null, meal_order: 1 }
    if (key.includes('merienda')) return { meal_type: 'snack', meal_label: null, meal_order: 2 }
    if (key.includes('cena')) return { meal_type: 'dinner', meal_label: null, meal_order: 3 }
    return { meal_type: 'other', meal_label: meal.name, meal_order: 10 + meal.order_index }
}

/** Lo registrado hoy en el diario que corresponde a esta comida del plan */
function entriesForMeal(entries: NutritionLogEntry[], meal: ClientDietMeal) {
    const slot = trackerMealFor(meal)
    const mealSlot = { type: slot.meal_type, label: slot.meal_label ?? 'Otra', order: slot.meal_order }
    return entries.filter(entry => doesEntryBelongToMeal(entry, mealSlot))
}

function formatQuantity(item: ClientDietItem) {
    const unit = (item.quantity_unit ?? '').trim()
    const value = item.quantity_value
    const normalizedUnit = normalize(unit)
    if (value === null || value === undefined) return unit || null
    const number = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 }).format(value)
    if (normalizedUnit === 'g' || normalizedUnit === 'gr' || normalizedUnit === 'grs') return `${number} g`
    if (normalizedUnit === 'unidad' || normalizedUnit === 'uds' || normalizedUnit === 'ud') return `${number} ${value === 1 ? 'ud' : 'uds'}`
    return `${number} ${unit}`.trim()
}

interface OptionChoice {
    optionId: string
    /** grupo de alternativas → id del alimento elegido */
    alternatives: Record<string, string>
}

/** Lo registrado hoy desde esta pantalla, para poder deshacerlo después */
interface LoggedMeal {
    optionId?: string
    entryIds?: string[]
}

/** Alimentos que se comen con la elección actual (una alternativa por grupo) */
function chosenItems(option: ClientDietOption, choice: OptionChoice | undefined) {
    return option.items.filter(item => {
        if (item.alternative_group === null) return true
        const chosenId = choice?.optionId === option.id ? choice.alternatives[String(item.alternative_group)] : undefined
        if (chosenId) return item.id === chosenId
        return !item.is_alternative
    })
}

interface Totals {
    kcal: number
    protein_g: number
    carbs_g: number
    fat_g: number
}

function sumMacros(items: ClientDietItem[]): Totals {
    return items.reduce((total, item) => ({
        kcal: total.kcal + (item.kcal ?? 0),
        protein_g: total.protein_g + (item.protein_g ?? 0),
        carbs_g: total.carbs_g + (item.carbs_g ?? 0),
        fat_g: total.fat_g + (item.fat_g ?? 0),
    }), { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 })
}

function sumEntries(entries: NutritionLogEntry[]): DayMacros {
    return entries.reduce((total, entry) => ({
        kcal: total.kcal + (Number(entry.kcal) || 0),
        protein: total.protein + (Number(entry.protein_g) || 0),
        carbs: total.carbs + (Number(entry.carbs_g) || 0),
        fat: total.fat + (Number(entry.fat_g) || 0),
    }), { kcal: 0, protein: 0, carbs: 0, fat: 0 })
}

/** Color del macro que más calorías aporta a un alimento */
function dominantMacroColor(item: ClientDietItem) {
    if (item.kcal === null) return 'bg-muted-foreground/25'
    const shares = [
        { color: 'bg-rose-500', kcal: (item.protein_g ?? 0) * 4 },
        { color: 'bg-amber-500', kcal: (item.carbs_g ?? 0) * 4 },
        { color: 'bg-sky-500', kcal: (item.fat_g ?? 0) * 9 },
    ]
    const top = shares.reduce((best, share) => (share.kcal > best.kcal ? share : best))
    return top.kcal > 0 ? top.color : 'bg-muted-foreground/25'
}

export function readStorage<T>(key: string, fallback: T): T {
    try {
        const raw = window.localStorage.getItem(key)
        return raw ? (JSON.parse(raw) as T) : fallback
    } catch {
        return fallback
    }
}

export function writeStorage(key: string, value: unknown) {
    try {
        window.localStorage.setItem(key, JSON.stringify(value))
    } catch {
        // Sin almacenamiento la elección dura lo que dure la sesión
    }
}

export const DAY_TYPE_LABEL: Record<string, string> = { default: 'Normal', training: 'Entreno', rest: 'Descanso' }

const round = (value: number) => Math.round(value).toLocaleString('es-ES')

// ---------------------------------------------------------------------------
// Componente
// ---------------------------------------------------------------------------

interface DietOptionsPlanProps {
    planId: string
    planName: string
    meals: ClientDietMeal[]
    /** Plan de macros de hoy (el objetivo del resumen de arriba) */
    macroPlan: MacroPlan | null
}

export function DietOptionsPlan({ planId, planName, meals, macroPlan }: DietOptionsPlanProps) {
    const dayTypes = useMemo(() => [...new Set(meals.map(meal => meal.day_type))], [meals])
    const [dayType, setDayType] = useState(dayTypes.includes('default') ? 'default' : dayTypes[0])
    const [choices, setChoices] = useState<Record<string, OptionChoice>>({})
    const [loggedMeals, setLoggedMeals] = useState<Record<string, LoggedMeal | true>>({})
    const [loggingMealId, setLoggingMealId] = useState<string | null>(null)
    const [entries, setEntries] = useState<NutritionLogEntry[]>([])
    const [athleteDayType, setAthleteDayType] = useState<DayType | null>(null)
    const [loadingDay, setLoadingDay] = useState(true)
    const [openMeals, setOpenMeals] = useState<Set<string>>(new Set())
    const openInitialized = useRef(false)
    const dayTypeInitialized = useRef(false)
    const loadRequest = useRef(0)

    const [now] = useState(() => new Date())
    const today = format(now, 'yyyy-MM-dd')
    const choicesKey = `diet-choices:${planId}`
    const loggedKey = `diet-logged:${planId}:${today}`

    useEffect(() => {
        setChoices(readStorage(choicesKey, {}))
        setLoggedMeals(readStorage(loggedKey, {}))
    }, [choicesKey, loggedKey])

    // Lo registrado hoy (desde aquí, desde Macros o desde otro dispositivo)
    const loadToday = useCallback(async () => {
        const request = ++loadRequest.current
        const [list, type] = await Promise.all([getNutritionLogForDate(now), getDayTypeForDate(now)])
        if (request !== loadRequest.current) return
        setEntries(list)
        setAthleteDayType(type ?? (list[0]?.day_type ?? null))
        setLoadingDay(false)
    }, [now])

    useEffect(() => { void loadToday() }, [loadToday])
    useAthleteLiveRefresh(() => { void loadToday() }, ['nutrition'])

    // Si la dieta tiene día de entreno y de descanso, empieza por el que el atleta marcó hoy
    useEffect(() => {
        if (dayTypeInitialized.current || loadingDay) return
        dayTypeInitialized.current = true
        if (athleteDayType && dayTypes.includes(athleteDayType)) setDayType(athleteDayType)
    }, [athleteDayType, dayTypes, loadingDay])

    const updateChoice = (mealId: string, choice: OptionChoice) => {
        setChoices(current => {
            const next = { ...current, [mealId]: choice }
            writeStorage(choicesKey, next)
            return next
        })
    }

    const updateLogged = (update: (current: Record<string, LoggedMeal | true>) => Record<string, LoggedMeal | true>) => {
        setLoggedMeals(current => {
            const next = update(current)
            writeStorage(loggedKey, next)
            return next
        })
    }

    const visibleMeals = useMemo(
        () => meals.filter(meal => meal.day_type === dayType).sort((a, b) => a.order_index - b.order_index),
        [meals, dayType]
    )
    const mealEntries = useMemo(
        () => new Map(visibleMeals.map(meal => [meal.id, entriesForMeal(entries, meal)])),
        [visibleMeals, entries]
    )
    const isRegistered = useCallback((mealId: string) => (mealEntries.get(mealId)?.length ?? 0) > 0, [mealEntries])
    const registeredCount = visibleMeals.filter(meal => isRegistered(meal.id)).length

    // Abierta, la primera comida que falta por registrar
    useEffect(() => {
        if (loadingDay) return
        if (openInitialized.current) return
        openInitialized.current = true
        const next = visibleMeals.find(meal => !isRegistered(meal.id))
        setOpenMeals(new Set(next ? [next.id] : []))
    }, [loadingDay, visibleMeals, isRegistered])

    const changeDayType = (next: string) => {
        setDayType(next)
        const firstPending = meals
            .filter(meal => meal.day_type === next)
            .sort((a, b) => a.order_index - b.order_index)
            .find(meal => entriesForMeal(entries, meal).length === 0)
        setOpenMeals(new Set(firstPending ? [firstPending.id] : []))
    }

    const toggleMeal = (mealId: string) => {
        setOpenMeals(current => {
            const next = new Set(current)
            if (next.has(mealId)) next.delete(mealId)
            else next.add(mealId)
            return next
        })
    }

    // Objetivo de hoy: el plan de macros (entreno o descanso) o, si no hay, la suma de la dieta
    const consumed = useMemo(() => sumEntries(entries), [entries])
    const target = useMemo<DayMacros | null>(() => {
        if (macroPlan) {
            const byType = macroPlan.day_type_config?.[athleteDayType ?? 'training']
            if (byType) return { kcal: byType.kcal, protein: byType.protein_g, carbs: byType.carbs_g, fat: byType.fat_g }
            return { kcal: macroPlan.kcal, protein: macroPlan.protein, carbs: macroPlan.carbs, fat: macroPlan.fat }
        }
        const fromDiet = visibleMeals.reduce((total, meal) => ({
            kcal: total.kcal + (meal.target?.kcal ?? 0),
            protein: total.protein + (meal.target?.protein_g ?? 0),
            carbs: total.carbs + (meal.target?.carbs_g ?? 0),
            fat: total.fat + (meal.target?.fat_g ?? 0),
        }), { kcal: 0, protein: 0, carbs: 0, fat: 0 })
        return fromDiet.kcal > 0 ? fromDiet : null
    }, [macroPlan, athleteDayType, visibleMeals])

    const undoLog = async (mealId: string, entryIds: string[]) => {
        const deleted = await Promise.all(entryIds.map(id => deleteNutritionLogEntry(id)))
        setEntries(current => current.filter(entry => !entryIds.includes(entry.id)))
        updateLogged(current => {
            const next = { ...current }
            delete next[mealId]
            return next
        })
        notifyAthleteDataChanged(['nutrition'])
        if (deleted.some(ok => !ok)) toast.error('No se pudo deshacer del todo. Revisa la pestaña Macros.')
    }

    const handleLog = async (meal: ClientDietMeal, option: ClientDietOption) => {
        const items = chosenItems(option, choices[meal.id]).filter(item => item.food_id && item.quantity_g && item.kcal !== null)
        if (items.length === 0) {
            toast.error('Esta opción no tiene alimentos con macros para registrar')
            return
        }

        setLoggingMealId(meal.id)
        const slot = trackerMealFor(meal)
        const input: NutritionLogEntryInput[] = items.map(item => ({
            log_date: today,
            ...slot,
            food_id: item.food_id,
            quantity_g: item.quantity_g,
            kcal: item.kcal ?? 0,
            protein_g: item.protein_g ?? 0,
            carbs_g: item.carbs_g ?? 0,
            fat_g: item.fat_g ?? 0,
            item_name: item.name,
            notes: null,
        }))

        const inserted = await addNutritionLogEntriesBatch(input)
        setLoggingMealId(null)
        if (inserted.length === 0) {
            toast.error('No se pudo registrar la comida')
            return
        }

        // Suma al momento en el resumen de arriba; la recarga posterior lo confirma
        setEntries(current => [...current, ...inserted])
        const entryIds = inserted.map(entry => entry.id)
        updateLogged(current => ({ ...current, [meal.id]: { optionId: option.id, entryIds } }))
        // Se cierra y se abre la siguiente comida que falta por registrar
        const index = visibleMeals.findIndex(item => item.id === meal.id)
        const nextPending = visibleMeals.slice(index + 1).find(item => !isRegistered(item.id))
        setOpenMeals(current => {
            const next = new Set(current)
            next.delete(meal.id)
            if (nextPending) next.add(nextPending.id)
            return next
        })
        // La pestaña «Macros» sigue montada: que sume lo registrado sin recargar
        notifyAthleteDataChanged(['nutrition'])
        toast.success(`${meal.name} registrada · ${round(sumMacros(items).kcal)} kcal`, {
            action: { label: 'Deshacer', onClick: () => { void undoLog(meal.id, entryIds) } },
        })
    }

    const dayBadge = macroPlan?.day_type_config && athleteDayType ? (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] font-semibold text-white/80">
            {athleteDayType === 'rest' ? <Bed className="h-3 w-3" /> : <Dumbbell className="h-3 w-3" />}
            {athleteDayType === 'rest' ? 'Descanso' : 'Entreno'}
        </span>
    ) : null

    return (
        <div className="space-y-4">
            {/* Lo que llevas hoy frente a tu objetivo */}
            <DayMacrosPanel
                eyebrow={`Hoy · ${format(now, "EEEE d", { locale: es })}`}
                consumed={consumed}
                target={target}
                loading={loadingDay}
                badge={dayBadge}
                status={entries.length === 0
                    ? 'Registra tus comidas y se irán sumando'
                    : target && target.kcal - consumed.kcal > 0
                        ? `Te quedan ${round(target.kcal - consumed.kcal)} kcal`
                        : `${entries.length} ${entries.length === 1 ? 'alimento registrado' : 'alimentos registrados'}`}
                footer={visibleMeals.length > 0 ? (
                    <div>
                        <div className="flex items-center justify-between text-[12px]">
                            <span className="text-white/60">Comidas del plan</span>
                            <span className="font-semibold tabular-nums text-white">{registeredCount}/{visibleMeals.length}</span>
                        </div>
                        <div className="mt-2 flex gap-1.5">
                            {visibleMeals.map(meal => {
                                const done = isRegistered(meal.id)
                                return (
                                    <div key={meal.id} className="min-w-0 flex-1">
                                        <div className={cn('h-1.5 rounded-full transition-colors duration-500', done ? 'bg-success' : 'bg-white/10')} />
                                        <p className={cn('mt-1.5 truncate text-[10px]', done ? 'text-white/75' : 'text-white/40')}>{meal.name}</p>
                                    </div>
                                )
                            })}
                        </div>
                    </div>
                ) : undefined}
            />

            {/* Plan */}
            <div className="px-1">
                <p className="nt-eyebrow text-muted-foreground">Tu plan de comidas</p>
                <h2 className="mt-1 text-[17px] font-semibold leading-tight">{planName}</h2>
                <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">
                    Elige una opción en cada comida y regístrala: se suma a tus macros de hoy.
                </p>
            </div>

            {dayTypes.length > 1 && (
                <ClientTabSwitcher
                    fit="content"
                    aria-label="Tipo de día"
                    value={dayType}
                    onValueChange={changeDayType}
                    options={dayTypes.map(type => ({ value: type, label: `Día ${DAY_TYPE_LABEL[type] ?? type}` }))}
                />
            )}

            <div className="space-y-3">
                {visibleMeals.map(meal => {
                    const logged = loggedMeals[meal.id]
                    return (
                        <MealCard
                            key={meal.id}
                            meal={meal}
                            choice={choices[meal.id]}
                            onChoice={(choice) => updateChoice(meal.id, choice)}
                            onLog={(option) => handleLog(meal, option)}
                            onUndo={logged && logged !== true && logged.entryIds?.length
                                ? () => undoLog(meal.id, logged.entryIds ?? [])
                                : undefined}
                            loggedOptionId={logged && logged !== true ? logged.optionId : undefined}
                            registeredEntries={mealEntries.get(meal.id) ?? []}
                            logging={loggingMealId === meal.id}
                            open={openMeals.has(meal.id)}
                            onToggle={() => toggleMeal(meal.id)}
                        />
                    )
                })}
            </div>
        </div>
    )
}

// ---------------------------------------------------------------------------
// Comida
// ---------------------------------------------------------------------------

interface MealCardProps {
    meal: ClientDietMeal
    choice: OptionChoice | undefined
    onChoice: (choice: OptionChoice) => void
    onLog: (option: ClientDietOption) => void
    onUndo?: () => void
    loggedOptionId?: string
    registeredEntries: NutritionLogEntry[]
    logging: boolean
    open: boolean
    onToggle: () => void
}

function MealCard({ meal, choice, onChoice, onLog, onUndo, loggedOptionId, registeredEntries, logging, open, onToggle }: MealCardProps) {
    // Antes de cualquier return: los hooks van siempre en el mismo orden
    const optionsRef = useRef<HTMLDivElement>(null)

    // Al abrir la comida, la opción elegida se ve aunque no sea de las primeras
    useEffect(() => {
        if (!open) return
        const container = optionsRef.current
        const selected = container?.querySelector<HTMLElement>('[aria-checked="true"]')
        if (!container || !selected) return
        const offset = selected.getBoundingClientRect().left - container.getBoundingClientRect().left
        container.scrollTo({ left: Math.max(0, container.scrollLeft + offset - 16) })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open])

    const style = mealStyle(meal.name)
    const Icon = style.icon
    const option = meal.options.find(item => item.id === choice?.optionId) ?? meal.options[0]
    if (!option) return null

    const eaten = chosenItems(option, choice)
    const totals = sumMacros(eaten)
    const hasMacros = eaten.some(item => item.kcal !== null && item.food_id)
    const registered = registeredEntries.length > 0
    const registeredKcal = registeredEntries.reduce((total, entry) => total + (Number(entry.kcal) || 0), 0)
    const loggedOption = loggedOptionId ? meal.options.find(item => item.id === loggedOptionId) : undefined

    const optionKcals = meal.options.map(item => sumMacros(chosenItems(item, undefined)).kcal).filter(kcal => kcal > 0)
    const minKcal = optionKcals.length ? Math.min(...optionKcals) : 0
    const maxKcal = optionKcals.length ? Math.max(...optionKcals) : 0

    const subtitle = registered
        ? (loggedOption && meal.options.length > 1 ? `Registrada · ${loggedOption.name}` : 'Registrada hoy')
        : meal.options.length > 1
            ? `${meal.options.length} opciones${maxKcal > 0 ? ` · ${minKcal === maxKcal ? round(minKcal) : `${round(minKcal)}–${round(maxKcal)}`} kcal` : ''}`
            : option.name

    const selectOption = (optionId: string) => {
        if (optionId === option.id) return
        onChoice({ optionId, alternatives: {} })
    }

    const selectAlternative = (group: number, itemId: string) => {
        onChoice({
            optionId: option.id,
            alternatives: { ...(choice?.optionId === option.id ? choice.alternatives : {}), [String(group)]: itemId },
        })
    }

    const bodyId = `meal-${meal.id}`

    return (
        <article
            className={cn(
                'overflow-hidden rounded-[22px] border bg-card shadow-sm transition-[border-color,box-shadow] duration-300',
                registered ? 'border-success/30' : open ? 'border-primary/30 shadow-md' : 'border-border/70'
            )}
        >
            {/* Cabecera: siempre visible */}
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={open}
                aria-controls={bodyId}
                className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
            >
                <div
                    className={cn(
                        'flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-colors',
                        registered ? 'bg-success/15 text-success' : style.tile
                    )}
                >
                    {registered ? <Check key="done" className="nt-pop-in h-5 w-5" strokeWidth={3} /> : <Icon className="h-5 w-5" />}
                </div>
                <div className="min-w-0 flex-1">
                    <h3 className="truncate text-[16px] font-semibold leading-tight">{meal.name}</h3>
                    <p className={cn('mt-0.5 truncate text-[12.5px] tabular-nums', registered ? 'font-medium text-success' : 'text-muted-foreground')}>
                        {subtitle}
                    </p>
                </div>
                {(registered ? registeredKcal > 0 : totals.kcal > 0) && (
                    <div className="shrink-0 text-right leading-none">
                        <p className={cn('nt-number text-[18px]', registered && 'text-success')}>{round(registered ? registeredKcal : totals.kcal)}</p>
                        <p className="mt-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">kcal</p>
                    </div>
                )}
                <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-300', open && 'rotate-180')} />
            </button>

            {open && (
                <div id={bodyId} className="nt-fade space-y-3 border-t border-border/60 px-4 pb-4 pt-3.5">
                    {registered && (
                        <div className="flex items-center gap-2 rounded-2xl bg-success/10 px-3 py-2.5 text-[13px] font-medium text-success">
                            <Check className="h-4 w-4 shrink-0" strokeWidth={3} />
                            <span className="min-w-0 flex-1">Registrada en tu diario de hoy · {round(registeredKcal)} kcal</span>
                            {onUndo && (
                                <button
                                    type="button"
                                    onClick={onUndo}
                                    className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[12px] font-semibold text-success transition-colors hover:bg-success/10"
                                >
                                    <RotateCcw className="h-3.5 w-3.5" /> Deshacer
                                </button>
                            )}
                        </div>
                    )}

                    {/* Opciones: tarjetas que se deslizan */}
                    {meal.options.length > 1 && (
                        <div
                            ref={optionsRef}
                            role="radiogroup"
                            aria-label={`Opciones de ${meal.name}`}
                            data-swipe-ignore
                            className="nt-scroll-x -mx-4 flex snap-x snap-mandatory gap-2.5 scroll-px-4 px-4 pb-1"
                        >
                            {meal.options.map(item => {
                                const selected = item.id === option.id
                                const itemTotals = sumMacros(chosenItems(item, selected ? choice : undefined))
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        role="radio"
                                        aria-checked={selected}
                                        onClick={() => selectOption(item.id)}
                                        className={cn(
                                            'flex w-[46%] min-w-[150px] max-w-[200px] shrink-0 snap-start flex-col rounded-2xl border p-3 text-left transition-all duration-200',
                                            selected
                                                ? 'border-primary bg-primary/[0.06] ring-1 ring-primary'
                                                : 'border-border/70 bg-muted/30 hover:border-primary/40 dark:bg-white/[0.02]'
                                        )}
                                    >
                                        <span className="flex items-start justify-between gap-2">
                                            <span className={cn('line-clamp-2 text-[13px] font-semibold leading-snug', !selected && 'text-foreground/85')}>{item.name}</span>
                                            <span
                                                className={cn(
                                                    'mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors',
                                                    selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border'
                                                )}
                                            >
                                                {selected && <Check className="h-3 w-3" strokeWidth={3.5} />}
                                            </span>
                                        </span>
                                        <span className="mt-auto pt-2.5">
                                            {itemTotals.kcal > 0 ? (
                                                <>
                                                    <span className="block nt-number text-[20px] leading-none">
                                                        {round(itemTotals.kcal)}
                                                        <span className="text-[11px] font-normal tracking-normal text-muted-foreground"> kcal</span>
                                                    </span>
                                                    <MacroSplitBar totals={itemTotals} className="mt-2" />
                                                    <span className="mt-1.5 block text-[11px] tabular-nums text-muted-foreground">
                                                        P {Math.round(itemTotals.protein_g)} · C {Math.round(itemTotals.carbs_g)} · G {Math.round(itemTotals.fat_g)}
                                                    </span>
                                                </>
                                            ) : (
                                                <span className="block text-[11px] text-muted-foreground">Sin macros</span>
                                            )}
                                        </span>
                                    </button>
                                )
                            })}
                        </div>
                    )}

                    {/* Alimentos de la opción elegida */}
                    <ul className="space-y-0.5 rounded-2xl bg-muted/40 p-1.5 dark:bg-white/[0.03]">
                        {option.items.filter(item => eaten.includes(item)).map(item => {
                            const alternatives = item.alternative_group !== null
                                ? option.items.filter(other => other.alternative_group === item.alternative_group && other.id !== item.id)
                                : []
                            const quantity = formatQuantity(item)
                            return (
                                <li key={item.id} className="rounded-xl px-2.5 py-2">
                                    <div className="flex items-center gap-3">
                                        <span className={cn('h-8 w-1 shrink-0 rounded-full', dominantMacroColor(item))} aria-hidden />
                                        <div className="min-w-0 flex-1">
                                            <p className="text-[14px] font-medium leading-snug">{item.name}</p>
                                            {(item.kcal !== null || item.notes) && (
                                                <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
                                                    {item.kcal !== null && <span className="tabular-nums">{round(item.kcal)} kcal</span>}
                                                    {item.kcal !== null && item.notes ? ' · ' : ''}
                                                    {item.notes}
                                                </p>
                                            )}
                                        </div>
                                        {quantity && (
                                            <span className="shrink-0 rounded-full bg-background px-2.5 py-1 text-[13px] font-semibold tabular-nums shadow-sm ring-1 ring-border/60 dark:bg-white/[0.06] dark:ring-white/10">
                                                {quantity}
                                            </span>
                                        )}
                                    </div>
                                    {alternatives.length > 0 && (
                                        <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-4">
                                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                                                <Repeat className="h-3 w-3" /> Cambiar por
                                            </span>
                                            {alternatives.map(alternative => (
                                                <button
                                                    key={alternative.id}
                                                    type="button"
                                                    onClick={() => selectAlternative(item.alternative_group as number, alternative.id)}
                                                    className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-background px-2.5 py-1 text-[12px] font-medium transition-colors hover:border-primary/50 hover:text-primary dark:bg-white/[0.04]"
                                                    title="Cambiar por este alimento (equivalente)"
                                                >
                                                    {alternative.name}
                                                    {formatQuantity(alternative) && <span className="tabular-nums text-muted-foreground">· {formatQuantity(alternative)}</span>}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </li>
                            )
                        })}
                    </ul>

                    {option.notes && (
                        <div className="flex gap-2.5 rounded-2xl border border-primary/15 bg-primary/5 px-3 py-2.5 text-[12.5px] leading-snug">
                            <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                            <p><span className="font-semibold text-primary">Nota de tu coach · </span>{option.notes}</p>
                        </div>
                    )}

                    {/* Macros de la opción */}
                    {totals.kcal > 0 && (
                        <div className="rounded-2xl border border-border/60 px-3 pb-3 pt-2.5">
                            <div className="grid grid-cols-4 text-center">
                                <OptionStat label="kcal" value={totals.kcal} />
                                <OptionStat label="Proteína" value={totals.protein_g} unit="g" className="text-rose-600 dark:text-rose-400" />
                                <OptionStat label="Hidratos" value={totals.carbs_g} unit="g" className="text-amber-600 dark:text-amber-400" />
                                <OptionStat label="Grasa" value={totals.fat_g} unit="g" className="text-sky-600 dark:text-sky-400" />
                            </div>
                            <MacroSplitBar totals={totals} className="mt-2.5 h-1.5" />
                        </div>
                    )}

                    {/* Registrar */}
                    {hasMacros ? (
                        registered ? (
                            <Button
                                variant="outline"
                                onClick={() => onLog(option)}
                                disabled={logging}
                                className="h-11 w-full rounded-2xl text-[14px] font-semibold"
                            >
                                {logging ? <Loader2 className="animate-spin" /> : <Plus />}
                                Registrar otra vez
                            </Button>
                        ) : (
                            <Button
                                onClick={() => onLog(option)}
                                disabled={logging}
                                className="h-12 w-full rounded-2xl text-[15px] font-semibold shadow-sm transition-transform active:scale-[0.99]"
                            >
                                {logging ? <Loader2 className="animate-spin" /> : <Check strokeWidth={3} />}
                                Registrar esta opción
                                <span className="ml-1 rounded-full bg-white/15 px-2 py-0.5 text-[12px] font-semibold tabular-nums">
                                    {round(totals.kcal)} kcal
                                </span>
                            </Button>
                        )
                    ) : (
                        <p className="rounded-2xl bg-muted/50 px-3 py-2.5 text-center text-[12px] text-muted-foreground">
                            Esta opción no tiene macros para registrar. Apúntala en la pestaña Macros.
                        </p>
                    )}
                </div>
            )}
        </article>
    )
}

function OptionStat({ label, value, unit, className }: { label: string; value: number; unit?: string; className?: string }) {
    return (
        <div>
            <p className={cn('text-[15px] font-semibold tabular-nums', className)}>
                {Math.round(value)}
                {unit && <span className="text-[11px] font-normal text-muted-foreground"> {unit}</span>}
            </p>
            <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
        </div>
    )
}

/** Reparto de calorías entre proteína, hidratos y grasa */
function MacroSplitBar({ totals, className }: { totals: Totals; className?: string }) {
    const parts = [
        { key: 'p', color: 'bg-rose-500', kcal: totals.protein_g * 4 },
        { key: 'c', color: 'bg-amber-500', kcal: totals.carbs_g * 4 },
        { key: 'g', color: 'bg-sky-500', kcal: totals.fat_g * 9 },
    ]
    const sum = parts.reduce((total, part) => total + part.kcal, 0)
    if (sum <= 0) return <span className={cn('block h-1 rounded-full bg-muted', className)} />
    return (
        <span className={cn('flex h-1 gap-0.5 overflow-hidden rounded-full', className)} aria-hidden>
            {parts.filter(part => part.kcal > 0).map(part => (
                <span key={part.key} className={cn('h-full rounded-full transition-[width] duration-500', part.color)} style={{ width: `${(part.kcal / sum) * 100}%` }} />
            ))}
        </span>
    )
}
