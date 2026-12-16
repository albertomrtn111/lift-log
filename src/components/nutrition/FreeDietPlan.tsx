'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import { Check, ChevronDown, MessageSquareText, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ClientTabSwitcher } from '@/components/ui/client-tab-switcher'
import type { ClientDietMeal } from '@/data/diet'
import { saveDietAdherencePct } from '@/data/diet-adherence'
import { getDayTypeForDate } from '@/data/nutrition/log'
import { adherencePct, freeMealKey, quantityText } from '@/lib/nutrition/free-diet'
import { cn } from '@/lib/utils'
import { DAY_TYPE_LABEL, mealStyle, readStorage, writeStorage } from './DietOptionsPlan'

/** Comida → nombre de la opción (los ids cambian cada vez que el coach edita la dieta) */
type OptionByMeal = Record<string, string>

interface FreeDietPlanProps {
    planId: string
    planName: string
    meals: ClientDietMeal[]
}

/**
 * Dieta por opciones sin macros: qué comer y cuánto, con las palabras del
 * coach. Marcar las comidas guarda el cumplimiento del día.
 */
export function FreeDietPlan({ planId, planName, meals }: FreeDietPlanProps) {
    const dayTypes = useMemo(() => [...new Set(meals.map(meal => meal.day_type))], [meals])
    const [selectedDayType, setSelectedDayType] = useState<string | null>(null)
    const dayType = selectedDayType && dayTypes.includes(selectedDayType)
        ? selectedDayType
        : dayTypes.includes('default') ? 'default' : dayTypes[0]

    const [now] = useState(() => new Date())
    const doneStorage = `diet-free-done:${planId}:${format(now, 'yyyy-MM-dd')}`
    const choiceStorage = `diet-free-choice:${planId}`
    const [done, setDone] = useState<OptionByMeal>({})
    const [choices, setChoices] = useState<OptionByMeal>({})
    const [openMeal, setOpenMeal] = useState<string | null>(null)
    // Los guardados van en orden: el último toque es el que queda
    const saveQueue = useRef<Promise<unknown>>(Promise.resolve())

    const visibleMeals = useMemo(
        () => meals.filter(meal => meal.day_type === dayType).sort((a, b) => a.order_index - b.order_index),
        [meals, dayType]
    )

    useEffect(() => {
        const stored = readStorage<OptionByMeal>(doneStorage, {})
        setDone(stored)
        setChoices(readStorage<OptionByMeal>(choiceStorage, {}))
    }, [doneStorage, choiceStorage])

    // Empieza por el tipo de día que el atleta marcó hoy, si la dieta lo distingue
    const hasDayTypes = dayTypes.length > 1
    useEffect(() => {
        if (!hasDayTypes) return
        let active = true
        void getDayTypeForDate(now).then(type => {
            if (active && type) setSelectedDayType(current => current ?? type)
        })
        return () => { active = false }
    }, [hasDayTypes, now])

    // Abierta, la primera comida que falta
    useEffect(() => {
        const stored = readStorage<OptionByMeal>(doneStorage, {})
        const next = visibleMeals.find(meal => !(freeMealKey(meal) in stored))
        setOpenMeal(next ? freeMealKey(next) : null)
        // Solo al entrar o al cambiar de tipo de día
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dayType, doneStorage])

    const doneCount = visibleMeals.filter(meal => freeMealKey(meal) in done).length

    const saveDone = (next: OptionByMeal) => {
        setDone(next)
        writeStorage(doneStorage, next)
        const count = visibleMeals.filter(meal => freeMealKey(meal) in next).length
        const pct = adherencePct(count, visibleMeals.length)
        saveQueue.current = saveQueue.current
            .then(() => saveDietAdherencePct(now, pct))
            .catch(() => false)
            .then(ok => {
                if (!ok) toast.error('No se ha podido avisar a tu coach. Comprueba tu conexión y vuelve a marcarla.')
            })
    }

    const markDone = (meal: ClientDietMeal, optionName: string) => {
        const key = freeMealKey(meal)
        const next = { ...done, [key]: optionName }
        saveDone(next)
        const pending = visibleMeals.find(item => !(freeMealKey(item) in next))
        setOpenMeal(pending ? freeMealKey(pending) : null)
    }

    const undo = (meal: ClientDietMeal) => {
        const next = { ...done }
        delete next[freeMealKey(meal)]
        saveDone(next)
    }

    const choose = (meal: ClientDietMeal, optionName: string) => {
        const next = { ...choices, [freeMealKey(meal)]: optionName }
        setChoices(next)
        writeStorage(choiceStorage, next)
    }

    return (
        <div className="space-y-4">
            {/* Cómo va el día */}
            <section className="dark nt-stage nt-rise rounded-[24px] p-5 text-foreground">
                <p className="nt-eyebrow text-white/50">Hoy · {format(now, 'EEEE d', { locale: es })}</p>
                <p className="nt-title mt-1 text-[21px] leading-tight text-white">
                    <span className="nt-number">{doneCount}</span>
                    <span className="text-[14px] font-normal text-white/55"> de {visibleMeals.length} comidas hechas</span>
                </p>
                <div className="mt-4 flex gap-1.5">
                    {visibleMeals.map(meal => {
                        const isDone = freeMealKey(meal) in done
                        return (
                            <div key={meal.id} className="min-w-0 flex-1">
                                <div className={cn('h-1.5 rounded-full transition-colors duration-500', isDone ? 'bg-success' : 'bg-white/10')} />
                                <p className={cn('mt-1.5 truncate text-[10px]', isDone ? 'text-white/75' : 'text-white/40')}>{meal.name}</p>
                            </div>
                        )
                    })}
                </div>
            </section>

            <div className="px-1">
                <p className="nt-eyebrow text-muted-foreground">Tu plan de comidas</p>
                <h2 className="mt-1 text-[17px] font-semibold leading-tight">{planName}</h2>
                <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">
                    Elige una opción en cada comida y márcala cuando la hagas.
                </p>
            </div>

            {hasDayTypes && (
                <ClientTabSwitcher
                    fit="content"
                    aria-label="Tipo de día"
                    value={dayType}
                    onValueChange={setSelectedDayType}
                    options={dayTypes.map(type => ({ value: type, label: `Día ${DAY_TYPE_LABEL[type] ?? type}` }))}
                />
            )}

            <div className="space-y-3">
                {visibleMeals.map(meal => {
                    const key = freeMealKey(meal)
                    return (
                        <FreeMealCard
                            key={meal.id}
                            meal={meal}
                            doneOption={done[key]}
                            chosenOption={choices[key]}
                            open={openMeal === key}
                            onToggle={() => setOpenMeal(current => (current === key ? null : key))}
                            onChoose={optionName => choose(meal, optionName)}
                            onDone={optionName => markDone(meal, optionName)}
                            onUndo={() => undo(meal)}
                        />
                    )
                })}
            </div>
        </div>
    )
}

interface FreeMealCardProps {
    meal: ClientDietMeal
    /** Nombre de la opción marcada como hecha hoy */
    doneOption: string | undefined
    chosenOption: string | undefined
    open: boolean
    onToggle: () => void
    onChoose: (optionName: string) => void
    onDone: (optionName: string) => void
    onUndo: () => void
}

function FreeMealCard({ meal, doneOption, chosenOption, open, onToggle, onChoose, onDone, onUndo }: FreeMealCardProps) {
    const isDone = doneOption !== undefined
    const option = meal.options.find(item => item.name === (doneOption ?? chosenOption)) ?? meal.options[0]
    if (!option) return null

    const style = mealStyle(meal.name)
    const Icon = style.icon
    const several = meal.options.length > 1
    const bodyId = `free-meal-${meal.id}`

    return (
        <article
            className={cn(
                'overflow-hidden rounded-[22px] border bg-card shadow-sm transition-[border-color,box-shadow] duration-300',
                isDone ? 'border-success/30' : open ? 'border-primary/30 shadow-md' : 'border-border/70'
            )}
        >
            <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={bodyId} className="flex w-full items-center gap-3 px-4 py-3.5 text-left">
                <div className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-colors', isDone ? 'bg-success/15 text-success' : style.tile)}>
                    {isDone ? <Check className="nt-pop-in h-5 w-5" strokeWidth={3} /> : <Icon className="h-5 w-5" />}
                </div>
                <div className="min-w-0 flex-1">
                    <h3 className="truncate text-[16px] font-semibold leading-tight">{meal.name}</h3>
                    <p className={cn('mt-0.5 truncate text-[12.5px]', isDone ? 'font-medium text-success' : 'text-muted-foreground')}>
                        {isDone ? (several ? `Hecha · ${doneOption}` : 'Hecha') : several ? `${meal.options.length} opciones` : option.items.map(item => item.name).join(', ')}
                    </p>
                </div>
                <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-300', open && 'rotate-180')} />
            </button>

            {open && (
                <div id={bodyId} className="nt-fade space-y-3 border-t border-border/60 px-4 pb-4 pt-3.5">
                    {several && (
                        <div role="radiogroup" aria-label={`Opciones de ${meal.name}`} className="flex flex-wrap gap-2">
                            {meal.options.map(item => {
                                const selected = item.id === option.id
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        role="radio"
                                        aria-checked={selected}
                                        disabled={isDone}
                                        onClick={() => onChoose(item.name)}
                                        className={cn(
                                            'min-h-10 max-w-full rounded-2xl border px-3.5 py-2 text-left text-[13px] font-semibold leading-snug transition-colors',
                                            selected ? 'border-primary bg-primary/[0.06] text-primary ring-1 ring-primary' : 'border-border/70 bg-muted/30 hover:border-primary/40',
                                            isDone && !selected && 'opacity-50'
                                        )}
                                    >
                                        {item.name}
                                    </button>
                                )
                            })}
                        </div>
                    )}

                    <ul className="divide-y divide-border/60 rounded-2xl bg-muted/40 px-3.5 dark:bg-white/[0.03]">
                        {option.items.map(item => {
                            const quantity = quantityText(item.quantity_value, item.quantity_unit)
                            return (
                                <li key={item.id} className="py-2.5">
                                    <p className="text-[14.5px] font-medium leading-snug">{item.name}</p>
                                    {quantity && <p className="mt-0.5 text-[13px] font-semibold leading-snug text-primary">{quantity}</p>}
                                    {item.notes && <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{item.notes}</p>}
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

                    {isDone ? (
                        <Button variant="outline" onClick={onUndo} className="h-11 w-full rounded-2xl text-[14px] font-semibold">
                            <RotateCcw />
                            Desmarcar
                        </Button>
                    ) : (
                        <Button onClick={() => onDone(option.name)} className="h-12 w-full rounded-2xl text-[15px] font-semibold shadow-sm transition-transform active:scale-[0.99]">
                            <Check strokeWidth={3} />
                            Marcar como hecha
                        </Button>
                    )}
                </div>
            )}
        </article>
    )
}
