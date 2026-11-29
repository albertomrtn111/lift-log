'use client'

import { cn } from '@/lib/utils'
import { useId, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { formatClock, formatDecimal, paceUnit, parseClockEntry, parseDecimal } from '@/lib/cardio/plan-format'
import { formatTarget } from '@/lib/cardio/plan-targets'
import { cardioSportDef } from '@/lib/cardio/taxonomy'
import type { CardioPlanContext, CardioTarget, CardioTargetType } from '@/types/cardio-plan'
import { Chip, SmallLabel, clockInputProps, inputClass, linkButtonClass, selectClass, useFieldText } from './editor-ui'

// Objetivos de un paso, con rango y según el deporte (diseño §1.1): ritmo,
// tiempo del tramo, pulso, zona, potencia, velocidad, cadencia, esfuerzo y
// texto libre de respaldo. Como mucho uno de cada tipo y cuatro en total.
// Debajo de cada objetivo se ve cómo lo leerá el atleta.

const TARGET_LABELS: Record<CardioTargetType, string> = {
    pace: 'Ritmo',
    time: 'Tiempo del tramo',
    hr: 'Pulso',
    zone: 'Zona',
    power: 'Potencia',
    speed: 'Velocidad',
    cadence: 'Cadencia',
    rpe: 'Esfuerzo',
    text: 'Texto',
}
const ZONE_METRICS: Record<string, string> = { hr: 'de pulso', pace: 'de ritmo', power: 'de potencia' }
const MAX_TARGETS = 4

type Value = number | string | undefined

function targetTypesFor(sport: string): CardioTargetType[] {
    const types = (cardioSportDef(sport)?.targetTypes ?? ['hr', 'zone', 'rpe', 'text']) as CardioTargetType[]
    return types.includes('text') ? types : [...types, 'text']
}

function newTarget(type: CardioTargetType, sport: string): CardioTarget {
    const def = cardioSportDef(sport)
    switch (type) {
        case 'pace': return { type, per_m: def?.pacePerMeters ?? 1000 }
        case 'zone': return { type, metric: def?.zoneMetrics?.[0] ?? 'hr', min: 2, max: 2 }
        case 'power': return { type, unit: 'w' }
        case 'rpe': return { type, min: 6, max: 7 }
        case 'text': return { type, text: '' }
        default: return { type }
    }
}

function clean(target: CardioTarget): CardioTarget {
    const next = { ...target } as Record<string, unknown>
    for (const key of Object.keys(next)) if (next[key] === undefined || next[key] === '') delete next[key]
    if (target.type === 'text') next.text = target.text ?? ''
    return next as CardioTarget
}

export function TargetsEditor({ targets, sport, context, onChange, describedBy }: {
    targets: CardioTarget[]
    sport: string
    context: CardioPlanContext | null
    onChange: (targets: CardioTarget[] | undefined) => void
    describedBy?: string
}) {
    const available = targetTypesFor(sport)
    const used = new Set(targets.map(target => target.type))
    const free = available.filter(type => !used.has(type))
    const update = (index: number, target: CardioTarget) => {
        const next = [...targets]
        next[index] = clean(target)
        onChange(next)
    }
    const remove = (index: number) => {
        const next = targets.filter((_, position) => position !== index)
        onChange(next.length ? next : undefined)
    }
    const add = () => {
        const type = free.find(option => option !== 'text') ?? free[0]
        if (type) onChange([...targets, newTarget(type, sport)])
    }
    return (
        <div className="space-y-2">
            <SmallLabel>Objetivo</SmallLabel>
            {targets.length === 0 && <p className="text-[13px] text-muted-foreground">Sin objetivo.</p>}
            {targets.map((target, index) => (
                <TargetRow
                    key={`${target.type}-${index}`}
                    target={target}
                    sport={sport}
                    context={context}
                    types={[target.type, ...free]}
                    onChange={next => update(index, next)}
                    onRemove={() => remove(index)}
                    describedBy={describedBy}
                />
            ))}
            {targets.length < MAX_TARGETS && free.length > 0 && (
                <button type="button" className={linkButtonClass} onClick={add}>
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    {targets.length ? 'Otro objetivo' : 'Añadir objetivo'}
                </button>
            )}
        </div>
    )
}

function TargetRow({ target, sport, context, types, onChange, onRemove, describedBy }: {
    target: CardioTarget
    sport: string
    context: CardioPlanContext | null
    types: CardioTargetType[]
    onChange: (target: CardioTarget) => void
    onRemove: () => void
    describedBy?: string
}) {
    const id = useId()
    const [showNote, setShowNote] = useState(Boolean(target.note))
    const def = cardioSportDef(sport)
    let preview = ''
    try {
        preview = formatTarget(target, { sport, context, style: 'full' })
    } catch {
        preview = ''
    }
    return (
        <div className="space-y-2 rounded-xl border border-border/80 p-2.5">
            <div className="flex items-center gap-2">
                <label htmlFor={`${id}-type`} className="sr-only">Tipo de objetivo</label>
                <select
                    id={`${id}-type`}
                    className={cn(selectClass, 'flex-1')}
                    value={target.type}
                    onChange={event => onChange(newTarget(event.target.value as CardioTargetType, sport))}
                >
                    {types.map(type => <option key={type} value={type}>{TARGET_LABELS[type]}</option>)}
                </select>
                <button
                    type="button"
                    onClick={onRemove}
                    className="inline-flex h-11 w-11 lg:h-10 lg:w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`Quitar objetivo de ${TARGET_LABELS[target.type].toLowerCase()}`}
                >
                    <X className="h-4 w-4" aria-hidden />
                </button>
            </div>

            {target.type === 'text' && (
                <input
                    className={inputClass}
                    value={target.text ?? ''}
                    placeholder="trote suave, ritmo de competición…"
                    aria-label="Objetivo en texto"
                    aria-describedby={describedBy}
                    onChange={event => onChange({ ...target, text: event.target.value })}
                />
            )}

            {target.type === 'zone' && (
                <div className="flex flex-wrap items-center gap-2">
                    {(def?.zoneMetrics?.length ?? 0) > 1 && (
                        <>
                            <label htmlFor={`${id}-metric`} className="sr-only">Zona de</label>
                            <select
                                id={`${id}-metric`}
                                className={selectClass}
                                value={target.metric ?? 'hr'}
                                onChange={event => onChange({ ...target, metric: event.target.value as CardioTarget['metric'] })}
                            >
                                {(def?.zoneMetrics ?? ['hr']).map(metric => <option key={metric} value={metric}>{ZONE_METRICS[metric]}</option>)}
                            </select>
                        </>
                    )}
                    <ZonePicker target={target} onChange={onChange} />
                </div>
            )}

            {['pace', 'time'].includes(target.type) && (
                <RangeFields
                    label={target.type === 'pace' ? 'Ritmo' : 'Tiempo'}
                    min={target.min}
                    max={target.max}
                    format={formatClockValue}
                    parse={parseClockValue}
                    placeholder={target.type === 'pace' ? (sport === 'swim' ? ['1:40', '1:45'] : ['4:24', '4:28']) : ['1:42', '1:44']}
                    unit={target.type === 'pace' ? paceUnit(target.per_m ?? def?.pacePerMeters ?? 1000) : 'm:ss'}
                    inputMode="clock"
                    describedBy={describedBy}
                    onChange={(min, max) => onChange({ ...target, min, max } as CardioTarget)}
                />
            )}

            {['hr', 'power', 'speed', 'cadence', 'rpe'].includes(target.type) && (
                <>
                    <RangeFields
                        label={TARGET_LABELS[target.type]}
                        min={target.min}
                        max={target.max}
                        format={formatNumberValue}
                        parse={parseNumberValue}
                        placeholder={PLACEHOLDERS[target.type]}
                        unit={target.type === 'hr' ? 'ppm' : target.type === 'speed' ? 'km/h' : target.type === 'cadence' ? def?.cadenceUnit ?? 'rpm' : target.type === 'rpe' ? 'de 10' : target.unit === 'pct_ftp' ? '% FTP' : 'W'}
                        inputMode="decimal"
                        describedBy={describedBy}
                        onChange={(min, max) => onChange({ ...target, min, max } as CardioTarget)}
                    />
                    {target.type === 'power' && (
                        <div className="flex gap-1" role="group" aria-label="Unidad de potencia">
                            <Chip selected={target.unit !== 'pct_ftp'} onClick={() => onChange({ ...target, unit: 'w' })}>W</Chip>
                            <Chip selected={target.unit === 'pct_ftp'} onClick={() => onChange({ ...target, unit: 'pct_ftp' })}>% FTP</Chip>
                        </div>
                    )}
                    {target.type === 'hr' && <p className="text-[12px] text-muted-foreground">Solo «hasta»: por debajo de. Solo «de»: por encima de.</p>}
                </>
            )}

            {target.type !== 'text' && (showNote ? (
                <input
                    className={inputClass}
                    value={target.note ?? ''}
                    placeholder="techo 168"
                    aria-label="Nota del objetivo"
                    onChange={event => onChange({ ...target, note: event.target.value })}
                />
            ) : (
                <button type="button" className={linkButtonClass} onClick={() => setShowNote(true)}>
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    Nota del objetivo
                </button>
            ))}

            {preview && <p className="text-[13px] text-muted-foreground">Lo verá así: <span className="text-foreground">{preview}</span></p>}
        </div>
    )
}

const PLACEHOLDERS: Partial<Record<CardioTargetType, [string, string]>> = {
    hr: ['150', '160'],
    power: ['230', '250'],
    speed: ['28', '30'],
    cadence: ['85', '90'],
    rpe: ['6', '7'],
}

function formatClockValue(value: Value) {
    if (value === undefined) return ''
    return typeof value === 'number' ? formatClock(value) : value
}
function parseClockValue(text: string): Value {
    if (!text.trim()) return undefined
    return parseClockEntry(text) ?? text
}
function formatNumberValue(value: Value) {
    if (value === undefined) return ''
    return typeof value === 'number' ? formatDecimal(value, 1) : value
}
function parseNumberValue(text: string): Value {
    if (!text.trim()) return undefined
    return parseDecimal(text) ?? text
}

function RangeFields({ label, min, max, format, parse, placeholder, unit, inputMode, onChange, describedBy }: {
    label: string
    min: Value
    max: Value
    format: (value: Value) => string
    parse: (text: string) => Value
    placeholder?: [string, string]
    unit: string
    /** «clock»: mm:ss (teclado de texto, que tiene «:»). */
    inputMode: 'clock' | 'decimal'
    onChange: (min: Value, max: Value) => void
    describedBy?: string
}) {
    const id = useId()
    const fieldProps = inputMode === 'clock' ? clockInputProps : { inputMode, autoComplete: 'off' } as const
    const low = useFieldText<Value>(min, format, parse)
    const high = useFieldText<Value>(max, format, parse)
    return (
        <div className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor={`${id}-min`} className="text-muted-foreground">de</label>
            <input
                id={`${id}-min`}
                className={cn(inputClass, 'w-20')}
                {...fieldProps}
                value={low.text}
                placeholder={placeholder?.[0]}
                aria-label={`${label}: desde`}
                aria-describedby={describedBy}
                onChange={event => { low.setText(event.target.value); onChange(parse(event.target.value), max) }}
                onBlur={low.onBlur}
            />
            <label htmlFor={`${id}-max`} className="text-muted-foreground">a</label>
            <input
                id={`${id}-max`}
                className={cn(inputClass, 'w-20')}
                {...fieldProps}
                value={high.text}
                placeholder={placeholder?.[1]}
                aria-label={`${label}: hasta`}
                aria-describedby={describedBy}
                onChange={event => { high.setText(event.target.value); onChange(min, parse(event.target.value)) }}
                onBlur={high.onBlur}
            />
            <span className="text-muted-foreground">{unit}</span>
        </div>
    )
}

function ZonePicker({ target, onChange }: { target: CardioTarget; onChange: (target: CardioTarget) => void }) {
    const top = target.metric === 'power' ? 6 : 5
    const zones = Array.from({ length: top }, (_, index) => index + 1)
    const min = typeof target.min === 'number' ? target.min : null
    const max = typeof target.max === 'number' ? target.max : min
    // Un toque elige una zona; un segundo toque en otra hace el rango.
    const pick = (zone: number) => {
        if (min === null || min !== max) return onChange({ ...target, min: zone, max: zone })
        if (zone === min) return onChange({ ...target, min: zone, max: zone })
        onChange({ ...target, min: Math.min(min, zone), max: Math.max(min, zone) })
    }
    return (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Zona (toca dos para un rango)">
            {zones.map(zone => (
                <Chip
                    key={zone}
                    className="min-w-10 px-2"
                    selected={min !== null && max !== null && zone >= min && zone <= max}
                    onClick={() => pick(zone)}
                    ariaLabel={`Zona ${zone}`}
                >
                    Z{zone}
                </Chip>
            ))}
        </div>
    )
}
