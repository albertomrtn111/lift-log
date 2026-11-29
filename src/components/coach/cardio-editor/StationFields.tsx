'use client'

import { cn } from '@/lib/utils'
import { useId } from 'react'
import { formatDecimal, parseDecimal } from '@/lib/cardio/plan-format'
import type { CardioStep } from '@/types/cardio-plan'
import { SmallLabel, inputClass, useFieldText } from './editor-ui'

// Campos propios de una estación: ejercicio (nombre libre), carga y altura.
// La cantidad va en DurationInput. El buscador del catálogo, los EMOM y los
// esqueletos de Hyrox llegan en la entrega 4.2; las estaciones que ya existen
// se pueden editar sin perder nada.

type Patch = Partial<Record<keyof CardioStep, unknown>>

function NumberField({ label, value, unit, onChange }: { label: string; value?: number; unit: string; onChange: (value: number | undefined) => void }) {
    const id = useId()
    const field = useFieldText<number | undefined>(value, current => (current === undefined ? '' : formatDecimal(current, 2)), text => parseDecimal(text) ?? undefined)
    return (
        <div className="flex items-center gap-2">
            <label htmlFor={id} className="w-14 text-sm text-muted-foreground">{label}</label>
            <input
                id={id}
                inputMode="decimal"
                autoComplete="off"
                className={cn(inputClass, 'w-20')}
                value={field.text}
                onChange={event => { field.setText(event.target.value); onChange(parseDecimal(event.target.value) ?? undefined) }}
                onBlur={field.onBlur}
            />
            <span className="text-sm text-muted-foreground">{unit}</span>
        </div>
    )
}

export function StationFields({ step, onPatch, describedBy }: { step: CardioStep; onPatch: (patch: Patch) => void; describedBy?: string }) {
    const id = useId()
    const name = step.exercise?.name ?? ''
    const kg = step.load?.kg
    const count = step.load?.count
    const setLoad = (nextKg: number | undefined, nextCount: number | undefined) => {
        onPatch({ load: nextKg ? { kg: nextKg, ...(nextCount && nextCount > 1 ? { count: nextCount } : {}) } : undefined })
    }
    return (
        <div className="space-y-2">
            <SmallLabel htmlFor={`${id}-name`}>Ejercicio</SmallLabel>
            <input
                id={`${id}-name`}
                className={inputClass}
                value={name}
                placeholder="Wall balls, remoergómetro…"
                aria-describedby={describedBy}
                onChange={event => onPatch({ exercise: { name: event.target.value, catalog_id: step.exercise?.catalog_id ?? null } })}
            />
            <div className="flex flex-wrap gap-x-4 gap-y-2">
                <NumberField label="Carga" value={kg} unit="kg" onChange={value => setLoad(value, count)} />
                <NumberField label="×" value={count} unit="unidades" onChange={value => setLoad(kg, value)} />
                <NumberField label="Altura" value={step.height_m} unit="m" onChange={value => onPatch({ height_m: value })} />
            </div>
        </div>
    )
}
