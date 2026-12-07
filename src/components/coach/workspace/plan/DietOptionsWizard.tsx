'use client'

import { useState, useEffect, useRef } from 'react'
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Card } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select'
import {
    ArrowLeft,
    ArrowRight,
    Plus,
    Trash2,
    ChevronUp,
    ChevronDown,
    GripVertical,
    Loader2,
} from 'lucide-react'
import {
    useCreateDietPlan,
    useUpdateDietPlan,
    useDietPlanStructure,
} from '@/hooks/useDietOptions'
import type {
    DayType,
    DietPlanStatus,
    DietPlanWithStructure,
} from '@/data/nutrition/types'
import {
    createEmptyOption,
    mealsDayRange,
    mealsFromStructure,
    mealsToInput,
    type EditorMeal,
} from '@/lib/nutrition/diet-plan-model'
import { MealOptionsBoard } from './diet-editor/MealOptionsBoard'
import { DailyOptionsRange, DailyTargetSummary, MealTargetInputs, referenceForDayType, useMacroPlanReference } from './diet-editor/MealTargets'

interface DietOptionsWizardProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    coachId: string
    clientId: string
    editingPlanId: string | null
}

const DEFAULT_MEALS = ['Desayuno', 'Almuerzo', 'Comida', 'Merienda', 'Cena']
const DAY_TYPES: { value: DayType; label: string }[] = [
    { value: 'default', label: 'Normal' },
    { value: 'training', label: 'Entreno' },
    { value: 'rest', label: 'Descanso' },
]

interface WizardState {
    // Step 1
    name: string
    effective_from: string
    effective_to: string
    status: DietPlanStatus
    change_note: string
    dayTypes: DayType[]
    // Step 2 & 3
    meals: EditorMeal[]
}

export function DietOptionsWizard({
    open,
    onOpenChange,
    coachId,
    clientId,
    editingPlanId,
}: DietOptionsWizardProps) {
    const [step, setStep] = useState(1)
    const [state, setState] = useState<WizardState>(getInitialState())
    // Hay cambios del entrenador sin guardar
    const [dirty, setDirty] = useState(false)
    const [confirmDiscard, setConfirmDiscard] = useState(false)
    // Qué se cargó en esta apertura del editor ('new' o el id de la dieta); null con el editor cerrado
    const loadedFor = useRef<string | null>(null)

    const createMutation = useCreateDietPlan(coachId, clientId)
    const updateMutation = useUpdateDietPlan(clientId)
    const { data: existingPlan, isLoading: loadingExisting } = useDietPlanStructure(editingPlanId)

    // Cada vez que se abre, empieza en el paso 1 con la dieta guardada (o vacía al
    // crear). Solo una vez por apertura: si la dieta se vuelve a leer mientras se
    // edita, no pisa los cambios.
    useEffect(() => {
        if (!open) {
            loadedFor.current = null
            return
        }
        const key = editingPlanId ?? 'new'
        if (loadedFor.current === key) return
        if (editingPlanId) {
            if (!existingPlan || existingPlan.id !== editingPlanId) return
            setState(stateFromPlan(existingPlan))
        } else {
            setState(getInitialState())
        }
        setStep(1)
        setDirty(false)
        setConfirmDiscard(false)
        loadedFor.current = key
    }, [open, editingPlanId, existingPlan])

    // Lo que cambia el entrenador en los pasos marca el editor como modificado
    const editState: React.Dispatch<React.SetStateAction<WizardState>> = (action) => {
        setDirty(true)
        setState(action)
    }

    const closeEditor = () => {
        setConfirmDiscard(false)
        setDirty(false)
        onOpenChange(false)
    }

    // Cerrar (X, Cancelar, Esc o clic fuera): si hay cambios sin guardar, se pregunta
    const requestClose = () => {
        if (dirty) setConfirmDiscard(true)
        else closeEditor()
    }

    const handleDialogOpenChange = (next: boolean) => {
        if (next) onOpenChange(true)
        else requestClose()
    }

    const handleNext = () => {
        if (step === 1) {
            // Initialize meals for selected day types if empty
            if (state.meals.length === 0) {
                const initialMeals: EditorMeal[] = []
                state.dayTypes.forEach(dt => {
                    DEFAULT_MEALS.forEach((name, idx) => {
                        initialMeals.push({
                            day_type: dt,
                            name,
                            order_index: idx,
                            options: [createEmptyOption(0)],
                        })
                    })
                })
                setState(s => ({ ...s, meals: initialMeals }))
            }
        }
        setStep(s => s + 1)
    }

    const handleBack = () => setStep(s => s - 1)

    const handleSave = async () => {
        const input = {
            name: state.name,
            type: 'options' as const,
            status: state.status,
            effective_from: state.effective_from,
            effective_to: state.effective_to || null,
            change_note: state.change_note || null,
            meals: mealsToInput(state.meals),
        }

        if (editingPlanId) {
            await updateMutation.mutateAsync({ planId: editingPlanId, input })
        } else {
            await createMutation.mutateAsync(input)
        }
        closeEditor()
    }

    const isSaving = createMutation.isPending || updateMutation.isPending

    if (loadingExisting && editingPlanId) {
        return (
            <Dialog open={open} onOpenChange={handleDialogOpenChange}>
                <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
                    <div className="flex items-center justify-center h-48">
                        <p className="text-muted-foreground">Cargando...</p>
                    </div>
                </DialogContent>
            </Dialog>
        )
    }

    return (
        <Dialog open={open} onOpenChange={handleDialogOpenChange}>
            <DialogContent className={cn('max-h-[92vh] overflow-y-auto', step === 3 ? 'max-w-6xl' : 'max-w-3xl')}>
                <DialogHeader>
                    <DialogTitle>
                        {editingPlanId ? 'Editar' : 'Nueva'} dieta por opciones
                    </DialogTitle>
                    <StepIndicator current={step} />
                </DialogHeader>

                {step === 1 && (
                    <Step1PlanInfo state={state} setState={editState} />
                )}
                {step === 2 && (
                    <Step2Meals state={state} setState={editState} clientId={clientId} />
                )}
                {step === 3 && (
                    <Step3Options state={state} setState={editState} clientId={clientId} />
                )}

                {confirmDiscard ? (
                    // Aviso dentro del editor y no en otra ventana encima: con dos ventanas
                    // cerrándose a la vez la página se quedaba sin responder a los clics.
                    <div
                        role="alertdialog"
                        aria-labelledby="diet-discard-title"
                        aria-describedby="diet-discard-text"
                        className="sticky bottom-0 -mx-4 -mb-4 flex flex-col gap-3 border-t border-destructive/40 bg-background px-4 py-4 dark:bg-card sm:-mx-6 sm:-mb-6 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                    >
                        <div className="min-w-0">
                            <p id="diet-discard-title" className="text-sm font-semibold">¿Descartar los cambios?</p>
                            <p id="diet-discard-text" className="text-xs text-muted-foreground">
                                Hay cambios sin guardar en la dieta. Si cierras ahora se pierden, y la próxima vez se abrirá la dieta guardada.
                            </p>
                        </div>
                        <div className="flex shrink-0 gap-2">
                            <Button variant="outline" autoFocus onClick={() => setConfirmDiscard(false)}>
                                Seguir editando
                            </Button>
                            <Button variant="destructive" onClick={closeEditor}>
                                Descartar cambios
                            </Button>
                        </div>
                    </div>
                ) : (
                <div className="flex justify-between pt-4 border-t">
                    {step > 1 ? (
                        <Button variant="outline" onClick={handleBack}>
                            <ArrowLeft className="h-4 w-4 mr-1" />
                            Atrás
                        </Button>
                    ) : (
                        <Button variant="outline" onClick={requestClose}>
                            Cancelar
                        </Button>
                    )}

                    {step < 3 ? (
                        <Button onClick={handleNext} disabled={!canProceed(step, state)}>
                            Siguiente
                            <ArrowRight className="h-4 w-4 ml-1" />
                        </Button>
                    ) : (
                        <Button onClick={handleSave} disabled={isSaving || !isValid(state)} className="gap-2">
                            {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                            {isSaving ? 'Guardando...' : 'Guardar'}
                        </Button>
                    )}
                </div>
                )}
            </DialogContent>
        </Dialog>
    )
}

// ============================================================================
// STEP INDICATOR
// ============================================================================

function StepIndicator({ current }: { current: number }) {
    const steps = ['Información', 'Comidas', 'Opciones']
    return (
        <div className="flex justify-center gap-4 py-2">
            {steps.map((label, idx) => (
                <div key={idx} className="flex items-center gap-2">
                    <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${idx + 1 === current
                            ? 'bg-primary text-primary-foreground'
                            : idx + 1 < current
                                ? 'bg-success text-success-foreground'
                                : 'bg-muted text-muted-foreground'
                            }`}
                    >
                        {idx + 1}
                    </div>
                    <span className="text-sm hidden sm:inline">{label}</span>
                </div>
            ))}
        </div>
    )
}

// ============================================================================
// STEP 1: PLAN INFO
// ============================================================================

function Step1PlanInfo({
    state,
    setState,
}: {
    state: WizardState
    setState: React.Dispatch<React.SetStateAction<WizardState>>
}) {
    return (
        <div className="space-y-4 py-4">
            <div className="space-y-2">
                <Label>Nombre del plan</Label>
                <Input
                    value={state.name}
                    onChange={(e) => setState(s => ({ ...s, name: e.target.value }))}
                    placeholder="Ej: Dieta definición 2024"
                />
            </div>

            <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                    <Label>Fecha inicio</Label>
                    <Input
                        type="date"
                        value={state.effective_from}
                        onChange={(e) => setState(s => ({ ...s, effective_from: e.target.value }))}
                    />
                </div>
                <div className="space-y-2">
                    <Label>Fecha fin (opcional)</Label>
                    <Input
                        type="date"
                        value={state.effective_to}
                        onChange={(e) => setState(s => ({ ...s, effective_to: e.target.value }))}
                    />
                </div>
            </div>

            <div className="space-y-2">
                <Label>Estado</Label>
                <Select
                    value={state.status}
                    onValueChange={(v) => setState(s => ({ ...s, status: v as DietPlanStatus }))}
                >
                    <SelectTrigger>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="active">Activo</SelectItem>
                        <SelectItem value="draft">Borrador</SelectItem>
                    </SelectContent>
                </Select>
            </div>

            <div className="space-y-2">
                <Label>Motivo del cambio (opcional)</Label>
                <Input
                    value={state.change_note}
                    onChange={(e) => setState(s => ({ ...s, change_note: e.target.value }))}
                    placeholder="Ej: más hidratos los días de entreno"
                />
                {state.status === 'active' && (
                    <p className="text-xs text-muted-foreground">
                        Si hay una dieta activa, se archiva y queda en el historial.
                    </p>
                )}
            </div>

            <div className="space-y-2">
                <Label>Tipos de día a configurar</Label>
                <div className="flex gap-4 pt-2">
                    {DAY_TYPES.map(dt => (
                        <div key={dt.value} className="flex items-center gap-2">
                            <Checkbox
                                id={dt.value}
                                checked={state.dayTypes.includes(dt.value)}
                                onCheckedChange={(checked) => {
                                    if (checked) {
                                        setState(s => ({ ...s, dayTypes: [...s.dayTypes, dt.value] }))
                                    } else if (state.dayTypes.length > 1) {
                                        setState(s => ({
                                            ...s,
                                            dayTypes: s.dayTypes.filter(d => d !== dt.value),
                                            meals: s.meals.filter(m => m.day_type !== dt.value),
                                        }))
                                    }
                                }}
                            />
                            <label htmlFor={dt.value} className="text-sm">{dt.label}</label>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    )
}

// ============================================================================
// STEP 2: MEALS
// ============================================================================

function Step2Meals({
    state,
    setState,
    clientId,
}: {
    state: WizardState
    setState: React.Dispatch<React.SetStateAction<WizardState>>
    clientId: string
}) {
    const macroPlan = useMacroPlanReference(clientId)
    const getMealsForDayType = (dt: DayType) =>
        state.meals.filter(m => m.day_type === dt).sort((a, b) => a.order_index - b.order_index)

    const addMeal = (dt: DayType) => {
        const meals = getMealsForDayType(dt)
        const newMeal: EditorMeal = {
            day_type: dt,
            name: `Comida ${meals.length + 1}`,
            order_index: meals.length,
            options: [createEmptyOption(0)],
        }
        setState(s => ({ ...s, meals: [...s.meals, newMeal] }))
    }

    const removeMeal = (dt: DayType, orderIdx: number) => {
        setState(s => ({
            ...s,
            meals: s.meals
                .filter(m => !(m.day_type === dt && m.order_index === orderIdx))
                .map(m => {
                    if (m.day_type === dt && m.order_index > orderIdx) {
                        return { ...m, order_index: m.order_index - 1 }
                    }
                    return m
                }),
        }))
    }

    const updateMealName = (dt: DayType, orderIdx: number, name: string) => {
        updateMeal(dt, orderIdx, { name })
    }

    const updateMeal = (dt: DayType, orderIdx: number, patch: Partial<EditorMeal>) => {
        setState(s => ({
            ...s,
            meals: s.meals.map(m =>
                m.day_type === dt && m.order_index === orderIdx ? { ...m, ...patch } : m
            ),
        }))
    }

    const moveMeal = (dt: DayType, orderIdx: number, direction: 'up' | 'down') => {
        const meals = getMealsForDayType(dt)
        const newOrder = direction === 'up' ? orderIdx - 1 : orderIdx + 1
        if (newOrder < 0 || newOrder >= meals.length) return

        setState(s => ({
            ...s,
            meals: s.meals.map(m => {
                if (m.day_type !== dt) return m
                if (m.order_index === orderIdx) return { ...m, order_index: newOrder }
                if (m.order_index === newOrder) return { ...m, order_index: orderIdx }
                return m
            }),
        }))
    }

    return (
        <div className="py-4">
            {state.dayTypes.length > 1 ? (
                <Tabs defaultValue={state.dayTypes[0]}>
                    <TabsList className="w-full grid" style={{ gridTemplateColumns: `repeat(${state.dayTypes.length}, 1fr)` }}>
                        {state.dayTypes.map(dt => (
                            <TabsTrigger key={dt} value={dt}>
                                {DAY_TYPES.find(d => d.value === dt)?.label}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                    {state.dayTypes.map(dt => (
                        <TabsContent key={dt} value={dt}>
                            <MealsEditor
                                meals={getMealsForDayType(dt)}
                                onAdd={() => addMeal(dt)}
                                onRemove={orderIdx => removeMeal(dt, orderIdx)}
                                onUpdateName={(orderIdx, name) => updateMealName(dt, orderIdx, name)}
                                onUpdateMeal={(orderIdx, patch) => updateMeal(dt, orderIdx, patch)}
                                onMove={(orderIdx, dir) => moveMeal(dt, orderIdx, dir)}
                                macroPlan={referenceForDayType(macroPlan, dt)}
                            />
                        </TabsContent>
                    ))}
                </Tabs>
            ) : (
                <MealsEditor
                    meals={getMealsForDayType(state.dayTypes[0])}
                    onAdd={() => addMeal(state.dayTypes[0])}
                    onRemove={orderIdx => removeMeal(state.dayTypes[0], orderIdx)}
                    onUpdateName={(orderIdx, name) => updateMealName(state.dayTypes[0], orderIdx, name)}
                    onUpdateMeal={(orderIdx, patch) => updateMeal(state.dayTypes[0], orderIdx, patch)}
                    onMove={(orderIdx, dir) => moveMeal(state.dayTypes[0], orderIdx, dir)}
                    macroPlan={referenceForDayType(macroPlan, state.dayTypes[0])}
                />
            )}
        </div>
    )
}

function MealsEditor({
    meals,
    onAdd,
    onRemove,
    onUpdateName,
    onUpdateMeal,
    onMove,
    macroPlan,
}: {
    meals: EditorMeal[]
    onAdd: () => void
    onRemove: (order_index: number) => void
    onUpdateName: (order_index: number, name: string) => void
    onUpdateMeal: (order_index: number, patch: Partial<EditorMeal>) => void
    onMove: (order_index: number, direction: 'up' | 'down') => void
    macroPlan: ReturnType<typeof useMacroPlanReference>
}) {
    return (
        <div className="space-y-3 pt-4">
            <div className="space-y-1.5">
                <p className="text-sm font-medium">Objetivo de macros por comida</p>
                <p className="text-xs text-muted-foreground">
                    Opcional. Con objetivo, cada opción se compara con él y puedes ajustar las cantidades automáticamente.
                    {macroPlan ? ' La suma se compara con el plan de macros activo del atleta.' : ''}
                </p>
                <DailyTargetSummary meals={meals} reference={macroPlan} />
            </div>

            {meals.map((meal, idx) => (
                <Card key={idx} className="space-y-2 p-3">
                    <div className="flex items-center gap-2">
                        <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <Input
                            value={meal.name}
                            onChange={(e) => onUpdateName(meal.order_index, e.target.value)}
                            className="h-9 flex-1"
                        />
                        <div className="flex gap-1">
                            <Button variant="ghost" size="icon" onClick={() => onMove(meal.order_index, 'up')} disabled={idx === 0}>
                                <ChevronUp className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="icon" onClick={() => onMove(meal.order_index, 'down')} disabled={idx === meals.length - 1}>
                                <ChevronDown className="h-4 w-4" />
                            </Button>
                            <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => onRemove(meal.order_index)}
                                disabled={meals.length <= 1}
                                className="text-destructive hover:text-destructive"
                            >
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </div>
                    </div>
                    <MealTargetInputs meal={meal} onChange={(patch) => onUpdateMeal(meal.order_index, patch)} className="pl-6" />
                </Card>
            ))}
            <Button variant="outline" className="w-full" onClick={onAdd}>
                <Plus className="h-4 w-4 mr-1" />
                Añadir comida
            </Button>
        </div>
    )
}

// ============================================================================
// STEP 3: OPTIONS & ITEMS
// ============================================================================

function Step3Options({
    state,
    setState,
    clientId,
}: {
    state: WizardState
    setState: React.Dispatch<React.SetStateAction<WizardState>>
    clientId: string
}) {
    const macroPlan = useMacroPlanReference(clientId)
    const getMealsForDayType = (dt: DayType) =>
        state.meals.filter(m => m.day_type === dt).sort((a, b) => a.order_index - b.order_index)

    const updateMeal = (dt: DayType, mealOrder: number, updatedMeal: EditorMeal) => {
        setState(s => ({
            ...s,
            meals: s.meals.map(m =>
                m.day_type === dt && m.order_index === mealOrder ? updatedMeal : m
            ),
        }))
    }

    const renderBoard = (dt: DayType) => {
        const meals = getMealsForDayType(dt)
        return (
            <div className="space-y-4">
                <DailyOptionsRange range={mealsDayRange(meals)} reference={referenceForDayType(macroPlan, dt)} />
                <MealOptionsBoard
                    meals={meals}
                    onChangeMeal={(index, meal) => updateMeal(dt, meals[index].order_index, meal)}
                />
            </div>
        )
    }

    return (
        <div className="py-4">
            {state.dayTypes.length > 1 ? (
                <Tabs defaultValue={state.dayTypes[0]}>
                    <TabsList className="mb-4 grid w-full" style={{ gridTemplateColumns: `repeat(${state.dayTypes.length}, 1fr)` }}>
                        {state.dayTypes.map(dt => (
                            <TabsTrigger key={dt} value={dt}>
                                {DAY_TYPES.find(d => d.value === dt)?.label}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                    {state.dayTypes.map(dt => (
                        <TabsContent key={dt} value={dt}>
                            {renderBoard(dt)}
                        </TabsContent>
                    ))}
                </Tabs>
            ) : (
                renderBoard(state.dayTypes[0])
            )}
        </div>
    )
}

// ============================================================================
// HELPERS
// ============================================================================

function stateFromPlan(plan: DietPlanWithStructure): WizardState {
    return {
        name: plan.name,
        effective_from: plan.effective_from,
        effective_to: plan.effective_to || '',
        status: plan.status,
        change_note: plan.change_note || '',
        dayTypes: [...new Set(plan.meals.map(m => m.day_type))],
        meals: mealsFromStructure(plan.meals),
    }
}

function getInitialState(): WizardState {
    return {
        name: '',
        effective_from: new Date().toISOString().split('T')[0],
        effective_to: '',
        status: 'active',
        change_note: '',
        dayTypes: ['default'],
        meals: [],
    }
}

// Helper to safely get item name (normalizing DB inconsistencies)
function safeItemName(item: any): string {
    return String(item?.name ?? item?.food_name ?? '').trim()
}

function canProceed(step: number, state: WizardState): boolean {
    if (step === 1) {
        return state.name.trim() !== '' && state.dayTypes.length > 0
    }
    return true
}

function isValid(state: WizardState): boolean {
    if (!state.name.trim()) return false
    if (state.meals.length === 0) return false

    for (const meal of state.meals) {
        if (meal.options.length === 0) return false
        for (const option of meal.options) {
            // Cada opción necesita al menos un alimento o texto (los vacíos se descartan al guardar)
            if (!option.items.some(item => item.food || safeItemName(item).length > 0)) return false
        }
    }
    return true
}
