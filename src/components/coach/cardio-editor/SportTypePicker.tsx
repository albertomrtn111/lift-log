'use client'

import { useId } from 'react'
import { cardioSportDef } from '@/lib/cardio/taxonomy'
import { cardioIcon, sportToneClass } from '@/components/cardio/cardio-icons'
import { cn } from '@/lib/utils'
import { editorSports } from './editor-state'
import { Chip, FieldErrors, SmallLabel, inputClass, useEditorEnv } from './editor-ui'

// Selector de dos niveles (deporte y tipo de sesión), piscina en natación,
// nombre automático y modo de escribir la sesión (diseño §1.1).

export function SportTypePicker({ sport, sessionType, poolLength, name, suggested, nameTouched, mode, nameErrors, onMode }: {
    sport: string
    sessionType: string | null
    poolLength: 25 | 50 | null
    name: string
    suggested: string
    nameTouched: boolean
    mode: 'steps' | 'text'
    nameErrors?: string[]
    onMode: (mode: 'steps' | 'text') => void
}) {
    const { dispatch } = useEditorEnv()
    const id = useId()
    const def = cardioSportDef(sport)
    const sports = editorSports(sport)
    const types = def?.sessionTypes ?? []
    const shownName = nameTouched ? name : suggested
    const nameError = nameErrors?.length ? `${id}-name-error` : undefined

    return (
        <div className="space-y-4">
            <div className="space-y-2">
                <SmallLabel id={`${id}-sport`}>Deporte</SmallLabel>
                <div className={cn('grid gap-2 sm:flex sm:flex-wrap', sports.length === 4 ? 'grid-cols-4' : 'grid-cols-3')} role="group" aria-labelledby={`${id}-sport`}>
                    {sports.map(key => {
                        const item = cardioSportDef(key)!
                        const Icon = cardioIcon(item.icon)
                        const selected = key === sport
                        return (
                            <button
                                key={key}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => dispatch({ type: 'sport', sport: key })}
                                className={cn(
                                    'flex min-h-[68px] min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 text-[13px] font-medium transition-colors sm:min-h-11 sm:flex-row sm:gap-2 sm:px-3',
                                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    key === 'hybrid' && sports.length !== 4 && 'col-span-2',
                                    selected ? 'border-[hsl(var(--primary-fill,var(--primary)))] bg-[hsl(var(--primary-fill,var(--primary))/0.08)] ring-1 ring-[hsl(var(--primary-fill,var(--primary)))]' : 'border-border bg-background hover:bg-secondary',
                                )}
                            >
                                <span className={cn('inline-flex h-7 w-7 items-center justify-center rounded-lg nt-sport-tile', sportToneClass(item.tone))} aria-hidden>
                                    <Icon className="h-4 w-4" />
                                </span>
                                {item.label}
                            </button>
                        )
                    })}
                </div>
            </div>

            {types.length > 0 && (
                <div className="space-y-2">
                    <SmallLabel id={`${id}-type`}>Tipo de sesión</SmallLabel>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={`${id}-type`}>
                        {types.map(type => (
                            <Chip key={type.key} selected={type.key === sessionType} onClick={() => dispatch({ type: 'sessionType', sessionType: type.key })}>
                                {type.label}
                            </Chip>
                        ))}
                    </div>
                </div>
            )}

            {sport === 'swim' && (
                <div className="flex flex-wrap items-center gap-2">
                    <SmallLabel id={`${id}-pool`} className="mr-1">Piscina</SmallLabel>
                    <div className="flex gap-1.5" role="group" aria-labelledby={`${id}-pool`}>
                        {([25, 50] as const).map(length => (
                            <Chip key={length} selected={poolLength === length} onClick={() => dispatch({ type: 'pool', poolLength: length })}>{length} m</Chip>
                        ))}
                    </div>
                </div>
            )}

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
                <div className="min-w-0 space-y-1.5">
                    <SmallLabel htmlFor={`${id}-name`}>Nombre</SmallLabel>
                    <input
                        id={`${id}-name`}
                        className={inputClass}
                        value={shownName}
                        placeholder={sport === 'other' ? 'Pádel, elíptica, senderismo…' : suggested}
                        aria-invalid={nameError ? true : undefined}
                        aria-describedby={nameError ?? `${id}-name-hint`}
                        onFocus={event => {
                            // Al entrar, el nombre automático pasa a ser editable y queda seleccionado
                            if (!nameTouched && suggested) {
                                dispatch({ type: 'name', name: suggested })
                                const input = event.currentTarget
                                requestAnimationFrame(() => input.select())
                            }
                        }}
                        onBlur={() => { if (name.trim() === suggested) dispatch({ type: 'name', name: '' }) }}
                        onChange={event => dispatch({ type: 'name', name: event.target.value })}
                    />
                    {nameError
                        ? <FieldErrors id={nameError} messages={nameErrors} />
                        : <p id={`${id}-name-hint`} className="text-[12px] text-muted-foreground">{sport === 'other' ? 'Escribe qué es: es el nombre que verá el atleta.' : 'Se rellena solo; puedes cambiarlo.'}</p>}
                </div>
                <div className="space-y-1.5">
                    <SmallLabel id={`${id}-mode`}>¿Cómo la escribes?</SmallLabel>
                    <div className="inline-flex rounded-xl border border-border bg-secondary/50 p-0.5" role="group" aria-labelledby={`${id}-mode`}>
                        {([['steps', 'Por pasos (tipo Garmin)'], ['text', 'Texto libre']] as const).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                aria-pressed={mode === key}
                                onClick={() => onMode(key)}
                                className={cn(
                                    'min-h-9 rounded-[10px] px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    mode === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                                )}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    )
}
