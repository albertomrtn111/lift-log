'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { useToast } from '@/hooks/use-toast'
import {
    getStrengthWeekAdjustContext, removeStrengthWeekAdjustment, saveStrengthWeekAdjustment,
    type AdjustableProgramWeek, type StrengthWeekAdjustContext,
} from '@/app/(coach)/coach/workspace/strength-adjustment-actions'
import { formatRir } from '@/lib/season/strength'
import { adjustedTotals, adjustmentError, describeAdjustment, type WeekAdjustment } from '@/lib/training/week-adjustments'
import { dayLabel } from './season-meta'

// «Ajustar la semana N de "Programa"» (§4.7): series al X % o ±N por ejercicio
// y RIR +N, con una nota. Lo abre el entrenador desde el aviso de descarga de
// Planificación o desde la rejilla de Temporada; la app nunca lo aplica sola.
// Fase 3 (NXT-192).

type SetsChoice = 'same' | 'percent' | 'delta'

function parseNumber(text: string) {
    const value = String(text).trim().replace(',', '.')
    if (!value) return null
    return /^[+-]?\d+(\.\d+)?$/.test(value) ? Number(value) : NaN
}

function RadioRow({ checked, onSelect, children, label }: { checked: boolean; onSelect: () => void; children?: ReactNode; label: string }) {
    return (
        <label className={cn('flex min-h-9 items-center gap-2 rounded-lg border px-3 py-1.5 text-sm', checked ? 'border-primary/60 bg-primary/[0.04]' : 'border-border/70')}>
            <input type="radio" checked={checked} onChange={onSelect} className="accent-primary" />
            <span>{label}</span>
            {children}
        </label>
    )
}

export function StrengthWeekAdjustDialog({ clientId, coachId, weekStart, onClose, onChanged }: {
    clientId: string
    coachId: string
    /** Lunes de la semana a ajustar; null cierra el diálogo */
    weekStart: string | null
    onClose: () => void
    onChanged: () => void | Promise<void>
}) {
    const { toast } = useToast()
    const [context, setContext] = useState<StrengthWeekAdjustContext | null>(null)
    const [programIndex, setProgramIndex] = useState(0)
    const [loading, setLoading] = useState(false)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [setsChoice, setSetsChoice] = useState<SetsChoice>('percent')
    const [percent, setPercent] = useState('60')
    const [delta, setDelta] = useState('-1')
    const [rirChoice, setRirChoice] = useState<'same' | 'add'>('add')
    const [rirDelta, setRirDelta] = useState('1')
    const [note, setNote] = useState('')

    const program: AdjustableProgramWeek | null = context?.programs[programIndex] ?? null

    // Al abrir: lee la semana y, si ya hay ajuste, lo pone en el formulario
    useEffect(() => {
        if (!weekStart) { setContext(null); return }
        let cancelled = false
        setLoading(true)
        setError(null)
        getStrengthWeekAdjustContext(clientId, coachId, weekStart).then((result) => {
            if (cancelled) return
            setLoading(false)
            if (!result.success) { setError(result.error); return }
            setContext(result.data)
            setProgramIndex(0)
        })
        return () => { cancelled = true }
    }, [clientId, coachId, weekStart])

    useEffect(() => {
        const adjustment = program?.adjustment
        if (!adjustment) {
            setSetsChoice('percent'); setPercent('60'); setDelta('-1'); setRirChoice('add'); setRirDelta('1'); setNote('')
            return
        }
        setSetsChoice(adjustment.setsMode)
        if (adjustment.setsMode === 'percent') setPercent(String(adjustment.setsValue))
        if (adjustment.setsMode === 'delta') setDelta(String(adjustment.setsValue))
        setRirChoice(adjustment.rirDelta ? 'add' : 'same')
        setRirDelta(adjustment.rirDelta ? formatRir(adjustment.rirDelta) : '1')
        setNote(adjustment.note ?? '')
    }, [program])

    const draft: WeekAdjustment = {
        setsMode: setsChoice,
        setsValue: setsChoice === 'percent' ? parseNumber(percent) : setsChoice === 'delta' ? parseNumber(delta) : null,
        rirDelta: rirChoice === 'add' ? parseNumber(rirDelta) ?? 0 : 0,
        note: note.trim() || null,
    }
    const problem = adjustmentError(draft)
    const before = useMemo(() => adjustedTotals(program?.exercises ?? [], null), [program])
    const after = problem ? null : adjustedTotals(program?.exercises ?? [], draft)

    const apply = async () => {
        if (!program || problem) return
        setSaving(true)
        const result = await saveStrengthWeekAdjustment({
            coachId, clientId, programId: program.programId, weekIndex: program.weekIndex,
            setsMode: draft.setsMode, setsValue: draft.setsValue, rirDelta: draft.rirDelta, note: draft.note,
        })
        setSaving(false)
        if (!result.success) return setError(result.error)
        toast({ title: `Semana ${program.weekIndex} ajustada`, description: describeAdjustment(draft) })
        await onChanged()
        onClose()
    }

    const remove = async () => {
        if (!program) return
        setSaving(true)
        const result = await removeStrengthWeekAdjustment({ coachId, clientId, programId: program.programId, weekIndex: program.weekIndex })
        setSaving(false)
        if (!result.success) return setError(result.error)
        toast({ title: 'Ajuste quitado', description: `La semana ${program.weekIndex} vuelve a lo que dice el programa.` })
        await onChanged()
        onClose()
    }

    const isDeload = context?.weekType === 'descarga'
    const target = context?.target

    return (
        <Dialog open={weekStart !== null} onOpenChange={(open) => { if (!open) onClose() }}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>
                        {program ? `Ajustar la semana ${program.weekIndex} de «${program.programName}»` : 'Ajustar la semana'}
                    </DialogTitle>
                    <DialogDescription>
                        {weekStart ? `Semana del ${dayLabel(weekStart)}. ` : ''}Cambia las series y el RIR de todos los ejercicios de esta semana. El programa y las demás semanas no cambian.
                    </DialogDescription>
                </DialogHeader>

                {loading && <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}

                {!loading && context && !program && (
                    <p className="text-sm text-muted-foreground">Esta semana no tiene sesiones de fuerza del programa.</p>
                )}

                {!loading && program && (
                    <div className="space-y-4">
                        {context!.programs.length > 1 && (
                            <div className="flex flex-wrap gap-1">
                                {context!.programs.map((item, index) => (
                                    <button
                                        key={`${item.programId}-${item.weekIndex}`}
                                        type="button"
                                        onClick={() => setProgramIndex(index)}
                                        className={cn('rounded-full border px-3 py-1 text-xs', index === programIndex ? 'border-foreground/20 bg-foreground/5' : 'border-border text-muted-foreground')}
                                    >
                                        «{item.programName}» · S{item.weekIndex}
                                    </button>
                                ))}
                            </div>
                        )}

                        <div className="rounded-xl bg-muted/50 px-3 py-2 text-sm">
                            {target && (target.sets !== null || target.rir !== null) && (
                                <p>
                                    La temporada marca{isDeload ? ' descarga' : ''}: {target.sets !== null ? `${target.sets} series` : 'sin objetivo de series'}
                                    {target.rir !== null ? ` y RIR ${formatRir(target.rir)}` : ''}.
                                </p>
                            )}
                            <p className="text-muted-foreground">
                                El programa tiene esta semana {before.sets} series{before.rir !== null ? ` y RIR ${formatRir(before.rir)}` : ''}.
                            </p>
                        </div>

                        <div className="space-y-2">
                            <Label>Series</Label>
                            <div className="grid gap-1.5">
                                <RadioRow label="Igual" checked={setsChoice === 'same'} onSelect={() => setSetsChoice('same')} />
                                <RadioRow label="Al" checked={setsChoice === 'percent'} onSelect={() => setSetsChoice('percent')}>
                                    <Input aria-label="Porcentaje de las series" inputMode="numeric" value={percent} onChange={(e) => { setPercent(e.target.value); setSetsChoice('percent') }} className="h-7 w-16 text-right tabular-nums" />
                                    <span className="text-muted-foreground">%</span>
                                </RadioRow>
                                <RadioRow label="Sumar o quitar" checked={setsChoice === 'delta'} onSelect={() => setSetsChoice('delta')}>
                                    <Input aria-label="Series que se suman o quitan por ejercicio" inputMode="numeric" value={delta} onChange={(e) => { setDelta(e.target.value); setSetsChoice('delta') }} className="h-7 w-16 text-right tabular-nums" />
                                    <span className="text-muted-foreground">por ejercicio</span>
                                </RadioRow>
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label>RIR</Label>
                            <div className="grid gap-1.5">
                                <RadioRow label="Igual" checked={rirChoice === 'same'} onSelect={() => setRirChoice('same')} />
                                <RadioRow label="Sumar" checked={rirChoice === 'add'} onSelect={() => setRirChoice('add')}>
                                    <Input aria-label="RIR que se suma" inputMode="decimal" value={rirDelta} onChange={(e) => { setRirDelta(e.target.value); setRirChoice('add') }} className="h-7 w-16 text-right tabular-nums" />
                                </RadioRow>
                            </div>
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="adjust-note">Nota para ti (opcional; el atleta no la ve)</Label>
                            <Input id="adjust-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Descarga antes del test" />
                        </div>

                        <div className="space-y-1 rounded-xl border border-border/70 px-3 py-2 text-sm">
                            {after ? (
                                <p className="font-semibold">Resultado: {after.sets} series{after.rir !== null ? ` · RIR ${formatRir(after.rir)}` : ''}.</p>
                            ) : (
                                <p className="text-destructive">{problem}</p>
                            )}
                            <p className="text-xs text-muted-foreground">
                                Se redondea, nunca baja de 1 serie y en una superserie se aplica igual a todos sus ejercicios. Lo que el atleta ya ha registrado no cambia.
                            </p>
                            {isDeload && (
                                <p className="text-xs text-muted-foreground">El atleta verá esa semana las series ajustadas y el aviso «Semana de descarga».</p>
                            )}
                            <p className="text-xs text-muted-foreground">Si es la semana en curso o una futura, al atleta le llega el aviso de que su entrenamiento ha cambiado.</p>
                        </div>
                    </div>
                )}

                {error && <p className="text-sm text-destructive">{error}</p>}

                <DialogFooter className="gap-2 sm:justify-between">
                    {program?.adjustment ? (
                        <Button variant="ghost" onClick={remove} disabled={saving}>Quitar ajuste</Button>
                    ) : <span />}
                    <div className="flex gap-2">
                        <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
                        <Button onClick={apply} disabled={saving || !program || Boolean(problem)}>
                            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            {program ? `Aplicar a la semana ${program.weekIndex}` : 'Aplicar'}
                        </Button>
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
