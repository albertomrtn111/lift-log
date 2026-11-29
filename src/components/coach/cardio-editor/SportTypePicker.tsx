'use client'

import { useId } from 'react'
import { cardioSportDef } from '@/lib/cardio/taxonomy'
import { cardioIcon, sportToneClass } from '@/components/cardio/cardio-icons'
import { cn } from '@/lib/utils'
import { editorSports } from './editor-state'
import { Chip, FieldErrors, SmallLabel, inputClass, useEditorEnv } from './editor-ui'

// Selector de dos niveles (deporte y tipo de sesión), piscina en natación,
// nombre automático y modo de escribir la sesión (diseño §1.1).

/** «Por pasos» o «Texto libre»: en el ordenador va en la cabecera del editor. */
export function ModeSwitch({ mode, onMode, className }: { mode: 'steps' | 'text'; onMode: (mode: 'steps' | 'text') => void; className?: string }) {
    return (
        <div className={cn('inline-flex rounded-xl bg-secondary/70 p-1', className)} role="group" aria-label="Cómo escribes la sesión">
            {([['steps', 'Por pasos'], ['text', 'Texto libre']] as const).map(([key, label]) => (
                <button
                    key={key}
                    type="button"
                    aria-pressed={mode === key}
                    onClick={() => onMode(key)}
                    className={cn(
                        'min-h-9 flex-1 whitespace-nowrap rounded-lg px-3.5 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-8',
                        mode === key ? 'bg-background text-foreground shadow-sm ring-1 ring-border/70' : 'text-muted-foreground hover:text-foreground',
                    )}
                >
                    {label}
                </button>
            ))}
        </div>
    )
}

export function SportTypePicker({ sport, sessionType, poolLength, name, suggested, nameTouched, mode, nameErrors, onMode, showMode }: {
    sport: string
    sessionType: string | null
    poolLength: 25 | 50 | null
    name: string
    suggested: string
    nameTouched: boolean
    mode: 'steps' | 'text'
    nameErrors?: string[]
    onMode: (mode: 'steps' | 'text') => void
    /** En el móvil el modo va aquí; en el ordenador, en la cabecera. */
    showMode: boolean
}) {
    const { dispatch } = useEditorEnv()
    const id = useId()
    const def = cardioSportDef(sport)
    const sports = editorSports(sport)
    const types = def?.sessionTypes ?? []
    const shownName = nameTouched ? name : suggested
    const nameError = nameErrors?.length ? `${id}-name-error` : undefined

    return (
        <div className="space-y-5">
            <div className="space-y-2">
                <SmallLabel id={`${id}-sport`}>Deporte</SmallLabel>
                <div
                    className={cn('grid gap-1 rounded-2xl bg-secondary/60 p-1 sm:flex sm:flex-wrap', sports.length === 4 ? 'grid-cols-4' : 'grid-cols-3')}
                    role="group"
                    aria-labelledby={`${id}-sport`}
                >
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
                                    'flex min-h-[64px] min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-[13px] font-semibold transition-all sm:min-h-10 sm:flex-row sm:gap-2 sm:py-1.5 sm:pl-1.5 sm:pr-3.5',
                                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    sportToneClass(item.tone),
                                    key === 'hybrid' && sports.length !== 4 && 'col-span-2',
                                    selected
                                        ? 'bg-background text-foreground shadow-sm ring-1 ring-border/80'
                                        : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
                                )}
                            >
                                <span className={cn('inline-flex h-7 w-7 items-center justify-center rounded-lg transition-opacity', selected ? 'nt-sport-tile' : 'opacity-70')} aria-hidden>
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
                <div className="flex flex-wrap items-center gap-3">
                    <SmallLabel id={`${id}-pool`}>Piscina</SmallLabel>
                    <div className="flex gap-1.5" role="group" aria-labelledby={`${id}-pool`}>
                        {([25, 50] as const).map(length => (
                            <Chip key={length} selected={poolLength === length} onClick={() => dispatch({ type: 'pool', poolLength: length })}>{length} m</Chip>
                        ))}
                    </div>
                </div>
            )}

            <div className="space-y-1.5">
                <SmallLabel htmlFor={`${id}-name`}>Nombre</SmallLabel>
                <input
                    id={`${id}-name`}
                    className={cn(inputClass, 'text-[15px] font-medium')}
                    value={shownName}
                    placeholder={sport === 'other' ? 'Pádel, elíptica, senderismo…' : suggested}
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby={nameError ?? (sport === 'other' ? `${id}-name-hint` : undefined)}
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
                    : sport === 'other' && <p id={`${id}-name-hint`} className="text-[12px] text-muted-foreground">Escribe qué es: es el nombre que verá el atleta.</p>}
            </div>

            {showMode && (
                <div className="space-y-2">
                    <SmallLabel>Cómo la escribes</SmallLabel>
                    <ModeSwitch mode={mode} onMode={onMode} className="flex w-full" />
                </div>
            )}
        </div>
    )
}
