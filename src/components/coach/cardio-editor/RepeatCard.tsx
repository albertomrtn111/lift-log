'use client'

import { memo, useId, useState } from 'react'
import { MoreHorizontal, Repeat2 } from 'lucide-react'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { formatClock, formatDuration, parseDecimal } from '@/lib/cardio/plan-format'
import { repeatFooter } from '@/lib/cardio/session-view'
import type { CardioRepeat } from '@/types/cardio-plan'
import { cn } from '@/lib/utils'
import { AddPill, Chip, FieldErrors, clockInputProps, inputClass, textareaClass, useEditorEnv, useFieldText } from './editor-ui'
import { parseTimeInput } from './DurationInput'
import { ItemList } from './StepList'

// Repetición: «Repetir [3] veces», «Sin recuperación tras la última», «salida
// cada» en natación, y en híbrido los formatos EMOM, AMRAP y por tiempo. Lleva
// sus pasos dentro y, en el primer nivel, otra repetición.

export interface RepeatCardProps {
    repeat: CardioRepeat
    sectionKind: string
    depth: number
    index: number
    length: number
    canWrap: boolean
    expandedId: string | null
    errors?: string[]
    errorsById: Map<string, string[]>
}

const FORMATS: Array<[NonNullable<CardioRepeat['format']>, string]> = [['rounds', 'Rondas'], ['emom', 'EMOM'], ['amrap', 'AMRAP'], ['for_time', 'Por tiempo']]

function ClockInput({ label, value, onChange, placeholder, hiddenLabel = false }: { label: string; value?: number; onChange: (value: number | undefined) => void; placeholder: string; hiddenLabel?: boolean }) {
    const id = useId()
    const field = useFieldText<number | undefined>(value, current => (current ? formatClock(current) : ''), text => parseTimeInput(text, false) ?? undefined)
    return (
        <span className="inline-flex items-center gap-1.5">
            <label htmlFor={id} className={hiddenLabel ? 'sr-only' : 'text-sm text-muted-foreground'}>{label}</label>
            <input
                id={id}
                {...clockInputProps}
                className={cn(inputClass, 'w-20')}
                value={field.text}
                placeholder={placeholder}
                onChange={event => { field.setText(event.target.value); onChange(parseTimeInput(event.target.value, false) ?? undefined) }}
                onBlur={field.onBlur}
            />
        </span>
    )
}

function TimesInput({ value, onChange, describedBy, label }: { value?: number; onChange: (value: number | undefined) => void; describedBy?: string; label: string }) {
    const field = useFieldText<number | undefined>(value, current => (current === undefined ? '' : String(current)), text => parseDecimal(text) ?? undefined)
    return (
        <input
            inputMode="numeric"
            autoComplete="off"
            aria-label={label}
            aria-describedby={describedBy}
            className={cn(inputClass, 'h-10 w-14 text-center text-[15px] font-bold lg:h-9')}
            value={field.text}
            onChange={event => { field.setText(event.target.value); onChange(parseDecimal(event.target.value) ?? undefined) }}
            onBlur={field.onBlur}
        />
    )
}

function RepeatCardBase({ repeat, sectionKind, depth, index, length, canWrap, expandedId, errors, errorsById }: RepeatCardProps) {
    const { dispatch, sport, domId } = useEditorEnv()
    const [showNote, setShowNote] = useState(Boolean(repeat.notes))
    const [showTitle, setShowTitle] = useState(Boolean(repeat.title))
    const format = repeat.format ?? 'rounds'
    const nodeId = domId(repeat.id)
    const errorId = `${nodeId}-error`
    const patch = (value: Record<string, unknown>) => dispatch({ type: 'update', id: repeat.id, patch: value })
    const footer = repeatFooter(repeat)
    const last = repeat.items[repeat.items.length - 1]
    const endsInRecovery = Boolean(last && last.type !== 'repeat' && (last.type === 'recovery' || last.type === 'rest'))
    const nested = repeat.items.some(item => item.type === 'repeat')
    const canNest = depth === 0 && format !== 'emom' && format !== 'amrap'
    const roundScope = format === 'emom' && repeat.interval_scope === 'round'
    const windowText = repeat.interval_s === 60 ? 'minuto' : repeat.interval_s ? formatClock(repeat.interval_s) : 'tramo'
    const hasError = Boolean(errors?.length)
    const emomTotal = format === 'emom' && repeat.times && repeat.interval_s
        ? (repeat.interval_scope === 'round' ? repeat.times : repeat.times * Math.max(1, repeat.items.length)) * repeat.interval_s
        : null

    const changeFormat = (next: NonNullable<CardioRepeat['format']>) => {
        if (next === format) return
        if (next === 'emom') patch({ format: next, interval_s: repeat.interval_s ?? 60, interval_scope: 'step', times: repeat.times ?? 6, time_cap_s: undefined, skip_last_recovery: false })
        else if (next === 'amrap') patch({ format: next, time_cap_s: repeat.time_cap_s ?? 1200, interval_s: undefined, interval_scope: undefined, times: undefined, skip_last_recovery: false })
        else if (next === 'for_time') patch({ format: next, times: repeat.times ?? 3, interval_s: undefined, interval_scope: undefined })
        else patch({ format: next, times: repeat.times ?? 3, time_cap_s: undefined, interval_scope: undefined })
    }

    return (
        <li
            id={nodeId}
            tabIndex={-1}
            className={cn(
                'rounded-2xl border p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring lg:p-3.5',
                depth > 0 ? 'bg-background' : 'bg-[hsl(var(--primary-fill,var(--primary))/0.035)] dark:bg-secondary/40',
                hasError ? 'border-destructive/60' : 'border-[hsl(var(--primary-fill,var(--primary))/0.22)] dark:border-border',
            )}
            aria-label={`Repetición ${index + 1}`}
        >
            <div className="flex flex-wrap items-center gap-2">
                {sport === 'hybrid' && (
                    <div className="flex w-full flex-wrap gap-1" role="group" aria-label="Formato">
                        {FORMATS.map(([key, label]) => {
                            // En un EMOM o un AMRAP no caben repeticiones dentro
                            const blocked = nested && (key === 'emom' || key === 'amrap') && format !== key
                            return (
                                <Chip key={key} selected={format === key} disabled={blocked} onClick={() => changeFormat(key)}>
                                    {label}
                                </Chip>
                            )
                        })}
                        {nested && format !== 'emom' && format !== 'amrap' && (
                            <p className="w-full text-[12px] text-muted-foreground">EMOM y AMRAP no admiten una repetición dentro.</p>
                        )}
                    </div>
                )}
                {format === 'amrap' ? (
                    <>
                        <span className="text-sm font-semibold">AMRAP · máximo de rondas en</span>
                        <ClockInput label="Tiempo del AMRAP" hiddenLabel value={repeat.time_cap_s} placeholder="20:00" onChange={value => patch({ time_cap_s: value })} />
                    </>
                ) : (
                    <>
                        <span aria-hidden className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[hsl(var(--primary-fill,var(--primary)))] text-white">
                            <Repeat2 className="h-4 w-4" />
                        </span>
                        <span className="text-sm font-semibold">{format === 'emom' ? 'EMOM ·' : 'Repetir'}</span>
                        <TimesInput label="Veces" value={repeat.times} describedBy={hasError ? errorId : undefined} onChange={value => patch({ times: value })} />
                        <span className="text-sm font-semibold">{format === 'emom' ? 'rondas' : format === 'for_time' ? 'rondas por tiempo' : nested ? 'series' : 'veces'}</span>
                    </>
                )}
                <div className="ml-auto">
                    <DropdownMenu>
                        <DropdownMenuTrigger
                            className="inline-flex h-11 w-11 lg:h-10 lg:w-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            aria-label="Más acciones de la repetición"
                        >
                            <MoreHorizontal className="h-4 w-4" aria-hidden />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-56">
                            {!showTitle && <DropdownMenuItem onSelect={() => setShowTitle(true)}>Ponerle nombre</DropdownMenuItem>}
                            <DropdownMenuItem onSelect={() => dispatch({ type: 'duplicate', id: repeat.id })}>Duplicar</DropdownMenuItem>
                            {canWrap && <DropdownMenuItem onSelect={() => dispatch({ type: 'wrap', id: repeat.id })}>Meter en otra repetición</DropdownMenuItem>}
                            <DropdownMenuItem disabled={index === 0} onSelect={() => dispatch({ type: 'move', id: repeat.id, delta: -1 })}>Subir</DropdownMenuItem>
                            <DropdownMenuItem disabled={index >= length - 1} onSelect={() => dispatch({ type: 'move', id: repeat.id, delta: 1 })}>Bajar</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => dispatch({ type: 'unwrap', id: repeat.id })}>Deshacer repetición</DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => dispatch({ type: 'remove', id: repeat.id })}>Eliminar</DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
                {format === 'emom' && (
                    <>
                        <ClockInput label="cada" value={repeat.interval_s} placeholder="1:00" onChange={value => patch({ interval_s: value })} />
                        {emomTotal ? <span className="text-sm text-muted-foreground">= {formatDuration(emomTotal)}</span> : null}
                        <div className="flex w-full flex-wrap gap-1" role="group" aria-label="Cómo se reparte cada ronda">
                            <Chip selected={!roundScope} onClick={() => patch({ interval_scope: 'step' })}>Un ejercicio por minuto, alternando</Chip>
                            <Chip selected={roundScope} onClick={() => patch({ interval_scope: 'round' })}>Todos dentro del mismo minuto</Chip>
                        </div>
                        <p className="w-full text-[12px] text-muted-foreground">
                            {roundScope
                                ? `Cada ${windowText} se hacen todos los ejercicios y se descansa lo que sobre.`
                                : `Cada ${windowText} toca el siguiente ejercicio; al acabar la lista se vuelve a empezar.`}
                        </p>
                    </>
                )}
                {format === 'for_time' && <ClockInput label="límite (opcional)" value={repeat.time_cap_s} placeholder="25:00" onChange={value => patch({ time_cap_s: value })} />}
                {format === 'rounds' && (sport === 'swim' || sport === 'other' || sport === 'hybrid') && (
                    <ClockInput label="Salida cada (opcional)" value={repeat.interval_s} placeholder="1:45" onChange={value => patch({ interval_s: value })} />
                )}
                {(format === 'rounds' || format === 'for_time') && endsInRecovery && (
                    <label className="inline-flex min-h-9 items-center gap-2 text-sm">
                        <input
                            type="checkbox"
                            className="h-4 w-4 accent-[hsl(var(--primary-fill,var(--primary)))]"
                            checked={repeat.skip_last_recovery}
                            onChange={event => patch({ skip_last_recovery: event.target.checked })}
                        />
                        {last?.type === 'rest' ? 'Sin descanso tras la última' : 'Sin recuperación tras la última'}
                    </label>
                )}
            </div>

            <FieldErrors id={errorId} messages={errors} />

            <ItemList
                items={repeat.items}
                ownerId={repeat.id}
                sectionKind={sectionKind}
                depth={depth + 1}
                expandedId={expandedId}
                errorsById={errorsById}
                parentFormat={format}
                emomInterval={format === 'emom' && !roundScope ? repeat.interval_s ?? null : null}
            />

            {footer && !endsInRecovery && <p className="mt-2 text-[12.5px] text-muted-foreground">{footer}</p>}

            {showTitle && (
                <input
                    className={cn(inputClass, 'mt-3')}
                    value={repeat.title ?? ''}
                    placeholder="Nombre de la repetición: Serie A"
                    aria-label="Nombre de la repetición"
                    onChange={event => patch({ title: event.target.value || undefined })}
                />
            )}
            {showNote ? (
                <div className="mt-3 grid gap-2">
                    <textarea
                        className={cn(textareaClass, "min-h-[60px]")}
                        value={repeat.notes ?? ''}
                        maxLength={800}
                        placeholder="Nota de la repetición (se ve debajo, en gris)"
                        aria-label="Nota de la repetición"
                        onChange={event => patch({ notes: event.target.value || undefined })}
                    />
                </div>
            ) : null}

            <div className="mt-3 flex flex-wrap gap-2">
                <AddPill onClick={() => dispatch({ type: 'addStep', ownerId: repeat.id, stepType: sport === 'hybrid' ? 'station' : 'active' })}>Paso dentro</AddPill>
                {canNest && <AddPill onClick={() => dispatch({ type: 'addRepeat', ownerId: repeat.id })}>Repetición dentro</AddPill>}
                {!showNote && <AddPill onClick={() => setShowNote(true)}>Nota</AddPill>}
            </div>
        </li>
    )
}

export const RepeatCard = memo(RepeatCardBase)
