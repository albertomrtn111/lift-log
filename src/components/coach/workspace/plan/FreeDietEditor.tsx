'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Copy, Info, Loader2, Plus, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useCreateDietPlan, useDietPlanStructure, useUpdateDietPlan } from '@/hooks/useDietOptions'
import type { DayType, DietPlanStatus, DietPlanWithStructure } from '@/data/nutrition/types'
import {
    copyFreeMeals,
    copyFreeOption,
    createFreeItem,
    createFreeMeal,
    createFreeOption,
    defaultFreeMeals,
    freeDietProblem,
    freeMealsFromStructure,
    freeMealsToInput,
    type FreeItem,
    type FreeMeal,
    type FreeOption,
} from '@/lib/nutrition/free-diet'
import { DiscardChangesBar } from './diet-editor/DiscardChangesBar'
import { useMacroPlanReference } from './diet-editor/MealTargets'

interface FreeDietEditorProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    coachId: string
    clientId: string
    editingPlanId: string | null
}

interface EditorState {
    name: string
    effective_from: string
    effective_to: string | null
    /** Estado guardado de la dieta; null si es nueva */
    status: DietPlanStatus | null
    change_note: string
    dayTypes: DayType[]
    meals: FreeMeal[]
}

const DAY_LABELS: Partial<Record<DayType, string>> = { default: 'Normal', training: 'Entreno', rest: 'Descanso' }

function newState(): EditorState {
    return {
        name: '',
        effective_from: new Date().toISOString().split('T')[0],
        effective_to: null,
        status: null,
        change_note: '',
        dayTypes: ['default'],
        meals: defaultFreeMeals('default'),
    }
}

function stateFromPlan(plan: DietPlanWithStructure): EditorState {
    const dayTypes = [...new Set(plan.meals.map(meal => meal.day_type))]
    return {
        name: plan.name,
        effective_from: plan.effective_from,
        effective_to: plan.effective_to ?? null,
        status: plan.status,
        change_note: plan.change_note ?? '',
        dayTypes: dayTypes.length > 0 ? dayTypes : ['default'],
        meals: plan.meals.length > 0 ? freeMealsFromStructure(plan.meals) : defaultFreeMeals('default'),
    }
}

/** Cambia de sitio un elemento dentro de la lista */
function move<T>(list: T[], from: number, to: number) {
    const next = [...list]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    return next
}

/**
 * Editor de la dieta por opciones SIN macros: una sola pantalla donde el
 * entrenador escribe la cantidad y el alimento con sus palabras. El de macros
 * es `DietOptionsWizard`.
 */
export function FreeDietEditor({ open, onOpenChange, coachId, clientId, editingPlanId }: FreeDietEditorProps) {
    const [state, setState] = useState<EditorState>(newState)
    const [activeDay, setActiveDay] = useState<DayType>('default')
    const [dirty, setDirty] = useState(false)
    const [confirmDiscard, setConfirmDiscard] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    // Qué se cargó en esta apertura: si la dieta se vuelve a leer mientras se edita, no pisa los cambios
    const loadedFor = useRef<string | null>(null)

    const createMutation = useCreateDietPlan(coachId, clientId)
    const updateMutation = useUpdateDietPlan(clientId)
    const { data: existingPlan } = useDietPlanStructure(open ? editingPlanId : null)
    const macroPlan = useMacroPlanReference(clientId)

    useEffect(() => {
        if (!open) {
            loadedFor.current = null
            return
        }
        const key = editingPlanId ?? 'new'
        if (loadedFor.current === key) return
        if (editingPlanId && existingPlan?.id !== editingPlanId) return
        const next = editingPlanId && existingPlan ? stateFromPlan(existingPlan) : newState()
        setState(next)
        setActiveDay(next.dayTypes[0])
        setDirty(false)
        setConfirmDiscard(false)
        setProblem(null)
        loadedFor.current = key
    }, [open, editingPlanId, existingPlan])

    const loading = Boolean(editingPlanId) && existingPlan?.id !== editingPlanId
    const saving = createMutation.isPending || updateMutation.isPending

    const edit = (patch: (current: EditorState) => EditorState) => {
        setDirty(true)
        setProblem(null)
        setState(patch)
    }

    const close = () => {
        setDirty(false)
        setConfirmDiscard(false)
        onOpenChange(false)
    }

    const requestClose = () => {
        if (saving) return
        if (dirty) setConfirmDiscard(true)
        else close()
    }

    const splitDays = state.dayTypes.some(dayType => dayType !== 'default')

    // Al separar, los dos días empiezan con una copia de lo escrito. Lo del otro
    // modo se conserva mientras el editor esté abierto, pero solo se guarda lo que se ve.
    const toggleSplit = (split: boolean) => {
        const dayTypes: DayType[] = split ? ['training', 'rest'] : ['default']
        edit(current => {
            const source = current.meals.filter(meal => meal.day_type === current.dayTypes[0])
            const missing = dayTypes.filter(dayType => !current.meals.some(meal => meal.day_type === dayType))
            return { ...current, dayTypes, meals: [...current.meals, ...missing.flatMap(dayType => copyFreeMeals(source, dayType))] }
        })
        setActiveDay(dayTypes[0])
    }

    const meals = state.meals.filter(meal => meal.day_type === activeDay)

    const setDayMeals = (update: (meals: FreeMeal[]) => FreeMeal[]) => {
        edit(current => ({
            ...current,
            meals: [
                ...current.meals.filter(meal => meal.day_type !== activeDay),
                ...update(current.meals.filter(meal => meal.day_type === activeDay)),
            ],
        }))
    }

    const save = async (status: DietPlanStatus) => {
        const found = freeDietProblem(state.name, state.meals, state.dayTypes)
        if (found) {
            setProblem(found)
            return
        }
        const input = {
            name: state.name.trim(),
            type: 'options' as const,
            with_macros: false,
            status,
            effective_from: state.effective_from,
            effective_to: status === 'active' ? null : state.effective_to,
            change_note: state.change_note || null,
            meals: freeMealsToInput(state.meals, state.dayTypes),
        }
        try {
            if (editingPlanId) await updateMutation.mutateAsync({ planId: editingPlanId, input })
            else await createMutation.mutateAsync(input)
            close()
        } catch {
            // El aviso de error lo enseña la mutación; el editor sigue abierto con lo escrito
        }
    }

    const isDraft = state.status === null || state.status === 'draft'

    return (
        <Dialog open={open} onOpenChange={next => (next ? onOpenChange(true) : requestClose())}>
            <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{editingPlanId ? 'Editar' : 'Nueva'} dieta sin macros</DialogTitle>
                    <DialogDescription>
                        Escribe las cantidades con tus palabras. El atleta las verá tal cual, sin kcal ni macros.
                    </DialogDescription>
                </DialogHeader>

                {loading ? (
                    <div className="flex h-48 items-center justify-center text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin" aria-label="Cargando la dieta" />
                    </div>
                ) : (
                    <div className="space-y-5 pb-2">
                        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
                            <div className="space-y-2">
                                <Label htmlFor="free-diet-name">Nombre</Label>
                                <Input
                                    id="free-diet-name"
                                    value={state.name}
                                    onChange={event => edit(current => ({ ...current, name: event.target.value }))}
                                    placeholder="Ej: Dieta sin pesar"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="free-diet-from">Fecha de inicio</Label>
                                <Input
                                    id="free-diet-from"
                                    type="date"
                                    value={state.effective_from}
                                    onChange={event => edit(current => ({ ...current, effective_from: event.target.value }))}
                                />
                            </div>
                            <div className="space-y-2 sm:col-span-2">
                                <Label htmlFor="free-diet-note">Motivo del cambio (opcional)</Label>
                                <Input
                                    id="free-diet-note"
                                    value={state.change_note}
                                    onChange={event => edit(current => ({ ...current, change_note: event.target.value }))}
                                    placeholder="Ej: prefiere no pesar la comida"
                                />
                            </div>
                        </div>

                        {macroPlan && (
                            <p className="flex gap-2 rounded-xl bg-muted/50 px-3 py-2.5 text-xs leading-snug text-muted-foreground">
                                <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
                                Este atleta tiene un plan de macros activo, así que seguirá viendo la pestaña «Macros» con sus objetivos. Si no quieres que los vea, archiva ese plan.
                            </p>
                        )}

                        <div className="flex items-center justify-between gap-4">
                            <Label htmlFor="free-diet-split" className="leading-snug">
                                Comidas distintas los días de entreno y de descanso
                            </Label>
                            <Switch id="free-diet-split" checked={splitDays} onCheckedChange={toggleSplit} />
                        </div>

                        {state.dayTypes.length > 1 && (
                            <Tabs value={activeDay} onValueChange={value => setActiveDay(value as DayType)}>
                                <TabsList className="grid w-full" style={{ gridTemplateColumns: `repeat(${state.dayTypes.length}, 1fr)` }}>
                                    {state.dayTypes.map(dayType => (
                                        <TabsTrigger key={dayType} value={dayType}>{DAY_LABELS[dayType] ?? dayType}</TabsTrigger>
                                    ))}
                                </TabsList>
                            </Tabs>
                        )}

                        <div className="space-y-4">
                            {meals.map((meal, index) => (
                                <MealEditor
                                    key={meal.key}
                                    meal={meal}
                                    isFirst={index === 0}
                                    isLast={index === meals.length - 1}
                                    canRemove={meals.length > 1}
                                    onChange={next => setDayMeals(list => list.map(item => (item.key === meal.key ? next : item)))}
                                    onMove={offset => setDayMeals(list => move(list, index, index + offset))}
                                    onRemove={() => setDayMeals(list => list.filter(item => item.key !== meal.key))}
                                />
                            ))}
                            <Button
                                type="button"
                                variant="outline"
                                className="w-full"
                                onClick={() => setDayMeals(list => [...list, createFreeMeal(activeDay, `Comida ${list.length + 1}`)])}
                            >
                                <Plus className="h-4 w-4" />
                                Añadir comida
                            </Button>
                            <p className="text-center text-xs text-muted-foreground">Las comidas que dejes vacías no se guardan.</p>
                        </div>
                    </div>
                )}

                {confirmDiscard ? (
                    <DiscardChangesBar onKeepEditing={() => setConfirmDiscard(false)} onDiscard={close} />
                ) : (
                    <div className="sticky -bottom-4 -mx-4 -mb-4 border-t border-border/70 bg-background px-4 py-3 dark:bg-card sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6">
                        {problem && <p role="alert" className="mb-2 text-sm font-medium text-destructive">{problem}</p>}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <Button variant="ghost" onClick={requestClose} disabled={saving}>Cancelar</Button>
                            <div className="flex flex-wrap gap-2">
                                {isDraft && (
                                    <Button variant="outline" onClick={() => save('draft')} disabled={saving || loading}>
                                        Guardar borrador
                                    </Button>
                                )}
                                <Button onClick={() => save(isDraft ? 'active' : state.status ?? 'active')} disabled={saving || loading}>
                                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                                    {isDraft ? 'Guardar y activar' : 'Guardar'}
                                </Button>
                            </div>
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    )
}

// ---------------------------------------------------------------------------
// Comida
// ---------------------------------------------------------------------------

function MealEditor({
    meal,
    isFirst,
    isLast,
    canRemove,
    onChange,
    onMove,
    onRemove,
}: {
    meal: FreeMeal
    isFirst: boolean
    isLast: boolean
    canRemove: boolean
    onChange: (meal: FreeMeal) => void
    onMove: (offset: 1 | -1) => void
    onRemove: () => void
}) {
    const setOption = (key: string, option: FreeOption) => {
        onChange({ ...meal, options: meal.options.map(item => (item.key === key ? option : item)) })
    }

    const duplicate = (index: number) => {
        const copy = copyFreeOption(meal.options[index], `Opción ${meal.options.length + 1}`)
        onChange({ ...meal, options: [...meal.options.slice(0, index + 1), copy, ...meal.options.slice(index + 1)] })
    }

    const label = meal.name.trim() || 'comida sin nombre'

    return (
        <section aria-label={label} className="rounded-2xl border border-border/70 p-3 sm:p-4">
            <div className="flex items-center gap-1">
                <Input
                    value={meal.name}
                    onChange={event => onChange({ ...meal, name: event.target.value })}
                    aria-label="Nombre de la comida"
                    placeholder="Nombre de la comida"
                    className="h-9 min-w-0 flex-1 text-base font-semibold"
                />
                <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" onClick={() => onMove(-1)} disabled={isFirst} aria-label={`Subir ${label}`}>
                    <ChevronUp className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" onClick={() => onMove(1)} disabled={isLast} aria-label={`Bajar ${label}`}>
                    <ChevronDown className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive" onClick={onRemove} disabled={!canRemove} aria-label={`Quitar ${label}`}>
                    <Trash2 className="h-4 w-4" />
                </Button>
            </div>

            <div className="mt-2 space-y-3">
                {meal.options.map((option, index) => (
                    <OptionEditor
                        key={option.key}
                        option={option}
                        index={index}
                        canRemove={meal.options.length > 1}
                        onChange={next => setOption(option.key, next)}
                        onDuplicate={() => duplicate(index)}
                        onRemove={() => onChange({ ...meal, options: meal.options.filter(item => item.key !== option.key) })}
                    />
                ))}
            </div>

            <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-2 text-primary hover:text-primary"
                onClick={() => onChange({ ...meal, options: [...meal.options, createFreeOption(meal.options.length)] })}
            >
                <Plus className="h-4 w-4" />
                Añadir opción
            </Button>
        </section>
    )
}

// ---------------------------------------------------------------------------
// Opción
// ---------------------------------------------------------------------------

function OptionEditor({
    option,
    index,
    canRemove,
    onChange,
    onDuplicate,
    onRemove,
}: {
    option: FreeOption
    index: number
    canRemove: boolean
    onChange: (option: FreeOption) => void
    onDuplicate: () => void
    onRemove: () => void
}) {
    const [noteOpen, setNoteOpen] = useState(option.notes !== '')
    const rowsRef = useRef<HTMLDivElement>(null)
    const focusKey = useRef<string | null>(null)

    // La fila recién añadida recibe el cursor para seguir escribiendo
    useEffect(() => {
        if (!focusKey.current) return
        rowsRef.current?.querySelector<HTMLInputElement>(`[data-row="${focusKey.current}"] input`)?.focus()
        focusKey.current = null
    }, [option.items])

    const addRow = (after = option.items.length - 1) => {
        const item = createFreeItem()
        focusKey.current = item.key
        onChange({ ...option, items: [...option.items.slice(0, after + 1), item, ...option.items.slice(after + 1)] })
    }

    const setItem = (key: string, patch: Partial<FreeItem>) => {
        onChange({ ...option, items: option.items.map(item => (item.key === key ? { ...item, ...patch } : item)) })
    }

    const removeRow = (key: string) => {
        const items = option.items.filter(item => item.key !== key)
        onChange({ ...option, items: items.length > 0 ? items : [createFreeItem()] })
    }

    const label = option.name.trim() || `Opción ${index + 1}`

    return (
        <div className="rounded-xl bg-muted/40 p-2.5 sm:p-3">
            <div className="flex items-center gap-1">
                <Input
                    value={option.name}
                    onChange={event => onChange({ ...option, name: event.target.value })}
                    aria-label="Nombre de la opción"
                    placeholder={`Opción ${index + 1}`}
                    className="h-8 min-w-0 flex-1 text-sm font-medium"
                />
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground" onClick={onDuplicate} aria-label={`Duplicar ${label}`} title="Duplicar opción">
                    <Copy className="h-3.5 w-3.5" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive" onClick={onRemove} disabled={!canRemove} aria-label={`Quitar ${label}`} title="Quitar opción">
                    <Trash2 className="h-3.5 w-3.5" />
                </Button>
            </div>

            <div ref={rowsRef} className="mt-1.5 space-y-1.5">
                {option.items.map((item, itemIndex) => (
                    <div
                        key={item.key}
                        data-row={item.key}
                        className="flex items-center gap-1.5"
                        onKeyDown={event => {
                            if (event.key !== 'Enter' || event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement)) return
                            event.preventDefault()
                            addRow(itemIndex)
                        }}
                    >
                        <Input
                            value={item.quantity}
                            onChange={event => setItem(item.key, { quantity: event.target.value })}
                            aria-label="Cantidad"
                            placeholder="2 filetes"
                            className="h-9 w-[38%] shrink-0 bg-background text-sm dark:bg-card sm:w-40"
                        />
                        <Input
                            value={item.name}
                            onChange={event => setItem(item.key, { name: event.target.value })}
                            aria-label="Alimento"
                            placeholder="Pollo a la plancha"
                            className="h-9 min-w-0 flex-1 bg-background text-sm dark:bg-card"
                        />
                        <Button type="button" variant="ghost" size="icon" className="h-9 w-8 shrink-0 text-muted-foreground hover:text-destructive" onClick={() => removeRow(item.key)} aria-label={`Quitar ${item.name.trim() || 'alimento'}`}>
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                ))}
            </div>

            {noteOpen && (
                <label className="mt-2 block">
                    <span className="px-1 text-xs text-muted-foreground">Nota para el atleta</span>
                    <Input
                        value={option.notes}
                        onChange={event => onChange({ ...option, notes: event.target.value })}
                        placeholder="Ej: cocina con poco aceite"
                        className="mt-1 h-9 bg-background text-sm dark:bg-card"
                    />
                </label>
            )}

            <div className="mt-1.5 flex flex-wrap gap-1">
                <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => addRow()}>
                    <Plus className="h-3.5 w-3.5" />
                    Añadir alimento
                </Button>
                {!noteOpen && (
                    <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs text-muted-foreground" onClick={() => setNoteOpen(true)}>
                        Añadir nota
                    </Button>
                )}
            </div>
        </div>
    )
}
