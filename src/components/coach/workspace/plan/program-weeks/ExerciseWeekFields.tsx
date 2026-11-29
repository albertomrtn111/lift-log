'use client'

import { useEffect, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { adjustExercise } from '@/lib/training/week-adjustments'
import { MAX_EXERCISE_NOTE, exerciseForWeek, exerciseOverride, formatRir, weekAdjustment } from '@/lib/training/week-planning'
import type { ProgramWeekPlan } from './useProgramWeekPlan'

// Un ejercicio en una semana concreta (NXT-196): series, reps, RIR y nota solo
// de esa semana. Vacío = lo de la plantilla (con la descarga de la semana, si
// hay). Lo cambiado se marca y enseña lo que pone la plantilla.

type Fields = { sets: string; reps: string; rir: string; note: string }

function toFields(override: ReturnType<typeof exerciseOverride>): Fields {
    return {
        sets: override?.sets != null ? String(override.sets) : '',
        reps: override?.reps ?? '',
        rir: override?.rir != null ? formatRir(override.rir) : '',
        note: override?.note ?? '',
    }
}

export function ExerciseWeekFields({ exercise, week, weekPlan, restLabel }: {
    exercise: { id: string; sets?: unknown; reps?: unknown; rir?: unknown; rest_seconds?: number | null; notes?: string | null }
    week: number
    weekPlan: ProgramWeekPlan
    restLabel: string
}) {
    const { plan, busy } = weekPlan
    const override = exerciseOverride(plan, week, exercise.id)
    const saved = toFields(override)
    const [fields, setFields] = useState<Fields>(saved)
    const savedKey = JSON.stringify(saved)
    useEffect(() => { setFields(JSON.parse(savedKey)) }, [savedKey, week])

    const result = exerciseForWeek(exercise, week, plan)
    // Lo que tocaría sin lo fijado a mano: la plantilla con la descarga de la semana
    const adjustment = weekAdjustment(plan, week)
    const withAdjustment = adjustment ? adjustExercise(result.template, adjustment) : result.template

    function save(next: Fields) {
        if (JSON.stringify(next) === savedKey) return
        void weekPlan.saveOverride(week, exercise.id, {
            sets: next.sets.trim() || null,
            reps: next.reps.trim() || null,
            rir: next.rir.trim() || null,
            note: next.note.trim() || null,
        })
    }

    const fieldClass = 'h-9 w-full rounded-lg border bg-muted/30 px-2.5 text-sm font-semibold tabular-nums transition-colors placeholder:font-semibold placeholder:text-foreground/45 focus:border-primary/50 focus:bg-background focus:outline-none'
    const changedClass = 'border-primary/60 bg-primary/[0.06] text-primary'

    const numberField = (key: 'sets' | 'reps' | 'rir', label: string, placeholder: string, template: string, inputMode: 'numeric' | 'decimal' | 'text') => {
        const changed = key === 'sets' ? result.changed.sets : key === 'reps' ? result.changed.reps : result.changed.rir
        return (
            <label className="min-w-0 space-y-1">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</span>
                <input
                    inputMode={inputMode}
                    className={cn(fieldClass, changed ? changedClass : 'border-border/70')}
                    value={fields[key]}
                    placeholder={placeholder}
                    disabled={busy}
                    aria-label={`${label} en la semana ${week}`}
                    onChange={event => setFields(current => ({ ...current, [key]: event.target.value }))}
                    onBlur={() => save(fields)}
                />
                {changed && (
                    <span className="block truncate text-[10px] tabular-nums text-primary">Plantilla: {template || '—'}</span>
                )}
            </label>
        )
    }

    return (
        <div className="space-y-2 sm:pl-[3.25rem]">
            <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,1fr)] gap-2 sm:grid-cols-[5rem_7rem_5rem_8rem_minmax(0,1fr)]">
                {numberField('sets', 'Series', withAdjustment.sets != null ? String(withAdjustment.sets) : '', result.template.sets != null ? String(result.template.sets) : '', 'numeric')}
                {numberField('reps', 'Reps', result.template.reps ?? '', result.template.reps ?? '', 'text')}
                {numberField('rir', 'RIR', withAdjustment.rir != null ? formatRir(withAdjustment.rir) : '', formatRir(result.template.rir), 'decimal')}
                <div className="min-w-0 space-y-1">
                    <span className="block truncate text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{restLabel}</span>
                    <span className="flex h-9 items-center rounded-lg border border-border/50 px-2.5 text-sm text-muted-foreground tabular-nums" title="El descanso se cambia en la plantilla">
                        {exercise.rest_seconds ?? '—'}
                    </span>
                </div>
                <label className="col-span-4 min-w-0 space-y-1 sm:col-span-1">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Nota de esta semana</span>
                    <input
                        className={cn(fieldClass, 'font-normal placeholder:font-normal placeholder:text-muted-foreground', fields.note.trim() ? changedClass : 'border-border/70')}
                        value={fields.note}
                        maxLength={MAX_EXERCISE_NOTE}
                        placeholder="Solo esta semana…"
                        disabled={busy}
                        onChange={event => setFields(current => ({ ...current, note: event.target.value }))}
                        onBlur={() => save(fields)}
                    />
                </label>
            </div>
            {(exercise.notes || override) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-xs text-muted-foreground">
                        {exercise.notes ? <>Nota de siempre: {exercise.notes}</> : null}
                    </p>
                    {override && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => save({ sets: '', reps: '', rir: '', note: '' })}
                            className="flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                        >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Volver a la plantilla
                        </button>
                    )}
                </div>
            )}
        </div>
    )
}
