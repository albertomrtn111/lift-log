'use client'

import { useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { format } from 'date-fns'
import { ChevronDown, Utensils } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { MacroPlan } from '@/types/training'
import type { ClientDietMeal } from '@/data/diet'
import type { CalendarDay } from '@/data/nutrition/calendar'
import { NutritionWeekStrip } from '@/components/nutrition/NutritionWeekStrip'
import { MacrosTracker } from '@/components/nutrition/MacrosTracker'
import { DietOptionsPlan } from '@/components/nutrition/DietOptionsPlan'
import { FreeDietPlan } from '@/components/nutrition/FreeDietPlan'
import { DayNavigator } from '@/components/nutrition/DayNavigator'
import { SupplementsTracker, type ClientSupplement } from '@/components/nutrition/SupplementsTracker'
import { ClientEmptyState } from '@/components/ui/client-empty-state'
import { ClientTabSwitcher, useTabSwipeLink } from '@/components/ui/client-tab-switcher'
import { SwipeTabPanels } from '@/components/ui/swipe-tab-panels'
import { useAthleteLiveRefresh } from '@/hooks/useAthleteLiveRefresh'

interface DietPlanMealItem {
    quantity: string
    name: string
    note?: string
}

interface DietPlanMealOption {
    title?: string
    name?: string
    items: DietPlanMealItem[]
    notes?: string
}

interface DietPlanMeals {
    meals_per_day: number
    labels: string[]
    days: {
        default: Record<string, { options: DietPlanMealOption[] }>
    }
}

interface ParsedDietPlan {
    id: string
    name: string
    meals: DietPlanMeals
    effectiveFrom: string
    /** false = dieta sin macros: el atleta no ve kcal ni macros */
    withMacros: boolean
}

interface DietPageClientProps {
    macroPlan: MacroPlan | null
    dietPlan: ParsedDietPlan | null
    dietMeals: ClientDietMeal[]
    supplements: ClientSupplement[]
    /** Lo que toca cada día (días planificados por el coach o plan base) */
    calendar: CalendarDay[]
}

/** Objetivos de un día del calendario con la forma que usa el contador de macros. */
function macroPlanForDay(day: CalendarDay, current: MacroPlan | null): MacroPlan | null {
    if (day.source === 'none') return null
    const planned = day.source === 'planned'
    // Del plan base solo se sabe desde cuándo vale si es el plan de hoy
    const effectiveFrom = planned ? day.day : (current && current.id === day.macro_plan_id ? current.effectiveFrom : '')
    return {
        id: day.planned_day_id ?? day.macro_plan_id ?? day.day,
        kcal: day.kcal,
        protein: day.protein_g,
        carbs: day.carbs_g,
        fat: day.fat_g,
        stepsGoal: day.steps ?? undefined,
        effectiveFrom,
        plannedLabel: planned ? (day.label || day.block_name || 'Día planificado') : null,
        day_type_config: day.day_type_config,
    }
}

type DietTab = 'macros' | 'meals' | 'supplements'

const DIET_TAB_OPTIONS: Array<{ value: DietTab; label: string }> = [
    { value: 'macros', label: 'Macros' },
    { value: 'meals', label: 'Comidas' },
    { value: 'supplements', label: 'Suplementos' },
]

function isDietTab(value: string | null): value is DietTab {
    return value === 'macros' || value === 'meals' || value === 'supplements'
}

function parseDateParam(value: string | null) {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
    const [year, month, day] = value.split('-').map(Number)
    const parsed = new Date(year, month - 1, day)
    if (format(parsed, 'yyyy-MM-dd') !== value || parsed > new Date()) return null
    return parsed
}

export function DietPageClient({ macroPlan, dietPlan, dietMeals, supplements, calendar }: DietPageClientProps) {
    const searchParams = useSearchParams()
    const router = useRouter()
    // Macros, dieta y suplementos vienen del servidor: si el coach los cambia
    // (o al volver a la app), se vuelve a pedir la página
    useAthleteLiveRefresh(() => router.refresh(), ['diet-plan'])
    const hasMacros = !!macroPlan || calendar.some(day => day.source !== 'none')
    const hasStructuredMeals = dietMeals.length > 0
    const hasLegacyMeals = !!(dietPlan?.meals?.labels?.length)
    const hasMeals = hasStructuredMeals || hasLegacyMeals
    // Dieta sin macros: se entra por «Comidas», y «Macros» solo está si el coach ha puesto objetivos
    const freeDiet = hasMeals && dietPlan?.withMacros === false
    const tabOptions = freeDiet && !hasMacros ? DIET_TAB_OPTIONS.filter(option => option.value !== 'macros') : DIET_TAB_OPTIONS
    const requestedTab = searchParams.get('tab')
    const initialTab: DietTab = isDietTab(requestedTab)
        ? requestedTab
        : freeDiet ? 'meals' : (hasMacros ? 'macros' : (hasMeals ? 'meals' : (supplements.length > 0 ? 'supplements' : 'macros')))

    const [selectedTab, setActiveTab] = useState<DietTab>(initialTab)
    const activeTab = tabOptions.some(option => option.value === selectedTab) ? selectedTab : 'meals'
    // Un único día para Macros y Suplementos: cambiar de pestaña no lo pierde
    const [date, setDate] = useState<Date>(() => parseDateParam(searchParams.get('date')) ?? new Date())
    const swipeLink = useTabSwipeLink()

    // Los objetivos son los del día que se mira, no los de hoy: el coach puede haber
    // planificado días concretos (p. ej. una carga de hidratos) o cambiado el plan.
    const calendarByDate = useMemo(() => new Map(calendar.map(day => [day.day, day])), [calendar])
    const selectedKey = format(date, 'yyyy-MM-dd')
    const selectedDay = calendarByDate.get(selectedKey)
    const macroPlanForDate = selectedDay ? macroPlanForDay(selectedDay, macroPlan) : macroPlan
    // «Comidas» registra siempre en el día de hoy: su resumen usa el objetivo de hoy
    const todayDay = calendarByDate.get(format(new Date(), 'yyyy-MM-dd'))
    const macroPlanToday = todayDay ? macroPlanForDay(todayDay, macroPlan) : macroPlan

    return (
        <div className="app-mobile-page min-h-screen pb-4">
            <header className="app-mobile-title">
                <div className="px-4 pt-4">
                    <div className="flex min-h-10 items-end pr-24">
                        <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Nutrición</p>
                            <h1 className="text-2xl font-bold leading-tight tracking-tight text-foreground">Dieta</h1>
                        </div>
                    </div>
                </div>
            </header>

            <div className="app-mobile-header app-mobile-header--below-title border-b border-border/60">
                <div className="px-4 pb-3 pt-3">
                    <ClientTabSwitcher
                        aria-label="Secciones de la dieta"
                        idBase="diet"
                        value={activeTab}
                        options={tabOptions}
                        onValueChange={setActiveTab}
                        swipeLink={swipeLink}
                    />
                    {activeTab !== 'meals' && (
                        <DayNavigator className="mt-2" date={date} onChange={setDate} />
                    )}
                </div>
            </div>

            <SwipeTabPanels
                idBase="diet"
                values={tabOptions.map(option => option.value)}
                value={activeTab}
                onValueChange={setActiveTab}
                swipeLink={swipeLink}
                panelClassName="px-4 pt-4"
                renderPanel={tab => {
                    if (tab === 'macros') return (
                        <>
                            {calendar.some(day => day.source === 'planned') && (
                                <NutritionWeekStrip calendar={calendarByDate} date={selectedKey} />
                            )}
                            <MacrosTracker macroPlan={macroPlanForDate} date={date} />
                        </>
                    )
                    if (tab === 'supplements') return <SupplementsTracker supplements={supplements} date={date} onDateChange={setDate} />
                    if (freeDiet && hasStructuredMeals) return <FreeDietPlan planId={dietPlan.id} planName={dietPlan.name} meals={dietMeals} />
                    if (hasStructuredMeals && dietPlan) return <DietOptionsPlan planId={dietPlan.id} planName={dietPlan.name} meals={dietMeals} macroPlan={macroPlanToday} />
                    if (hasLegacyMeals && dietPlan) return <LegacyDietPlan plan={dietPlan} />
                    return (
                        <ClientEmptyState
                            icon={Utensils}
                            title="Sin plan de comidas"
                            description="Tu coach aún no ha configurado un plan de comidas para ti."
                        />
                    )
                }}
            />
        </div>
    )
}

/** Planes antiguos que solo tienen el JSON de opciones (sin estructura con macros) */
function LegacyDietPlan({ plan }: { plan: ParsedDietPlan }) {
    const [openMeal, setOpenMeal] = useState<string | null>(plan.meals.labels[0] ?? null)

    return (
        <div className="space-y-3">
            <section className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Tu plan</p>
                <h2 className="text-lg font-semibold leading-tight">{plan.name}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">Opciones propuestas por tu coach para cada comida.</p>
            </section>

            {plan.meals.labels.map(label => {
                const meal = plan.meals.days.default[label]
                if (!meal?.options?.length) return null
                const isOpen = openMeal === label
                return (
                    <article key={label} className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
                        <button
                            type="button"
                            onClick={() => setOpenMeal(isOpen ? null : label)}
                            className="flex w-full items-center justify-between px-4 py-3 text-left"
                            aria-expanded={isOpen}
                        >
                            <span className="text-[15px] font-semibold">{label}</span>
                            <span className="flex items-center gap-2 text-xs text-muted-foreground">
                                {meal.options.length} opciones
                                <ChevronDown className={cn('h-4 w-4 transition-transform', isOpen && 'rotate-180')} />
                            </span>
                        </button>
                        {isOpen && (
                            <div className="divide-y divide-border/60 border-t border-border/60">
                                {meal.options.map((option, index) => (
                                    <div key={index} className="px-4 py-3">
                                        <p className="mb-1.5 text-sm font-medium">{option.title ?? option.name ?? `Opción ${index + 1}`}</p>
                                        <ul className="space-y-1">
                                            {option.items.map((item, itemIndex) => (
                                                <li key={itemIndex} className="flex items-baseline gap-3 text-sm">
                                                    <span className="min-w-0 flex-1 text-muted-foreground">
                                                        {item.name}
                                                        {item.note && <span className="text-muted-foreground/70"> ({item.note})</span>}
                                                    </span>
                                                    {item.quantity && <span className="shrink-0 font-medium tabular-nums">{item.quantity}</span>}
                                                </li>
                                            ))}
                                        </ul>
                                        {option.notes && (
                                            <p className="mt-2 rounded-lg bg-primary/5 px-2 py-1 text-xs text-primary">{option.notes}</p>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </article>
                )
            })}
        </div>
    )
}
