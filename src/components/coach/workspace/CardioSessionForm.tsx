"use client"

import { useId, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import * as z from 'zod'
import {
    ArrowDown,
    ArrowUp,
    Clock,
    Footprints,
    GripVertical,
    Plus,
    Repeat,
    Trash2,
} from 'lucide-react'
import {
    DndContext,
    PointerSensor,
    useDraggable,
    useDroppable,
    useSensor,
    useSensors,
    type DragEndEvent,
} from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'

import { Button } from '@/components/ui/button'
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'

import { CardioPlanView } from '@/components/cardio/CardioPlanView'
import { cardioIcon, sportToneClass } from '@/components/cardio/cardio-icons'
import type { CardioBlock, CardioBlockType } from '@/types/templates'
import type { CardioPlanInput } from '@/types/cardio-plan'
import type { CardioPlanDraft } from '@/lib/cardio/plan-write'
import { analyzeCardioStructure, cardioRecoveryCount } from '@/lib/cardio/structure'
import { cardioPlanInput } from '@/lib/cardio/plan-model'
import { prepareCardioPlan } from '@/lib/cardio/plan-write'
import { buildCardioSessionView } from '@/lib/cardio/session-view'
import {
    legacyTypeOptions,
    legacyCardioType,
    legacyFormDraft,
    legacyFormInitial,
    legacyQuickText,
    legacySessionName,
} from './legacy-cardio-form'
import { cn } from '@/lib/utils'

// Editor anterior de cardio por bloques (diseño §6.2 y §6.5). Queda como
// respaldo del editor por pasos («Usar el editor anterior»):
// - la indicación del entrenador no se sustituye nunca por el resumen;
// - la vista del atleta («Así lo verá cuando guardes») sustituye al resumen;
// - las sesiones hechas con el editor por pasos se abren en solo lectura.
// La lógica pura está en legacy-cardio-form.js.

const numericOptional = z.preprocess(
    (val) => (val === '' || val === undefined || val === null ? undefined : Number(val)),
    z.number().min(0, 'No puede ser negativo').optional()
)

const formSchema = z.object({
    mode: z.enum(['free_text', 'structured']),
    trainingType: z.string(),
    customName: z.string(),
    targetDistanceKm: numericOptional,
    targetDurationMin: numericOptional,
    targetPace: z.string().optional(),
    description: z.string(),
    notes: z.string(),
}).superRefine((values, ctx) => {
    if (values.trainingType === 'other' && !values.customName?.trim()) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['customName'],
            message: 'Escribe el nombre de la sesión',
        })
    }

    if (values.mode === 'free_text' && !values.description?.trim()) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['description'],
            message: 'Escribe el entrenamiento',
        })
    }
})

type FormValues = z.infer<typeof formSchema>

export interface CardioLegacySubmit {
    name: string
    /** Listo para `prepareCardioPlan(draft, { previous })` (ruta v1). */
    draft: CardioPlanDraft
    expectedUpdatedAt: string | null
}

interface CardioSessionFormProps {
    /** Fila guardada (`cardioPlanInput`), una plantilla o null para crear. */
    initial?: CardioPlanInput | null
    /** Tipo de una sesión nueva (por ejemplo, 'hybrid'). */
    defaultTrainingType?: string
    onSubmit: (data: CardioLegacySubmit) => Promise<void>
    isSubmitting?: boolean
    onCancel?: () => void
    hideTypeSelector?: boolean
    /** «Volver al editor por pasos». */
    onUseNewEditor?: () => void
}

const READ_ONLY_NOTICE = 'Esta sesión está hecha con el editor nuevo por pasos. No se puede cambiar con el editor anterior: ábrela con el editor por pasos o pídeselo a la IA.'

function makeId() {
    return `cardio-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function defaultBlock(type: CardioBlockType): CardioBlock {
    return {
        id: makeId(),
        type,
        label: type === 'intervals' ? 'Bloque principal' : type === 'warmup' ? 'Calentamiento' : type === 'cooldown' ? 'Vuelta a la calma' : 'Continuo',
        ...(type === 'intervals' ? { restType: 'passive' as const, restAfterLastRep: false } : {}),
    }
}

function withIds(blocks: CardioBlock[]): CardioBlock[] {
    return blocks.map(block => ({ ...block, id: block.id || makeId() }))
}

function toInputValue(value: string | number | null | undefined): string | number {
    return value ?? ''
}

function parseNumericInput(value: string) {
    if (value === '') return undefined
    const numeric = Number(value)
    return Number.isFinite(numeric) ? numeric : undefined
}

function blockTypeLabel(type: CardioBlockType) {
    if (type === 'warmup') return 'Calentamiento'
    if (type === 'intervals') return 'Series'
    if (type === 'cooldown') return 'Vuelta a la calma'
    if (type === 'station') return 'Estación'
    return 'Continuo'
}

function blockTone(type: CardioBlockType) {
    if (type === 'warmup' || type === 'cooldown') {
        return {
            icon: Clock,
            card: 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/50 dark:bg-emerald-950/20',
            handle: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
            badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
        }
    }
    return {
        icon: type === 'intervals' ? Repeat : Footprints,
        card: 'border-blue-200 bg-blue-50/60 dark:border-blue-900/50 dark:bg-blue-950/20',
        handle: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
        badge: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
    }
}

function reorderBlocks(blocks: CardioBlock[], activeId: string, overId: string) {
    const fromIndex = blocks.findIndex((block) => block.id === activeId)
    const toIndex = blocks.findIndex((block) => block.id === overId)
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return blocks
    const next = [...blocks]
    const [moved] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, moved)
    return next
}

export function CardioSessionForm({ initial = null, defaultTrainingType, onSubmit, isSubmitting, onCancel, hideTypeSelector, onUseNewEditor }: CardioSessionFormProps) {
    const radioId = useId()
    const start = useMemo(() => legacyFormInitial(initial, { trainingType: defaultTrainingType }), [initial, defaultTrainingType])
    const [blocks, setBlocks] = useState<CardioBlock[]>(() => withIds(start.blocks as CardioBlock[]))
    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: { distance: 8 },
        })
    )

    const form = useForm<FormValues>({
        resolver: zodResolver(formSchema),
        defaultValues: {
            ...start.values,
            targetPace: start.values.targetPace ?? '',
        },
    })

    const values = form.watch()
    const selectedMode = values.mode
    const selectedType = legacyCardioType(values.trainingType)
    const isSwim = selectedType?.sport === 'swim'
    const isBike = selectedType?.sport === 'bike'
    const calculatedTotals = useMemo(() => analyzeCardioStructure({ blocks, trainingType: values.trainingType }), [blocks, values.trainingType])

    // «Así lo verá cuando guardes»: la fila que saldría al guardar, preparada
    // con la misma función que el servidor
    const previewKey = JSON.stringify([values, blocks])
    const preview = useMemo(() => {
        if (start.readOnly) return null
        const draft = legacyFormDraft(values, blocks, { sport: start.sport, sessionType: start.sessionType, totals: calculatedTotals })
        if (!draft) return null
        try {
            const prepared = prepareCardioPlan(draft, { previous: initial })
            const notes = draft.coachNotes || null
            return buildCardioSessionView(cardioPlanInput({
                ...(initial ?? {}), name: legacySessionName(values), ...prepared.columns, coach_notes: notes, notes,
            }, { audience: 'athlete' }))
        } catch {
            return null
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- previewKey resume values y blocks
    }, [previewKey, calculatedTotals, initial, start])

    const storedView = useMemo(
        () => (start.readOnly && initial ? buildCardioSessionView(cardioPlanInput(initial, { audience: 'athlete' })) : null),
        [start.readOnly, initial]
    )

    if (start.readOnly && storedView) {
        return (
            <div className="space-y-4">
                <p role="note" className="rounded-xl border border-border bg-muted/40 p-3 text-sm leading-relaxed text-foreground">
                    {READ_ONLY_NOTICE}
                </p>
                <CardioPlanView view={storedView} variant="compact" />
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    {onCancel && (
                        <Button type="button" variant="ghost" onClick={onCancel} className="w-full sm:w-auto">Cerrar</Button>
                    )}
                    {onUseNewEditor && (
                        <Button type="button" onClick={onUseNewEditor} className="w-full sm:w-auto">Abrir con el editor por pasos</Button>
                    )}
                </div>
            </div>
        )
    }

    function updateBlock(id: string, patch: Partial<CardioBlock>) {
        form.clearErrors('mode')
        setBlocks((current) => current.map((block) => block.id === id ? { ...block, ...patch } : block))
    }

    function removeBlock(id: string) {
        setBlocks((current) => current.filter((block) => block.id !== id))
    }

    function addBlock(type: CardioBlockType) {
        setBlocks((current) => [...current, defaultBlock(type)])
    }

    function moveBlock(id: string, direction: -1 | 1) {
        setBlocks((current) => {
            const index = current.findIndex((block) => block.id === id)
            const targetIndex = index + direction
            if (index < 0 || targetIndex < 0 || targetIndex >= current.length) return current
            const next = [...current]
            const [moved] = next.splice(index, 1)
            next.splice(targetIndex, 0, moved)
            return next
        })
    }

    function handleBlockDragEnd(event: DragEndEvent) {
        const activeId = String(event.active.id)
        const overId = event.over?.id ? String(event.over.id) : null
        if (!overId || activeId === overId) return
        setBlocks((current) => reorderBlocks(current, activeId, overId))
    }

    const handleSubmit = async (submitted: FormValues) => {
        if (submitted.mode === 'structured' && calculatedTotals.errors.length) {
            form.setError('mode', { message: calculatedTotals.errors[0] })
            return
        }
        const draft = legacyFormDraft(submitted, blocks, { sport: start.sport, sessionType: start.sessionType, totals: calculatedTotals })
        if (!draft) return
        try {
            // Se comprueba aquí con la misma función que el servidor para enseñar el error en el formulario
            prepareCardioPlan(draft, { previous: initial })
        } catch (error) {
            form.setError('mode', { message: error instanceof Error ? error.message : 'Revisa los bloques del entrenamiento.' })
            return
        }
        try {
            await onSubmit({ name: legacySessionName(submitted), draft, expectedUpdatedAt: start.expectedUpdatedAt })
        } catch (error) {
            form.setError('mode', { message: error instanceof Error && error.message ? error.message : 'No se ha podido guardar.' })
        }
    }

    const busy = isSubmitting || form.formState.isSubmitting

    return (
        <Form {...form}>
            <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-5">
                {onUseNewEditor && (
                    <p className="text-sm text-muted-foreground">
                        Estás en el editor anterior.{' '}
                        <button type="button" onClick={onUseNewEditor} className="font-medium text-primary underline-offset-4 hover:underline">
                            Volver al editor por pasos
                        </button>
                    </p>
                )}

                {!hideTypeSelector && (
                    <FormField
                        control={form.control}
                        name="trainingType"
                        render={({ field }) => (
                            <FormItem className="space-y-2">
                                <FormLabel className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Tipo de sesión</FormLabel>
                                <FormControl>
                                    <RadioGroup
                                        onValueChange={field.onChange}
                                        value={field.value}
                                        className="grid grid-cols-2 gap-2 sm:grid-cols-3"
                                    >
                                        {legacyTypeOptions(start.values.trainingType).map((type) => {
                                            const Icon = cardioIcon(type.icon)
                                            return (
                                                <div key={type.id} className="min-w-0">
                                                    <RadioGroupItem value={type.id} id={`${radioId}-${type.id}`} className="peer sr-only" />
                                                    <FormLabel
                                                        htmlFor={`${radioId}-${type.id}`}
                                                        className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border-2 border-border/60 bg-card px-3 py-2 transition-colors hover:bg-muted/50 peer-data-[state=checked]:border-primary"
                                                    >
                                                        <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg nt-sport-tile', sportToneClass(type.tone))}>
                                                            <Icon className="h-4 w-4" />
                                                        </span>
                                                        <span className="min-w-0 text-sm font-semibold leading-tight">{type.label}</span>
                                                    </FormLabel>
                                                </div>
                                            )
                                        })}
                                    </RadioGroup>
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                )}

                <FormField
                    control={form.control}
                    name="customName"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel className="text-sm font-medium">Nombre de la sesión</FormLabel>
                            <FormControl>
                                <Input
                                    placeholder={values.trainingType === 'other' ? 'Ej: pádel, senderismo, elíptica…' : selectedType?.label ?? 'Cardio'}
                                    {...field}
                                    value={field.value ?? ''}
                                />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <FormField
                    control={form.control}
                    name="mode"
                    render={({ field }) => (
                        <FormItem className="space-y-3">
                            <FormLabel className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">¿Cómo la escribes?</FormLabel>
                            <FormControl>
                                <RadioGroup
                                    value={field.value}
                                    onValueChange={(value) => {
                                        if (value === 'free_text' && field.value === 'structured') {
                                            const quick = legacyQuickText(blocks, form.getValues('description'))
                                            if (quick) form.setValue('description', quick)
                                        }
                                        form.clearErrors()
                                        field.onChange(value)
                                    }}
                                    className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                                >
                                    <FormLabel
                                        htmlFor={`${radioId}-cardio-mode-free`}
                                        className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/70 p-3 transition-colors hover:bg-muted/50 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
                                    >
                                        <RadioGroupItem id={`${radioId}-cardio-mode-free`} value="free_text" className="mt-1" />
                                        <span>
                                            <span className="block font-semibold">Texto libre</span>
                                            <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                                                Describe el entreno con tus palabras.
                                            </span>
                                        </span>
                                    </FormLabel>
                                    <FormLabel
                                        htmlFor={`${radioId}-cardio-mode-structured`}
                                        className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/70 p-3 transition-colors hover:bg-muted/50 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
                                    >
                                        <RadioGroupItem id={`${radioId}-cardio-mode-structured`} value="structured" className="mt-1" />
                                        <span>
                                            <span className="block font-semibold">Por bloques</span>
                                            <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                                                Calentamiento, series y vuelta a la calma, tipo Garmin.
                                            </span>
                                        </span>
                                    </FormLabel>
                                </RadioGroup>
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <FormField
                        control={form.control}
                        name="targetDistanceKm"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel className="text-sm font-medium">Distancia ({isSwim ? 'm' : 'km'})</FormLabel>
                                <FormControl>
                                    <Input
                                        type="number"
                                        step={isSwim ? '1' : '0.001'}
                                        min="0"
                                        placeholder={isSwim ? 'Ej: 1500' : 'Ej: 8'}
                                        {...field}
                                        readOnly={selectedMode === 'structured' && calculatedTotals.distanceComplete}
                                        value={selectedMode === 'structured' && calculatedTotals.distanceComplete
                                            ? (isSwim ? Math.round((calculatedTotals.distanceKm ?? 0) * 1000) : calculatedTotals.distanceKm ?? '')
                                            : isSwim && typeof field.value === 'number' ? Math.round(field.value * 1000) : field.value ?? ''}
                                        onChange={(event) => field.onChange(isSwim ? (event.target.value === '' ? undefined : Number(event.target.value) / 1000) : event.target.value)}
                                    />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                    <FormField
                        control={form.control}
                        name="targetDurationMin"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel className="text-sm font-medium">Duración (min)</FormLabel>
                                <FormControl>
                                    <Input
                                        type="number"
                                        step="any"
                                        min="0"
                                        placeholder="Ej: 45"
                                        {...field}
                                        readOnly={selectedMode === 'structured' && calculatedTotals.durationComplete}
                                        value={selectedMode === 'structured' && calculatedTotals.durationComplete ? calculatedTotals.durationMin ?? '' : field.value ?? ''}
                                    />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                    {selectedMode === 'structured' && (
                        <FormField
                            control={form.control}
                            name="targetPace"
                            render={({ field }) => (
                                <FormItem className="col-span-2 sm:col-span-1">
                                    <FormLabel className="text-sm font-medium">{isSwim ? 'Ritmo objetivo (/100 m)' : isBike ? 'Objetivo (potencia, velocidad o pulso)' : 'Ritmo objetivo (min/km)'}</FormLabel>
                                    <FormControl>
                                        <Input type="text" placeholder={isSwim ? 'Ej: 2:10/100 m' : isBike ? 'Ej: 180 W' : 'Ej: 5:30'} {...field} value={field.value ?? ''} />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                    )}
                </div>

                {selectedMode === 'structured' ? (
                    <div className="space-y-4">
                        <div className="flex flex-wrap gap-2">
                            <Button type="button" variant="outline" size="sm" onClick={() => addBlock('warmup')} className="gap-2">
                                <Clock className="h-4 w-4" />
                                Calentamiento
                            </Button>
                            <Button type="button" variant="outline" size="sm" onClick={() => addBlock('continuous')} className="gap-2">
                                <Plus className="h-4 w-4" />
                                Continuo
                            </Button>
                            <Button type="button" variant="outline" size="sm" onClick={() => addBlock('intervals')} className="gap-2">
                                <Repeat className="h-4 w-4" />
                                Series
                            </Button>
                            <Button type="button" variant="outline" size="sm" onClick={() => addBlock('cooldown')} className="gap-2">
                                <Clock className="h-4 w-4" />
                                Vuelta a la calma
                            </Button>
                        </div>

                        <DndContext sensors={sensors} onDragEnd={handleBlockDragEnd}>
                            <div className="space-y-3">
                                {blocks.map((block, index) => (
                                    <StructuredBlockCard
                                        key={block.id}
                                        block={block}
                                        index={index}
                                        totalBlocks={blocks.length}
                                        isSwim={isSwim}
                                        onUpdate={updateBlock}
                                        onRemove={removeBlock}
                                        onMove={moveBlock}
                                    />
                                ))}
                            </div>
                        </DndContext>

                        <FormField
                            control={form.control}
                            name="description"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel className="text-sm font-medium">Indicaciones para el atleta (opcional)</FormLabel>
                                    <FormControl>
                                        <Textarea
                                            placeholder="Lo que no cabe en los bloques: el objetivo de la sesión, qué hacer si algo no sale…"
                                            className="min-h-20 resize-y"
                                            {...field}
                                        />
                                    </FormControl>
                                    <p className="text-xs text-muted-foreground">Se le muestran encima de los bloques. No hace falta repetir los bloques aquí.</p>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                    </div>
                ) : (
                    <FormField
                        control={form.control}
                        name="description"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel className="text-base font-semibold">Entrenamiento</FormLabel>
                                <FormControl>
                                    <Textarea
                                        placeholder={`Ej:
Calentamiento:
- 10 min suaves

Bloque principal:
- 4 x 1000 m a ritmo 10K

Recuperación:
- 2 min de trote suave

Vuelta a la calma:
- 10 min suaves`}
                                        className="min-h-[150px] resize-y text-base leading-relaxed"
                                        {...field}
                                    />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                )}

                <FormField
                    control={form.control}
                    name="notes"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel className="text-sm font-medium text-muted-foreground">Notas para el atleta (opcional)</FormLabel>
                            <FormControl>
                                <Textarea
                                    placeholder="Ej: Recuerda hidratarte bien antes de salir."
                                    className="min-h-20 resize-none"
                                    {...field}
                                />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <section aria-label="Así lo verá cuando guardes" className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Así lo verá cuando guardes</p>
                    {preview ? (
                        <CardioPlanView view={preview} variant="compact" />
                    ) : (
                        <p className="rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground">
                            {selectedMode === 'structured' ? 'Añade bloques o completa los que hay para ver cómo le llegará.' : 'Escribe el entrenamiento para ver cómo le llegará.'}
                        </p>
                    )}
                </section>

                <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                    {onCancel && (
                        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy} className="w-full sm:w-auto">
                            Cancelar
                        </Button>
                    )}
                    <Button type="submit" disabled={busy} className="w-full sm:w-auto">
                        {busy ? 'Guardando...' : 'Guardar sesión'}
                    </Button>
                </div>
                {form.formState.errors.mode?.message && <p role="alert" className="text-sm text-destructive">{form.formState.errors.mode.message}</p>}
            </form>
        </Form>
    )
}

function StructuredBlockCard({
    block,
    index,
    totalBlocks,
    isSwim,
    onUpdate,
    onRemove,
    onMove,
}: {
    block: CardioBlock
    index: number
    totalBlocks: number
    isSwim: boolean
    onUpdate: (id: string, patch: Partial<CardioBlock>) => void
    onRemove: (id: string) => void
    onMove: (id: string, direction: -1 | 1) => void
}) {
    const { attributes, listeners, setNodeRef: setDraggableRef, transform, isDragging } = useDraggable({ id: block.id })
    const { setNodeRef: setDroppableRef, isOver } = useDroppable({ id: block.id })
    const tone = blockTone(block.type)
    const Icon = tone.icon

    const setRefs = (node: HTMLDivElement | null) => {
        setDraggableRef(node)
        setDroppableRef(node)
    }

    return (
        <div
            ref={setRefs}
            role="group"
            aria-label={`${index + 1}. ${block.label || blockTypeLabel(block.type)}`}
            style={{ transform: CSS.Translate.toString(transform) }}
            className={cn(
                'rounded-lg border p-4 shadow-sm transition-all',
                tone.card,
                isDragging && 'z-10 opacity-60 shadow-lg',
                isOver && !isDragging && 'ring-2 ring-primary/30'
            )}
        >
            <div className="mb-3 flex items-start gap-3">
                <button
                    type="button"
                    className={cn(
                        'mt-0.5 flex h-10 w-10 shrink-0 cursor-grab items-center justify-center rounded-md active:cursor-grabbing',
                        tone.handle
                    )}
                    aria-label="Arrastrar bloque"
                    {...listeners}
                    {...attributes}
                >
                    <GripVertical className="h-5 w-5" />
                </button>

                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <p className="min-w-0 truncate text-sm font-semibold">
                            {index + 1}. {block.label || blockTypeLabel(block.type)}
                        </p>
                        <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold', tone.badge)}>
                            <Icon className="h-3 w-3" />
                            {blockTypeLabel(block.type)}
                        </span>
                    </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => onMove(block.id, -1)}
                        disabled={index === 0}
                        className="h-10 w-10 text-muted-foreground"
                        aria-label="Subir bloque"
                    >
                        <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => onMove(block.id, 1)}
                        disabled={index === totalBlocks - 1}
                        className="h-10 w-10 text-muted-foreground"
                        aria-label="Bajar bloque"
                    >
                        <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => onRemove(block.id)}
                        className="h-10 w-10 text-muted-foreground hover:text-destructive"
                        aria-label="Eliminar bloque"
                    >
                        <Trash2 className="h-4 w-4" />
                    </Button>
                </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <LabeledInput
                    label="Nombre"
                    value={block.label || ''}
                    placeholder={blockTypeLabel(block.type)}
                    onChange={(value) => onUpdate(block.id, { label: value })}
                />
                {block.type === 'intervals' ? (
                    <>
                        <LabeledInput
                            label="Repeticiones"
                            type="number"
                            step="1"
                            value={toInputValue(block.sets)}
                            placeholder="3"
                            onChange={(value) => onUpdate(block.id, { sets: parseNumericInput(value) })}
                        />
                        <LabeledInput
                            label={`Distancia por repetición (${isSwim ? 'm' : 'km'})`}
                            type="number"
                            step={isSwim ? '1' : '0.001'}
                            value={toInputValue(isSwim && block.workDistance != null ? Math.round(block.workDistance * 1000) : block.workDistance)}
                            placeholder={isSwim ? '200' : '1'}
                            onChange={(value) => { const distance = parseNumericInput(value); onUpdate(block.id, { workDistance: isSwim && distance != null ? distance / 1000 : distance }) }}
                        />
                        <LabeledInput
                            label="Duración por repetición (min)"
                            type="number"
                            value={toInputValue(block.workDuration)}
                            placeholder="Opcional"
                            onChange={(value) => onUpdate(block.id, { workDuration: parseNumericInput(value) })}
                        />
                        <LabeledInput
                            label={isSwim ? 'Ritmo de trabajo (/100 m)' : 'Ritmo/objetivo trabajo'}
                            value={block.workTargetPace || ''}
                            placeholder={isSwim ? 'Ej: 2:10/100 m' : 'Ej: 4:15/km'}
                            onChange={(value) => onUpdate(block.id, { workTargetPace: value })}
                        />
                        <LabeledInput
                            label="Tiempo por recuperación (min)"
                            type="number"
                            value={toInputValue(block.restDuration)}
                            placeholder="2"
                            onChange={(value) => onUpdate(block.id, { restDuration: parseNumericInput(value) })}
                        />
                        <LabeledInput
                            label={`Distancia por recuperación (${isSwim ? 'm' : 'km'})`}
                            type="number"
                            step={isSwim ? '1' : '0.001'}
                            value={toInputValue(isSwim && block.restDistance != null ? Math.round(block.restDistance * 1000) : block.restDistance)}
                            placeholder="Opcional"
                            onChange={(value) => { const distance = parseNumericInput(value); onUpdate(block.id, { restDistance: isSwim && distance != null ? distance / 1000 : distance, ...(distance ? { restType: 'active' } : {}) }) }}
                        />
                    </>
                ) : (
                    <>
                        <LabeledInput
                            label={`Distancia (${isSwim ? 'm' : 'km'})`}
                            type="number"
                            step={isSwim ? '1' : '0.001'}
                            value={toInputValue(isSwim && block.distance != null ? Math.round(block.distance * 1000) : block.distance)}
                            placeholder="Opcional"
                            onChange={(value) => { const distance = parseNumericInput(value); onUpdate(block.id, { distance: isSwim && distance != null ? distance / 1000 : distance }) }}
                        />
                        <LabeledInput
                            label="Duración (min)"
                            type="number"
                            value={toInputValue(block.duration)}
                            placeholder={block.type === 'continuous' ? '20' : '10'}
                            onChange={(value) => onUpdate(block.id, { duration: parseNumericInput(value) })}
                        />
                        <LabeledInput
                            label={isSwim ? 'Ritmo/objetivo (/100 m)' : 'Ritmo/objetivo'}
                            value={block.targetPace || ''}
                            placeholder="Ej: suave, Z2, 5:30/km"
                            onChange={(value) => onUpdate(block.id, { targetPace: value })}
                        />
                        <LabeledInput
                            label="FC objetivo"
                            value={block.targetHR || ''}
                            placeholder="Ej: 140-150 ppm"
                            onChange={(value) => onUpdate(block.id, { targetHR: value })}
                        />
                    </>
                )}
            </div>
            {block.type === 'intervals' && (
                <div className="mt-3 space-y-3 rounded-lg bg-background/60 p-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                        <label className="block min-w-0 space-y-1">
                            <span className="text-xs font-medium text-muted-foreground">Tipo de recuperación</span>
                            <select aria-label="Tipo de recuperación" className="h-11 w-full rounded-md border bg-background px-3 text-sm" value={block.restType ?? (block.restDistance ? 'active' : '')} onChange={event => onUpdate(block.id, event.target.value === 'passive'
                                ? { restType: 'passive', restDistance: undefined, restTargetPace: undefined } : { restType: 'active' })}>
                                <option value="" disabled>Elige activa o parada</option>
                                <option value="passive">Parado / sin desplazamiento</option>
                                <option value="active">Activa / con desplazamiento</option>
                            </select>
                        </label>
                        {block.restType === 'active' && <LabeledInput label={isSwim ? 'Ritmo de recuperación (/100 m)' : 'Ritmo de recuperación (min/km)'} value={block.restTargetPace || ''} placeholder={isSwim ? '2:30/100 m' : '6:00/km'} onChange={value => onUpdate(block.id, { restTargetPace: value })} />}
                        <LabeledInput label="FC objetivo de trabajo" value={block.workTargetHR || ''} placeholder="Ej: 150-160 ppm" onChange={value => onUpdate(block.id, { workTargetHR: value })} />
                    </div>
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                        <input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" checked={block.restAfterLastRep === true} onChange={event => onUpdate(block.id, { restAfterLastRep: event.target.checked })} />
                        Incluir recuperación tras la última repetición
                    </label>
                    <p className="text-xs text-muted-foreground">{block.sets ?? 0} repeticiones · {cardioRecoveryCount(block)} recuperaciones</p>
                </div>
            )}
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <LabeledInput
                    label="RPE objetivo (opcional)"
                    value={(block.type === 'intervals' ? block.workTargetRpe : block.targetRpe) || ''}
                    placeholder="Ej: 4-5"
                    onChange={(value) => onUpdate(block.id, block.type === 'intervals' ? { workTargetRpe: value } : { targetRpe: value })}
                />
                <label className="block min-w-0 space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-muted-foreground">Descripción del bloque</span>
                    <Textarea
                        value={block.description || ''}
                        onChange={(event) => onUpdate(block.id, { description: event.target.value })}
                        placeholder="Qué debe hacer el atleta en este bloque"
                        className="min-h-20 resize-y"
                    />
                </label>
            </div>
        </div>
    )
}

function LabeledInput({
    label,
    value,
    onChange,
    placeholder,
    type = 'text',
    step,
}: {
    label: string
    value: string | number
    onChange: (value: string) => void
    placeholder?: string
    type?: string
    step?: string
}) {
    return (
        <label className="block min-w-0 space-y-1">
            <span className="text-xs font-medium text-muted-foreground">{label}</span>
            <Input
                type={type}
                step={step ?? (type === 'number' ? 'any' : undefined)}
                min={type === 'number' ? '0' : undefined}
                value={value}
                placeholder={placeholder}
                onChange={(event) => onChange(event.target.value)}
            />
        </label>
    )
}
