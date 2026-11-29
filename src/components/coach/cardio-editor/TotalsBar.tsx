'use client'

import { useId, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { formatDecimal, formatClock, parseDecimal } from '@/lib/cardio/plan-format'
import { cn } from '@/lib/utils'
import { clockInputProps, linkButtonClass, inputClass, useEditorEnv, useFieldText } from './editor-ui'
import { parseTimeInput } from './DurationInput'

// Barra fija de abajo: totales en una línea corta (la única con aria-live),
// «Total previsto» cuando lo calculado no es exacto, «¿Cómo se calcula?» en
// lenguaje llano y los botones. Sin avisos naranjas ni palabras técnicas.

export function TotalsBar({ line, declarable, declared, sport, explanation, problems, saveError, saving, onSave, onCancel, saveLabel, desktop }: {
    line: string | null
    declarable: { distance: boolean; duration: boolean } | null
    declared: { distance_m: number | null; duration_s: number | null }
    sport: string
    explanation: string[]
    problems: string[]
    saveError: string | null
    saving: boolean
    onSave: () => void
    onCancel: () => void
    saveLabel: string
    desktop: boolean
}) {
    const [panel, setPanel] = useState<'declared' | 'how' | null>(null)
    const canDeclare = Boolean(declarable && (declarable.distance || declarable.duration))
    const toggle = (next: 'declared' | 'how') => setPanel(current => (current === next ? null : next))
    return (
        <div className="shrink-0 border-t border-border/70 bg-background px-4 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] pt-3 lg:px-6 lg:py-3.5">
            {panel === 'declared' && declarable && <DeclaredFields declarable={declarable} declared={declared} sport={sport} />}
            {panel === 'how' && (
                <div className="mb-3 max-h-40 space-y-1 overflow-y-auto rounded-xl bg-secondary/60 px-3 py-2">
                    {(explanation.length ? explanation : ['Añade pasos con distancia o tiempo y aquí verás cómo salen los totales.']).map((text, index) => (
                        <p key={index} className="text-[13px] text-muted-foreground">{text}</p>
                    ))}
                </div>
            )}
            {(problems.length > 0 || saveError) && (
                <div role="alert" className="mb-2 space-y-0.5">
                    {saveError && <p className="text-[13px] font-medium text-destructive">{saveError}</p>}
                    {problems.map((text, index) => <p key={index} className="text-[13px] font-medium text-destructive">{text}</p>)}
                </div>
            )}
            <div className={cn('flex gap-3', desktop ? 'items-center' : 'items-end')}>
                <div className="min-w-0 flex-1">
                    <p className="text-[11.5px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Total de la sesión</p>
                    <p aria-live="polite" className="line-clamp-2 text-[17px] font-bold leading-snug tracking-[-0.01em] tabular-nums lg:truncate lg:text-lg" data-totals-line>
                        {line ?? <span className="text-[15px] font-medium text-muted-foreground">Añade pasos para ver el total</span>}
                    </p>
                    <div className="flex flex-wrap gap-x-3 [&>button]:min-h-7 [&>button]:text-[12.5px] [&>button]:font-medium">
                        {canDeclare && (
                            <button type="button" className={linkButtonClass} aria-expanded={panel === 'declared'} onClick={() => toggle('declared')}>
                                Total previsto
                            </button>
                        )}
                        {declarable && (
                            <button type="button" className={linkButtonClass} aria-expanded={panel === 'how'} onClick={() => toggle('how')}>
                                ¿Cómo se calcula?
                            </button>
                        )}
                    </div>
                </div>
                {desktop && (
                    <button type="button" onClick={onCancel} className="inline-flex h-11 items-center rounded-xl border border-border bg-background px-5 text-sm font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        Cancelar
                    </button>
                )}
                <button
                    type="button"
                    onClick={onSave}
                    disabled={saving}
                    className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-[hsl(var(--primary-fill,var(--primary)))] px-6 text-sm font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                    {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                    {saveLabel}
                </button>
            </div>
        </div>
    )
}

function DeclaredFields({ declarable, declared, sport }: {
    declarable: { distance: boolean; duration: boolean }
    declared: { distance_m: number | null; duration_s: number | null }
    sport: string
}) {
    const { dispatch } = useEditorEnv()
    const id = useId()
    const swim = sport === 'swim'
    const distance = useFieldText<number | null>(
        declared.distance_m,
        value => (value === null ? '' : swim ? String(value) : formatDecimal(value / 1000, 2)),
        text => {
            const value = parseDecimal(text)
            return value === null || value <= 0 ? null : Math.round(swim ? value : value * 1000)
        },
    )
    const duration = useFieldText<number | null>(
        declared.duration_s,
        value => (value === null ? '' : formatClock(value)),
        text => parseTimeInput(text, false),
    )
    return (
        <div className="mb-3 flex flex-wrap items-end gap-4 rounded-xl bg-secondary/60 px-3 py-2">
            {declarable.distance && (
                <div className="space-y-1">
                    <label htmlFor={`${id}-d`} className="block text-[12px] text-muted-foreground">Distancia prevista</label>
                    <div className="flex items-center gap-1.5">
                        <input
                            id={`${id}-d`}
                            inputMode="decimal"
                            autoComplete="off"
                            className={cn(inputClass, 'w-24')}
                            value={distance.text}
                            placeholder={swim ? '2000' : '13'}
                            onChange={event => {
                                distance.setText(event.target.value)
                                const value = parseDecimal(event.target.value)
                                dispatch({ type: 'declared', distance_m: value === null || value <= 0 ? null : Math.round(swim ? value : value * 1000) })
                            }}
                            onBlur={distance.onBlur}
                        />
                        <span className="text-sm text-muted-foreground">{swim ? 'm' : 'km'}</span>
                    </div>
                </div>
            )}
            {declarable.duration && (
                <div className="space-y-1">
                    <label htmlFor={`${id}-t`} className="block text-[12px] text-muted-foreground">Tiempo previsto</label>
                    <div className="flex items-center gap-1.5">
                        <input
                            id={`${id}-t`}
                            {...clockInputProps}
                            className={cn(inputClass, 'w-24')}
                            value={duration.text}
                            placeholder="1:10:00"
                            onChange={event => {
                                duration.setText(event.target.value)
                                dispatch({ type: 'declared', duration_s: parseTimeInput(event.target.value, false) })
                            }}
                            onBlur={duration.onBlur}
                        />
                        <span className="text-sm text-muted-foreground">h:mm:ss o min</span>
                    </div>
                </div>
            )}
            <p className="basis-full text-[12px] text-muted-foreground">Opcional. Se ve con «≈» y manda sobre lo calculado cuando no es exacto.</p>
        </div>
    )
}
