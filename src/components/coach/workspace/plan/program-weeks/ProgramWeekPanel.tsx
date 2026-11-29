'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Feather, Loader2, MoreHorizontal, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { adjustmentError, describeAdjustment, type WeekAdjustment } from '@/lib/training/week-adjustments'
import { DELOAD_PRESET, MAX_WEEK_NOTE, dayNote, isDeloadWeek, weekAdjustment, weekHasChanges, weekNote } from '@/lib/training/week-planning'
import type { ProgramWeekPlan } from './useProgramWeekPlan'

// Planificar el programa por semanas (NXT-196): «Plantilla» edita lo de todas
// las semanas, como siempre; S1, S2… editan solo esa semana.

/** null = la plantilla (todas las semanas) */
export type PlanWeek = number | null

export function ProgramWeekSelector({ totalWeeks, week, plan, onChange }: {
    totalWeeks: number
    week: PlanWeek
    plan: ProgramWeekPlan['plan']
    onChange: (week: PlanWeek) => void
}) {
    const chip = 'flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-semibold tabular-nums transition-colors'
    return (
        <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Semana</p>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 scrollbar-hide" role="tablist" aria-label="Semana del programa">
                <button
                    type="button"
                    role="tab"
                    aria-selected={week === null}
                    onClick={() => onChange(null)}
                    className={cn(chip, week === null ? 'border-primary bg-primary text-primary-foreground' : 'border-border/70 bg-card text-muted-foreground hover:text-foreground')}
                >
                    Plantilla
                </button>
                <span aria-hidden className="mx-0.5 w-px shrink-0 self-stretch bg-border/70" />
                {Array.from({ length: totalWeeks }, (_, index) => index + 1).map(value => {
                    const isActive = week === value
                    const deload = isDeloadWeek(plan, value)
                    const changed = weekHasChanges(plan, value)
                    return (
                        <button
                            key={value}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            aria-label={`Semana ${value}${deload ? ', descarga' : changed ? ', con cambios' : ''}`}
                            onClick={() => onChange(value)}
                            className={cn(
                                chip,
                                'min-w-11 justify-center',
                                isActive ? 'border-primary bg-primary text-primary-foreground' : 'border-border/70 bg-card text-muted-foreground hover:text-foreground',
                            )}
                        >
                            S{value}
                            {deload ? (
                                <Feather className={cn('h-3 w-3', isActive ? 'text-primary-foreground' : 'text-sky-600 dark:text-sky-400')} />
                            ) : changed ? (
                                <span className={cn('h-1.5 w-1.5 rounded-full', isActive ? 'bg-primary-foreground' : 'bg-primary')} />
                            ) : null}
                        </button>
                    )
                })}
            </div>
        </div>
    )
}

/** Cabecera de la semana elegida: descarga, nota para el atleta y volver a la plantilla. */
export function ProgramWeekPanel({ week, totalWeeks, weekPlan }: { week: number; totalWeeks: number; weekPlan: ProgramWeekPlan }) {
    const { plan, busy } = weekPlan
    const adjustment = weekAdjustment(plan, week)
    const savedNote = weekNote(plan, week) ?? ''
    const [note, setNote] = useState(savedNote)
    const [dialogOpen, setDialogOpen] = useState(false)
    useEffect(() => { setNote(savedNote) }, [savedNote, week])

    return (
        <div className="space-y-3 rounded-2xl border border-primary/25 bg-primary/[0.03] p-3 sm:p-4">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h5 className="font-semibold leading-tight">Semana {week} de {totalWeeks}</h5>
                    <p className="text-xs text-muted-foreground">Lo que cambies aquí vale solo para esta semana. La plantilla y las demás semanas no cambian.</p>
                </div>
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0 rounded-full" aria-label="Más acciones de la semana" disabled={busy}>
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                        <DropdownMenuItem disabled={!weekHasChanges(plan, week)} onClick={() => void weekPlan.resetWeek(week)}>
                            <RotateCcw className="mr-2 h-4 w-4" />
                            Volver a la plantilla en la semana {week}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>

            {adjustment ? (
                <div className={cn(
                    'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3 py-2.5',
                    adjustment.isDeload ? 'border-sky-500/30 bg-sky-500/[0.08]' : 'border-border/70 bg-background',
                )}>
                    {adjustment.isDeload
                        ? <Feather className="h-4 w-4 shrink-0 text-sky-700 dark:text-sky-400" />
                        : <SlidersHorizontal className="h-4 w-4 shrink-0 text-muted-foreground" />}
                    <div className="min-w-0 flex-1">
                        <p className={cn('text-sm font-semibold', adjustment.isDeload && 'text-sky-800 dark:text-sky-300')}>
                            {adjustment.isDeload ? 'Semana de descarga' : 'Ajuste de toda la semana'}
                        </p>
                        <p className="text-xs text-muted-foreground">{describeAdjustment(adjustment)}{adjustment.isDeload ? ' · el atleta ve «Semana de descarga»' : ''}</p>
                    </div>
                    <div className="flex gap-1.5">
                        <Button size="sm" variant="outline" className="h-8 rounded-full" disabled={busy} onClick={() => setDialogOpen(true)}>Cambiar</Button>
                        <Button size="sm" variant="ghost" className="h-8 rounded-full" disabled={busy} onClick={() => void weekPlan.removeAdjustment(week)}>Quitar</Button>
                    </div>
                </div>
            ) : (
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        size="sm"
                        className="h-9 gap-1.5 rounded-full"
                        disabled={busy}
                        onClick={() => void weekPlan.saveAdjustment(week, DELOAD_PRESET)}
                    >
                        <Feather className="h-4 w-4" />
                        Aplicar descarga
                    </Button>
                    <Button size="sm" variant="outline" className="h-9 rounded-full" disabled={busy} onClick={() => setDialogOpen(true)}>
                        Personalizar
                    </Button>
                    <p className="w-full text-xs text-muted-foreground sm:w-auto">Descarga: series al 60 % y RIR +1 en todos los ejercicios.</p>
                </div>
            )}

            <label className="block space-y-1">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Nota de la semana · la ve el atleta</span>
                <textarea
                    value={note}
                    maxLength={MAX_WEEK_NOTE}
                    rows={2}
                    placeholder="Por ejemplo: semana suave, prioriza la técnica."
                    onChange={event => setNote(event.target.value)}
                    onBlur={() => { if (note.trim() !== savedNote) void weekPlan.saveNote(week, null, note) }}
                    className="w-full resize-y rounded-lg border border-border/70 bg-background px-2.5 py-2 text-sm transition-colors focus:border-primary/50 focus:outline-none"
                />
            </label>

            <WeekAdjustmentDialog
                open={dialogOpen}
                week={week}
                current={adjustment}
                busy={busy}
                onClose={() => setDialogOpen(false)}
                onSave={async value => { if (await weekPlan.saveAdjustment(week, value)) setDialogOpen(false) }}
            />
        </div>
    )
}

type SetsChoice = WeekAdjustment['setsMode']

function parseNumber(value: string) {
    const trimmed = value.trim().replace(',', '.')
    if (!trimmed) return null
    return /^[+-]?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : Number.NaN
}

/** Descarga o progresión de toda la semana, a medida. */
function WeekAdjustmentDialog({ open, week, current, busy, onClose, onSave }: {
    open: boolean
    week: number
    current: WeekAdjustment | null
    busy: boolean
    onClose: () => void
    onSave: (adjustment: WeekAdjustment) => void | Promise<void>
}) {
    const [setsChoice, setSetsChoice] = useState<SetsChoice>('percent')
    const [percent, setPercent] = useState('60')
    const [delta, setDelta] = useState('-1')
    const [rirDelta, setRirDelta] = useState('1')
    const [isDeload, setIsDeload] = useState(true)

    useEffect(() => {
        if (!open) return
        const base = current ?? DELOAD_PRESET
        setSetsChoice(base.setsMode)
        setPercent(base.setsMode === 'percent' ? String(base.setsValue ?? 60) : '60')
        setDelta(base.setsMode === 'delta' ? String(base.setsValue ?? -1) : '-1')
        setRirDelta(String(base.rirDelta ?? 0).replace('.', ','))
        setIsDeload(current ? Boolean(current.isDeload) : true)
    }, [open, current])

    const rir = parseNumber(rirDelta) ?? 0
    const adjustment: WeekAdjustment = {
        setsMode: setsChoice,
        setsValue: setsChoice === 'percent' ? parseNumber(percent) : setsChoice === 'delta' ? parseNumber(delta) : null,
        rirDelta: rir,
        isDeload,
    }
    const problem = adjustmentError(adjustment)

    const option = (value: SetsChoice, label: string, input?: ReactNode) => (
        <label className={cn('flex min-h-10 items-center gap-2 rounded-lg border px-3 py-1.5 text-sm', setsChoice === value ? 'border-primary/60 bg-primary/[0.04]' : 'border-border/70')}>
            <input type="radio" checked={setsChoice === value} onChange={() => setSetsChoice(value)} className="accent-primary" />
            <span>{label}</span>
            {input}
        </label>
    )

    return (
        <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose() }}>
            <DialogContent className="max-w-md rounded-2xl">
                <DialogHeader>
                    <DialogTitle>Ajustar toda la semana {week}</DialogTitle>
                    <DialogDescription>Se aplica a todos los ejercicios de esa semana. Lo que hayas fijado a mano en un ejercicio manda sobre esto.</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    <div className="space-y-1.5">
                        <Label>Series</Label>
                        <div className="grid gap-1.5">
                            {option('same', 'Igual')}
                            {option('percent', 'Al', (
                                <span className="flex items-center gap-1.5">
                                    <Input value={percent} onChange={event => setPercent(event.target.value)} inputMode="numeric" className="h-8 w-16" aria-label="Porcentaje de series" />
                                    <span>%</span>
                                </span>
                            ))}
                            {option('delta', 'Por ejercicio', (
                                <span className="flex items-center gap-1.5">
                                    <Input value={delta} onChange={event => setDelta(event.target.value)} inputMode="numeric" className="h-8 w-16" aria-label="Series que suben o bajan por ejercicio" />
                                    <span className="text-muted-foreground">series (−1, +1…)</span>
                                </span>
                            ))}
                        </div>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                        <Label htmlFor="week-rir-delta">RIR (suma; 0 = igual)</Label>
                        <Input id="week-rir-delta" value={rirDelta} onChange={event => setRirDelta(event.target.value)} inputMode="decimal" className="h-9 w-20" />
                    </div>
                    <label className="flex items-center justify-between gap-3 rounded-lg border border-border/70 px-3 py-2.5">
                        <span className="min-w-0">
                            <span className="block text-sm font-medium">Es una semana de descarga</span>
                            <span className="block text-xs text-muted-foreground">El atleta ve el aviso «Semana de descarga».</span>
                        </span>
                        <Switch checked={isDeload} onCheckedChange={setIsDeload} />
                    </label>
                    {problem ? <p className="text-sm text-destructive">{problem}</p> : <p className="text-sm text-muted-foreground">Resultado: {describeAdjustment(adjustment)}.</p>}
                </div>
                <DialogFooter className="gap-2 sm:space-x-0">
                    <Button variant="ghost" disabled={busy} onClick={onClose}>Cancelar</Button>
                    <Button disabled={busy || Boolean(problem)} onClick={() => void onSave(adjustment)} className="gap-2">
                        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                        Aplicar a la semana {week}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

/** Nota para el atleta de un día en la semana elegida. */
export function DayWeekNote({ week, dayId, dayName, weekPlan }: { week: number; dayId: string; dayName: string; weekPlan: ProgramWeekPlan }) {
    const saved = dayNote(weekPlan.plan, week, dayId) ?? ''
    const [note, setNote] = useState(saved)
    useEffect(() => { setNote(saved) }, [saved, week, dayId])
    return (
        <label className="block space-y-1 border-b border-border/60 px-4 py-3">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Nota de {dayName} en la semana {week} · la ve el atleta</span>
            <input
                value={note}
                maxLength={MAX_WEEK_NOTE}
                placeholder="Por ejemplo: calienta bien la cadera."
                disabled={weekPlan.busy}
                onChange={event => setNote(event.target.value)}
                onBlur={() => { if (note.trim() !== saved) void weekPlan.saveNote(week, dayId, note) }}
                className={cn(
                    'h-9 w-full rounded-lg border bg-muted/30 px-2.5 text-sm transition-colors focus:border-primary/50 focus:bg-background focus:outline-none',
                    saved ? 'border-primary/60 bg-primary/[0.06]' : 'border-border/70',
                )}
            />
        </label>
    )
}
