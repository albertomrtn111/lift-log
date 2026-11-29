'use client'

import { cn } from '@/lib/utils'
import { useId, useState } from 'react'
import { formatClock, formatDecimal, formatDuration, parseClock, parseDecimal } from '@/lib/cardio/plan-format'
import { cardioSportDef } from '@/lib/cardio/taxonomy'
import type { CardioStep } from '@/types/cardio-plan'
import { Chip, SmallLabel, inputClass, useFieldText } from './editor-ui'

// «¿Cuánto?» de un paso: distancia (m o km, con coma), tiempo (mm:ss o
// h:mm:ss) o libre; en las estaciones también repeticiones y calorías.
// Guarda siempre metros y segundos (diseño §3.1).

type Duration = CardioStep['duration']
type DurationType = Duration['type']

const LABELS: Record<DurationType, string> = {
    distance: 'Distancia',
    time: 'Tiempo',
    open: 'Libre',
    reps: 'Repeticiones',
    calories: 'Calorías',
    hr_below: 'Hasta bajar de un pulso',
}

export function durationOptions(stepType: CardioStep['type'], current: DurationType): DurationType[] {
    const base: DurationType[] = stepType === 'station'
        ? ['reps', 'distance', 'calories', 'time']
        : stepType === 'rest' ? ['time', 'open'] : ['distance', 'time', 'open']
    return base.includes(current) ? base : [...base, current]
}

/**
 * Lee un tiempo: «4:30», «1:05:00», o un número solo, que son minutos (o
 * segundos en los descansos de natación).
 */
export function parseTimeInput(text: string, bareSeconds: boolean): number | null {
    const trimmed = text.trim()
    if (!trimmed) return null
    if (/^\d+([.,]\d+)?$/.test(trimmed)) {
        const value = parseDecimal(trimmed)
        if (value === null) return null
        return Math.round(bareSeconds ? value : value * 60)
    }
    return parseClock(trimmed)
}

function defaultValue(type: DurationType, sport: string, stepType: CardioStep['type']): number | undefined {
    switch (type) {
        case 'distance': return sport === 'swim' ? 100 : 1000
        case 'time': return stepType === 'rest' ? (sport === 'swim' ? 20 : 60) : 300
        case 'reps': return 10
        case 'calories': return 15
        case 'hr_below': return 130
        default: return undefined
    }
}

export function DurationInput({ duration, stepType, sport, onChange, invalid, describedBy }: {
    duration: Duration
    stepType: CardioStep['type']
    sport: string
    onChange: (duration: Duration) => void
    invalid?: boolean
    describedBy?: string
}) {
    const id = useId()
    const options = durationOptions(stepType, duration.type)
    return (
        <div className="space-y-2">
            <SmallLabel>¿Cuánto?</SmallLabel>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Cómo se mide el paso">
                {options.map(type => (
                    <Chip
                        key={type}
                        selected={duration.type === type}
                        onClick={() => onChange(type === 'open' ? { type } : { type, value: defaultValue(type, sport, stepType) })}
                    >
                        {LABELS[type]}
                    </Chip>
                ))}
            </div>
            {duration.type === 'distance' && <DistanceField id={id} value={duration.value} sport={sport} station={stepType === 'station'} invalid={invalid} describedBy={describedBy} onChange={value => onChange({ type: 'distance', value })} />}
            {duration.type === 'time' && <TimeField id={id} value={duration.value} bareSeconds={sport === 'swim' && (stepType === 'rest' || stepType === 'recovery')} invalid={invalid} describedBy={describedBy} onChange={value => onChange({ type: 'time', value })} />}
            {(duration.type === 'reps' || duration.type === 'calories' || duration.type === 'hr_below') && (
                <CountField
                    id={id}
                    value={duration.value}
                    unit={duration.type === 'reps' ? 'repeticiones' : duration.type === 'calories' ? 'calorías' : 'ppm'}
                    invalid={invalid}
                    describedBy={describedBy}
                    onChange={value => onChange({ type: duration.type, value })}
                />
            )}
            {duration.type === 'open' && <p className="text-[13px] text-muted-foreground">Sin duración fija: el atleta verá «Sin duración fija».</p>}
        </div>
    )
}

function DistanceField({ id, value, sport, station, onChange, invalid, describedBy }: {
    id: string; value?: number; sport: string; station: boolean; onChange: (value: number | undefined) => void; invalid?: boolean; describedBy?: string
}) {
    const units = station ? ['m'] : cardioSportDef(sport)?.distanceUnits ?? ['m', 'km']
    const [unit, setUnit] = useState<string>(() => (units.length === 1 ? units[0] : value !== undefined && value >= 1000 && value % 100 === 0 ? 'km' : 'm'))
    const factor = unit === 'km' ? 1000 : 1
    const field = useFieldText<number | undefined>(
        value,
        current => (current === undefined ? '' : formatDecimal(current / factor, 3)),
        text => {
            const parsed = parseDecimal(text)
            return parsed === null ? undefined : Math.round(parsed * factor)
        },
    )
    const change = (text: string) => {
        field.setText(text)
        const parsed = parseDecimal(text)
        onChange(parsed === null ? undefined : Math.round(parsed * factor))
    }
    const switchUnit = (next: string) => {
        setUnit(next)
        if (value !== undefined) field.setText(formatDecimal(value / (next === 'km' ? 1000 : 1), 3))
    }
    return (
        <div className="flex items-center gap-2">
            <label htmlFor={id} className="sr-only">Distancia en {unit === 'km' ? 'kilómetros' : 'metros'}</label>
            <input
                id={id}
                inputMode="decimal"
                autoComplete="off"
                className={cn(inputClass, 'w-28')}
                value={field.text}
                onChange={event => change(event.target.value)}
                onBlur={field.onBlur}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
                placeholder={unit === 'km' ? '1,5' : '400'}
            />
            {units.length > 1 ? (
                <div className="flex gap-1" role="group" aria-label="Unidad">
                    {units.map(option => <Chip key={option} selected={unit === option} onClick={() => switchUnit(option)}>{option}</Chip>)}
                </div>
            ) : <span className="text-sm text-muted-foreground">{units[0]}</span>}
        </div>
    )
}

function TimeField({ id, value, bareSeconds, onChange, invalid, describedBy }: {
    id: string; value?: number; bareSeconds: boolean; onChange: (value: number | undefined) => void; invalid?: boolean; describedBy?: string
}) {
    const field = useFieldText<number | undefined>(
        value,
        current => (current === undefined ? '' : formatClock(current)),
        text => parseTimeInput(text, bareSeconds) ?? undefined,
    )
    return (
        <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={id} className="sr-only">Tiempo, en minutos y segundos</label>
            <input
                id={id}
                inputMode="numeric"
                autoComplete="off"
                className={cn(inputClass, 'w-28')}
                value={field.text}
                onChange={event => {
                    field.setText(event.target.value)
                    onChange(parseTimeInput(event.target.value, bareSeconds) ?? undefined)
                }}
                onBlur={field.onBlur}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
                placeholder={bareSeconds ? '0:20' : '45:00'}
            />
            <span className="text-[13px] text-muted-foreground" aria-live="off">
                {value ? `= ${formatDuration(value)}` : bareSeconds ? 'mm:ss o segundos' : 'mm:ss o minutos'}
            </span>
        </div>
    )
}

function CountField({ id, value, unit, onChange, invalid, describedBy }: {
    id: string; value?: number; unit: string; onChange: (value: number | undefined) => void; invalid?: boolean; describedBy?: string
}) {
    const field = useFieldText<number | undefined>(
        value,
        current => (current === undefined ? '' : formatDecimal(current, 0)),
        text => parseDecimal(text) ?? undefined,
    )
    return (
        <div className="flex items-center gap-2">
            <label htmlFor={id} className="sr-only">{unit}</label>
            <input
                id={id}
                inputMode="numeric"
                autoComplete="off"
                className={cn(inputClass, 'w-24')}
                value={field.text}
                onChange={event => {
                    field.setText(event.target.value)
                    onChange(parseDecimal(event.target.value) ?? undefined)
                }}
                onBlur={field.onBlur}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
            />
            <span className="text-sm text-muted-foreground">{unit}</span>
        </div>
    )
}
