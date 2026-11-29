'use client'

import { cn } from '@/lib/utils'
import { useId, useMemo, useState, type KeyboardEvent } from 'react'
import { Check } from 'lucide-react'
import { formatDecimal, parseDecimal } from '@/lib/cardio/plan-format'
import type { CardioStep } from '@/types/cardio-plan'
import { SmallLabel, inputClass, useEditorEnv, useFieldText } from './editor-ui'
import { isWallBall, matchCatalogExercise, searchStationExercises } from './stations'

// Campos propios de una estación (diseño §1.1, «Hoja de una estación»):
// ejercicio con buscador del catálogo común (solo lectura, por nombre o alias)
// o nombre libre, carga en kg con unidades («2 × 16 kg» en el paseo del
// granjero) y altura en el wall ball. La cantidad (repeticiones, metros,
// calorías o tiempo) va en DurationInput. Si el nombre coincide con un
// ejercicio del catálogo se guarda su catalog_id; si no, queda null.

type Patch = Partial<Record<keyof CardioStep, unknown>>

function NumberInput({ label, value, onChange, placeholder, decimals = 2, width = 'w-20', id }: {
    label: string; value?: number; onChange: (value: number | undefined) => void; placeholder?: string; decimals?: number; width?: string; id?: string
}) {
    const field = useFieldText<number | undefined>(value, current => (current === undefined ? '' : formatDecimal(current, decimals)), text => parseDecimal(text) ?? undefined)
    return (
        <input
            id={id}
            aria-label={id ? undefined : label}
            inputMode="decimal"
            autoComplete="off"
            className={cn(inputClass, width)}
            value={field.text}
            placeholder={placeholder}
            onChange={event => { field.setText(event.target.value); onChange(parseDecimal(event.target.value) ?? undefined) }}
            onBlur={field.onBlur}
        />
    )
}

/** Buscador del ejercicio: catálogo común o nombre libre. */
function ExerciseSearch({ step, onPatch, describedBy }: { step: CardioStep; onPatch: (patch: Patch) => void; describedBy?: string }) {
    const { catalog, catalogLoading } = useEditorEnv()
    const id = useId()
    const name = step.exercise?.name ?? ''
    const linked = Boolean(step.exercise?.catalog_id)
    const [open, setOpen] = useState(false)
    const [active, setActive] = useState(-1)
    const suggestions = useMemo(() => (open ? searchStationExercises(catalog, name) : []), [open, catalog, name])
    const listId = `${id}-list`
    const visible = open && suggestions.length > 0 && !(suggestions.length === 1 && suggestions[0].name === name)

    const write = (text: string) => {
        const found = matchCatalogExercise(catalog, text)
        onPatch({ exercise: { name: text, catalog_id: found?.id ?? null } })
        setOpen(true)
        setActive(-1)
    }
    const choose = (index: number) => {
        const picked = suggestions[index]
        if (!picked) return
        onPatch({ exercise: { name: picked.name, catalog_id: picked.catalog_id } })
        setOpen(false)
        setActive(-1)
    }
    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'ArrowDown') {
            event.preventDefault()
            setOpen(true)
            setActive(current => Math.min(suggestions.length - 1, current + 1))
        } else if (event.key === 'ArrowUp') {
            event.preventDefault()
            setActive(current => Math.max(0, current - 1))
        } else if (event.key === 'Enter' && visible && active >= 0) {
            event.preventDefault()
            choose(active)
        } else if (event.key === 'Escape' && visible) {
            event.preventDefault()
            event.stopPropagation()
            setOpen(false)
        }
    }

    const status = linked
        ? 'Está en el catálogo de ejercicios.'
        : name.trim()
            ? (catalogLoading ? 'Buscando en el catálogo…' : 'No está en el catálogo: se guarda con este nombre.')
            : 'Busca en el catálogo o escribe el nombre.'

    return (
        <div className="space-y-1.5">
            <SmallLabel htmlFor={`${id}-name`}>Ejercicio</SmallLabel>
            <input
                id={`${id}-name`}
                role="combobox"
                aria-expanded={visible}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={visible && active >= 0 ? `${id}-option-${active}` : undefined}
                aria-describedby={[describedBy, `${id}-status`].filter(Boolean).join(' ')}
                autoComplete="off"
                className={inputClass}
                value={name}
                placeholder="Wall balls, remoergómetro…"
                onChange={event => write(event.target.value)}
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                onKeyDown={onKeyDown}
            />
            {visible && (
                <ul id={listId} role="listbox" aria-label="Ejercicios" className="overflow-hidden rounded-lg border border-border bg-background shadow-sm">
                    {suggestions.map((suggestion, index) => (
                        <li
                            key={suggestion.name}
                            id={`${id}-option-${index}`}
                            role="option"
                            aria-selected={index === active}
                            // Que el campo no pierda el foco antes de elegir
                            onMouseDown={event => event.preventDefault()}
                            onClick={() => choose(index)}
                            className={cn(
                                'flex min-h-10 cursor-pointer items-center justify-between gap-2 border-b border-border/60 px-3 text-sm last:border-b-0',
                                index === active ? 'bg-secondary' : 'hover:bg-secondary/70',
                            )}
                        >
                            <span className="min-w-0 truncate">{suggestion.name}</span>
                            {suggestion.catalog_id && <span className="shrink-0 text-[12px] text-muted-foreground">catálogo</span>}
                        </li>
                    ))}
                </ul>
            )}
            <p id={`${id}-status`} className="flex items-center gap-1 text-[12px] text-muted-foreground">
                {linked && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                {status}
            </p>
        </div>
    )
}

/** Ejercicio de la estación (va antes de «¿Cuánto?»). */
export function StationExercise({ step, onPatch, describedBy }: { step: CardioStep; onPatch: (patch: Patch) => void; describedBy?: string }) {
    return <ExerciseSearch step={step} onPatch={onPatch} describedBy={describedBy} />
}

/** Carga y altura de la estación (van después de «¿Cuánto?»). */
export function StationLoad({ step, onPatch }: { step: CardioStep; onPatch: (patch: Patch) => void }) {
    const id = useId()
    const kg = step.load?.kg
    const count = step.load?.count
    const showHeight = isWallBall(step.exercise?.name) || step.height_m !== undefined
    const setLoad = (nextKg: number | undefined, nextCount: number | undefined) => {
        onPatch({ load: nextKg ? { kg: nextKg, ...(nextCount && nextCount > 1 ? { count: Math.round(nextCount) } : {}) } : undefined })
    }
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
                <label htmlFor={`${id}-kg`} className="w-14 text-sm text-muted-foreground">Carga</label>
                <NumberInput id={`${id}-kg`} label="Carga" value={kg} placeholder="—" onChange={value => setLoad(value, count)} />
                <span className="text-sm text-muted-foreground">kg</span>
                <span className="ml-1 text-sm text-muted-foreground" aria-hidden>×</span>
                <NumberInput label="Cuántas pesas" value={count} placeholder="1" decimals={0} width="w-14" onChange={value => setLoad(kg, value)} />
            </div>
            {showHeight && (
                <div className="flex items-center gap-2">
                    <label htmlFor={`${id}-height`} className="w-14 text-sm text-muted-foreground">Altura</label>
                    <NumberInput id={`${id}-height`} label="Altura" value={step.height_m} placeholder="3" onChange={value => onPatch({ height_m: value })} />
                    <span className="text-sm text-muted-foreground">m</span>
                </div>
            )}
            <p className="text-[12px] text-muted-foreground">
                {kg && count && count > 1 ? `Lo verá así: ${count} × ${formatDecimal(kg, 1)} kg.` : 'Opcional. «× 2» si van dos pesas, como en el paseo del granjero.'}
            </p>
        </div>
    )
}
