'use client'

import { memo, type KeyboardEvent } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { stepIntensity, stepTexts } from '@/lib/cardio/session-view'
import type { CardioStep } from '@/types/cardio-plan'
import { cn } from '@/lib/utils'
import { intensityClass, useEditorEnv } from './editor-ui'
import { StepFields, type StepPlace } from './StepSheet'

// Fila de un paso: barra de color de su intensidad y las mismas palabras que
// verá el atleta. En móvil abre la hoja; en escritorio se abre en su sitio.
// Memorizada: solo se vuelve a pintar si cambia su paso, su sitio o su error.

export interface StepRowProps {
    step: CardioStep
    sectionKind: string
    inRepeat: boolean
    index: number
    length: number
    canWrap: boolean
    expanded: boolean
    errors?: string[]
    /** Marca delante del paso («Min 1» en un EMOM alternando). */
    prefix?: string
}

const MISSING: Record<string, string> = { distance: 'Falta la distancia', time: 'Falta el tiempo', reps: 'Faltan las repeticiones', calories: 'Faltan las calorías', hr_below: 'Falta el pulso' }

export function stepRowLabel(step: CardioStep, sport: string, context: Parameters<typeof stepTexts>[1]['context']) {
    try {
        const duration = step.duration
        const texts = stepTexts(step, { sport, context })
        // Mientras falta la cifra, la fila lo dice en vez de enseñar «0 m»
        if (duration && duration.type !== 'open' && !(typeof duration.value === 'number' && duration.value > 0)) {
            return { ...texts, main: MISSING[duration.type] ?? 'Falta cuánto dura' }
        }
        // Estación sin ejercicio todavía: la fila lo dice delante de la cantidad
        if (step.type === 'station' && !step.exercise?.name?.trim() && !step.label) {
            return { ...texts, main: `Falta el ejercicio · ${texts.main}` }
        }
        return texts
    } catch {
        return { label: step.label ?? null, main: 'Paso sin completar', targets: [] as string[] }
    }
}

function StepRowBase({ step, sectionKind, inRepeat, index, length, canWrap, expanded, errors, prefix }: StepRowProps) {
    const { dispatch, sport, soft, context, desktop, openStep, domId } = useEditorEnv()
    const texts = stepRowLabel(step, sport, context)
    const intensity = stepIntensity(step, { sport, context, soft, sectionKind, inRepeat })
    const place: StepPlace = { sectionKind, inRepeat, canWrap, canUp: index > 0, canDown: index < length - 1 }
    const nodeId = domId(step.id)
    const errorId = `${nodeId}-error`
    const hasError = Boolean(errors?.length)
    const main = texts.label && /^(Descanso|Recupera)\b/.test(texts.main) ? texts.main.charAt(0).toLowerCase() + texts.main.slice(1) : texts.main

    const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
        if (!event.altKey) return
        if (event.key === 'ArrowUp' && place.canUp) { event.preventDefault(); dispatch({ type: 'move', id: step.id, delta: -1 }) }
        if (event.key === 'ArrowDown' && place.canDown) { event.preventDefault(); dispatch({ type: 'move', id: step.id, delta: 1 }) }
    }

    return (
        <li className={cn('rounded-xl', expanded && 'border border-border bg-card', hasError && !expanded && 'bg-destructive/5')}>
            <div className="flex items-stretch gap-2.5">
                <span aria-hidden className={cn('my-1.5 w-[3px] shrink-0 rounded-full', intensityClass(intensity.level, intensity.tone))} />
                <button
                    type="button"
                    id={nodeId}
                    onClick={() => openStep(expanded ? null : step.id)}
                    onKeyDown={onKeyDown}
                    aria-expanded={desktop ? expanded : undefined}
                    aria-haspopup={desktop ? undefined : 'dialog'}
                    data-invalid={hasError || undefined}
                    aria-describedby={hasError ? errorId : undefined}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg py-1.5 pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    title={desktop ? 'Alt + flechas para subir o bajar' : undefined}
                >
                    <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium tabular-nums">
                            {prefix && <span className="mr-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{prefix}</span>}
                            {texts.label && <span className="font-semibold">{texts.label}: </span>}
                            {main}
                        </span>
                        {texts.targets.map((target, position) => (
                            <span key={position} className="block text-[13px] tabular-nums text-foreground/80">{target}</span>
                        ))}
                        {step.notes && <span className="block whitespace-pre-line text-[13px] text-muted-foreground">{step.notes}</span>}
                        {hasError && !expanded && (
                            <span id={errorId} className="mt-0.5 block text-[13px] font-medium text-destructive">{errors!.join(' ')}</span>
                        )}
                    </span>
                    {desktop
                        ? <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-180')} aria-hidden />
                        : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
                </button>
            </div>
            {desktop && expanded && (
                <div className="border-t border-border/70 px-3 pb-3 pt-3">
                    <StepFields step={step} place={place} errors={errors} errorId={errorId} onDone={() => openStep(null)} />
                </div>
            )}
        </li>
    )
}

export const StepRow = memo(StepRowBase)
