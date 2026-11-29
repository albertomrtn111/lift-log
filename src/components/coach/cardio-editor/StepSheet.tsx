'use client'

import { useId, useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ArrowDown, ArrowUp, Copy, LogOut, Plus, Repeat, Trash2, X } from 'lucide-react'
import type { CardioStep, CardioTarget } from '@/types/cardio-plan'
import { cn } from '@/lib/utils'
import { activeStepLabel } from './editor-state'
import { Chip, FieldErrors, SmallLabel, inputClass, linkButtonClass, textareaClass, useEditorEnv } from './editor-ui'
import { DurationInput } from './DurationInput'
import { TargetsEditor } from './TargetInput'
import { StationExercise, StationLoad } from './StationFields'

// Campos de un paso. En escritorio se abren dentro de la fila; en móvil, en
// una hoja con «Listo» siempre visible (diseño §1.1).

export interface StepPlace {
    sectionKind: string
    inRepeat: boolean
    canWrap: boolean
    canUp: boolean
    canDown: boolean
}

const STROKES: Array<[string, string]> = [['free', 'Crol'], ['back', 'Espalda'], ['breast', 'Braza'], ['fly', 'Mariposa'], ['im', 'Estilos'], ['choice', 'Libre elección']]
const EQUIPMENT: Array<[string, string]> = [['pull_buoy', 'Pull buoy'], ['paddles', 'Palas'], ['fins', 'Aletas'], ['snorkel', 'Tubo'], ['kickboard', 'Tabla']]

export function stepSheetTitle(place: Pick<StepPlace, 'sectionKind' | 'inRepeat'>, step: CardioStep) {
    if (step.type === 'station') return 'Estación'
    if (place.inRepeat) return 'Paso de la repetición'
    if (place.sectionKind === 'warmup') return 'Paso del calentamiento'
    if (place.sectionKind === 'cooldown') return 'Paso de la vuelta a la calma'
    return 'Paso'
}

export function StepFields({ step, place, errors, errorId, onDone }: {
    step: CardioStep
    place: StepPlace
    errors?: string[]
    errorId: string
    onDone?: () => void
}) {
    const { dispatch, sport, context } = useEditorEnv()
    const id = useId()
    const [showNote, setShowNote] = useState(Boolean(step.notes))
    const patch = (value: Record<string, unknown>) => dispatch({ type: 'update', id: step.id, patch: value })
    const types: Array<[CardioStep['type'], string]> = [
        ['active', activeStepLabel(sport)],
        ['recovery', 'Recuperar'],
        ['rest', 'Descanso parado'],
        ...(sport === 'hybrid' || step.type === 'station' ? [['station', 'Estación'] as [CardioStep['type'], string]] : []),
        ['other', 'Otro'],
    ]
    const describedBy = errors?.length ? errorId : undefined
    const swim = sport === 'swim' && step.type !== 'station'
    const equipment = step.swim?.equipment ?? []
    const setSwim = (value: Record<string, unknown>) => {
        const next = { ...(step.swim ?? {}), ...value } as Record<string, unknown>
        for (const key of Object.keys(next)) if (next[key] === undefined || next[key] === '' || (Array.isArray(next[key]) && !(next[key] as unknown[]).length)) delete next[key]
        patch({ swim: Object.keys(next).length ? next : undefined })
    }

    return (
        <div className="space-y-4">
            <FieldErrors id={errorId} messages={errors} />
            <div className="space-y-2">
                <SmallLabel>Tipo</SmallLabel>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de paso">
                    {types.map(([type, label]) => (
                        <Chip key={type} selected={step.type === type} onClick={() => patch({ type })}>{label}</Chip>
                    ))}
                </div>
            </div>

            {step.type === 'station' && <StationExercise step={step} onPatch={patch} describedBy={describedBy} />}

            <DurationInput
                duration={step.duration ?? { type: 'open' }}
                stepType={step.type}
                sport={sport}
                invalid={Boolean(errors?.length)}
                describedBy={describedBy}
                onChange={duration => patch({ duration })}
            />

            {step.type === 'station' && <StationLoad step={step} onPatch={patch} />}

            {(step.type !== 'rest' || Boolean(step.targets?.length)) && (
                <TargetsEditor
                    targets={(step.targets ?? []) as CardioTarget[]}
                    sport={sport}
                    context={context}
                    describedBy={describedBy}
                    onChange={targets => patch({ targets })}
                />
            )}

            {swim && (
                <div className="space-y-3">
                    <div className="space-y-2">
                        <SmallLabel>Estilo</SmallLabel>
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Estilo">
                            {STROKES.map(([key, label]) => (
                                <Chip key={key} selected={step.swim?.stroke === key} onClick={() => setSwim({ stroke: step.swim?.stroke === key ? undefined : key })}>{label}</Chip>
                            ))}
                        </div>
                    </div>
                    <div className="space-y-2">
                        <SmallLabel>Material</SmallLabel>
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Material">
                            {EQUIPMENT.map(([key, label]) => (
                                <Chip
                                    key={key}
                                    selected={equipment.includes(key)}
                                    onClick={() => setSwim({ equipment: equipment.includes(key) ? equipment.filter(item => item !== key) : [...equipment, key] })}
                                >
                                    {label}
                                </Chip>
                            ))}
                        </div>
                    </div>
                    <div className="space-y-1.5">
                        <SmallLabel htmlFor={`${id}-drill`}>Ejercicio técnico</SmallLabel>
                        <input id={`${id}-drill`} className={inputClass} value={step.swim?.drill ?? ''} placeholder="puños cerrados" onChange={event => setSwim({ drill: event.target.value })} />
                    </div>
                </div>
            )}

            {step.type !== 'station' && (
                <div className="space-y-1.5">
                    <SmallLabel htmlFor={`${id}-label`}>{step.type === 'other' ? 'Qué es' : 'Nombre del paso (opcional)'}</SmallLabel>
                    <input
                        id={`${id}-label`}
                        className={inputClass}
                        value={step.label ?? ''}
                        placeholder={step.type === 'other' ? 'Movilidad, técnica de carrera…' : step.type === 'rest' ? 'Entre series' : 'Rectas'}
                        aria-describedby={describedBy}
                        onChange={event => patch({ label: event.target.value || undefined })}
                    />
                </div>
            )}

            {showNote ? (
                <div className="space-y-1.5">
                    <SmallLabel htmlFor={`${id}-notes`}>Nota del paso</SmallLabel>
                    <textarea
                        id={`${id}-notes`}
                        className={textareaClass}
                        value={step.notes ?? ''}
                        maxLength={800}
                        placeholder="Se ve debajo de las cifras, en gris."
                        onChange={event => patch({ notes: event.target.value || undefined })}
                    />
                </div>
            ) : (
                <button type="button" className={linkButtonClass} onClick={() => setShowNote(true)}>
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    Nota del paso
                </button>
            )}

            <StepActions id={step.id} place={place} onDone={onDone} />
        </div>
    )
}

const actionClass = 'inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] font-medium hover:bg-secondary disabled:opacity-40 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function StepActions({ id, place, onDone, repeat = false }: { id: string; place: StepPlace; onDone?: () => void; repeat?: boolean }) {
    const { dispatch } = useEditorEnv()
    const act = (type: string, extra: Record<string, unknown> = {}, close = false) => {
        dispatch({ type, id, ...extra })
        if (close) onDone?.()
    }
    return (
        <div className="flex flex-wrap gap-2 border-t border-border/70 pt-3">
            <button type="button" className={actionClass} onClick={() => act('duplicate', {}, true)}><Copy className="h-3.5 w-3.5" aria-hidden />Duplicar</button>
            {place.canWrap && <button type="button" className={actionClass} onClick={() => act('wrap', {}, true)}><Repeat className="h-3.5 w-3.5" aria-hidden />Meter en repetición</button>}
            {(place.inRepeat || repeat) && (
                <button type="button" className={actionClass} onClick={() => act('unwrap', {}, true)}>
                    <LogOut className="h-3.5 w-3.5" aria-hidden />{repeat ? 'Deshacer repetición' : 'Sacar de la repetición'}
                </button>
            )}
            <button type="button" className={actionClass} disabled={!place.canUp} onClick={() => act('move', { delta: -1 })} aria-label="Subir"><ArrowUp className="h-3.5 w-3.5" aria-hidden />Subir</button>
            <button type="button" className={actionClass} disabled={!place.canDown} onClick={() => act('move', { delta: 1 })} aria-label="Bajar"><ArrowDown className="h-3.5 w-3.5" aria-hidden />Bajar</button>
            <button type="button" className={cn(actionClass, 'text-destructive')} onClick={() => act('remove', {}, true)}><Trash2 className="h-3.5 w-3.5" aria-hidden />Eliminar</button>
        </div>
    )
}

/** Hoja de edición de un paso en el móvil. */
export function StepSheet({ step, place, errors, errorId, onClose }: {
    step: CardioStep | null
    place: StepPlace | null
    errors?: string[]
    errorId: string
    onClose: () => void
}) {
    const open = Boolean(step && place)
    return (
        <DialogPrimitive.Root open={open} onOpenChange={value => { if (!value) onClose() }}>
            <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-slate-950/45 data-[state=open]:animate-in data-[state=open]:fade-in-0 dark:bg-black/70" />
                <DialogPrimitive.Content
                    aria-describedby={undefined}
                    className="fixed inset-x-0 bottom-0 z-[60] flex max-h-[92dvh] flex-col rounded-t-2xl border-t border-border bg-background text-foreground shadow-2xl data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom"
                >
                    {step && place && (
                        <>
                            <div className="flex shrink-0 items-center justify-between border-b border-border/70 px-4 py-3">
                                <DialogPrimitive.Title className="text-base font-semibold">{stepSheetTitle(place, step)}</DialogPrimitive.Title>
                                <DialogPrimitive.Close className="inline-flex h-11 w-11 lg:h-10 lg:w-10 items-center justify-center rounded-full hover:bg-secondary" aria-label="Cerrar">
                                    <X className="h-4 w-4" aria-hidden />
                                </DialogPrimitive.Close>
                            </div>
                            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
                                <StepFields step={step} place={place} errors={errors} errorId={errorId} onDone={onClose} />
                            </div>
                            <div className="shrink-0 border-t border-border/70 bg-background px-4 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] pt-3">
                                <button
                                    type="button"
                                    onClick={onClose}
                                    className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-[hsl(var(--primary-fill,var(--primary)))] text-sm font-semibold text-white"
                                >
                                    Listo
                                </button>
                            </div>
                        </>
                    )}
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    )
}
