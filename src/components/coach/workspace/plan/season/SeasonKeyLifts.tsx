'use client'

import { useMemo, useState } from 'react'
import { Loader2, Pencil, Plus, Target, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useToast } from '@/hooks/use-toast'
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog'
import { normalizeExerciseName } from '@/lib/training/exercise-catalog'
import { MAX_KEY_LIFTS } from '@/lib/season/key-lifts'
import { deleteSeasonKeyLift, saveSeasonKeyLift } from '@/app/(coach)/coach/workspace/season-actions'
import type { KeyLiftBest, SeasonKeyLift, SeasonPlan, SeasonWeek } from '@/types/season'
import { WEEK_TYPE_META, dayLabel } from './season-meta'

// Levantamientos clave de la temporada (§2.2, fase 4, NXT-193): de 1 a 3
// ejercicios de la biblioteca con un e1RM objetivo en una semana. Lo conseguido
// es el mejor e1RM con la regla de Analítica (Epley, 1 a 12 reps), solo con
// series de la app.

const STATUS_META: Record<SeasonKeyLift['status'], { label: string; className: string }> = {
    reached: { label: 'Conseguido', className: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' },
    pending: { label: 'En camino', className: 'bg-muted text-muted-foreground' },
    missed: { label: 'No llegó', className: 'bg-amber-500/10 text-amber-700 dark:text-amber-400' },
}

export function formatKg(value: number | null | undefined) {
    return value === null || value === undefined ? '—' : `${value.toLocaleString('es-ES', { maximumFractionDigits: 1 })} kg`
}

export function bestLabel(best: KeyLiftBest | null) {
    return best ? `${formatKg(best.e1rm)} (${best.weightKg.toLocaleString('es-ES')} × ${best.reps}, ${dayLabel(best.date)})` : 'sin series'
}

interface Draft {
    id?: string
    exerciseId: string
    exerciseName: string
    weekStart: string
    target: string
    note: string
}

function KeyLiftDialog({ coachId, season, weeks, keyLifts, draft, onClose, onSaved }: {
    coachId: string
    season: SeasonPlan
    weeks: SeasonWeek[]
    keyLifts: SeasonKeyLift[]
    draft: Draft | null
    onClose: () => void
    onSaved: () => void | Promise<void>
}) {
    const { toast } = useToast()
    const { exercises, loading: catalogLoading } = useExerciseCatalog()
    const [form, setForm] = useState<Draft | null>(draft)
    const [query, setQuery] = useState('')
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)

    // Se reinicia cada vez que se abre con otro borrador
    const [lastDraft, setLastDraft] = useState<Draft | null>(draft)
    if (draft !== lastDraft) {
        setLastDraft(draft)
        setForm(draft)
        setQuery('')
        setError(null)
    }

    const matches = useMemo(() => {
        const text = normalizeExerciseName(query)
        if (!text) return []
        return exercises
            .filter((exercise) => normalizeExerciseName(exercise.name).includes(text) || (exercise.aliases ?? []).some((alias) => alias.includes(text)))
            .slice(0, 8)
    }, [exercises, query])

    const usedExercises = new Set(keyLifts.filter((lift) => lift.id !== form?.id).map((lift) => lift.exerciseId))
    const newExercise = form?.exerciseId && !usedExercises.has(form.exerciseId)
    const overLimit = Boolean(newExercise && usedExercises.size >= MAX_KEY_LIFTS)

    const save = async () => {
        if (!form) return
        const target = Number(form.target.replace(',', '.'))
        if (!form.exerciseId) return setError('Elige un ejercicio de la biblioteca.')
        if (!(target > 0 && target <= 1000)) return setError('El e1RM objetivo va de 1 a 1000 kg.')
        setSaving(true)
        const result = await saveSeasonKeyLift({
            coachId,
            seasonId: season.id,
            keyLift: { id: form.id, exerciseId: form.exerciseId, weekStart: form.weekStart, target, note: form.note.trim() || null },
        })
        setSaving(false)
        if (!result.success) return setError(result.error)
        toast({ title: form.id ? 'Levantamiento guardado' : 'Levantamiento añadido' })
        await onSaved()
        onClose()
    }

    return (
        <Dialog open={draft !== null} onOpenChange={(open) => { if (!open) onClose() }}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>{form?.id ? 'Levantamiento clave' : 'Nuevo levantamiento clave'}</DialogTitle>
                    <DialogDescription>
                        Un e1RM objetivo para una semana de la temporada (final de un bloque o semana de test). Lo conseguido sale de las series que registra el atleta en la app.
                    </DialogDescription>
                </DialogHeader>
                {form && (
                    <div className="space-y-4">
                        <div className="space-y-1.5">
                            <Label htmlFor="key-lift-exercise">Ejercicio de la biblioteca</Label>
                            {form.exerciseId ? (
                                <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-sm">
                                    <span className="truncate font-medium">{form.exerciseName}</span>
                                    <button type="button" className="text-xs text-primary hover:underline" onClick={() => setForm({ ...form, exerciseId: '', exerciseName: '' })}>Cambiar</button>
                                </div>
                            ) : (
                                <>
                                    <Input id="key-lift-exercise" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={catalogLoading ? 'Cargando la biblioteca…' : 'Busca: sentadilla, press banca…'} />
                                    {matches.length > 0 && (
                                        <ul className="max-h-48 overflow-y-auto rounded-lg border border-border/70">
                                            {matches.map((exercise) => (
                                                <li key={exercise.id}>
                                                    <button
                                                        type="button"
                                                        onClick={() => setForm({ ...form, exerciseId: exercise.id, exerciseName: exercise.name })}
                                                        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted"
                                                    >
                                                        <span className="truncate">{exercise.name}</span>
                                                        <span className="shrink-0 text-xs text-muted-foreground">{exercise.primary_group}</span>
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </>
                            )}
                            {overLimit && <p className="text-xs text-destructive">La temporada ya tiene {MAX_KEY_LIFTS} levantamientos clave.</p>}
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                                <Label>Semana</Label>
                                <Select value={form.weekStart} onValueChange={(weekStart) => setForm({ ...form, weekStart })}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        {weeks.map((week) => (
                                            <SelectItem key={week.id} value={week.weekStart}>
                                                S{week.weekNumber} · {dayLabel(week.weekStart)}{week.weekType !== 'carga' ? ` · ${WEEK_TYPE_META[week.weekType].label}` : ''}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="key-lift-target">e1RM objetivo</Label>
                                <div className="relative">
                                    <Input id="key-lift-target" inputMode="decimal" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} placeholder="140" className="pr-9 text-right tabular-nums" />
                                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">kg</span>
                                </div>
                            </div>
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="key-lift-note">Nota (opcional; el atleta no la ve)</Label>
                            <Input id="key-lift-note" value={form.note} maxLength={300} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Test de 3RM en la semana 8" />
                        </div>
                        {error && <p className="text-sm text-destructive">{error}</p>}
                    </div>
                )}
                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
                    <Button onClick={save} disabled={saving || !form?.exerciseId || overLimit}>
                        {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Guardar
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

export function SeasonKeyLifts({ coachId, season, weeks, keyLifts, onChanged }: {
    coachId: string
    season: SeasonPlan
    weeks: SeasonWeek[]
    keyLifts: SeasonKeyLift[]
    onChanged: () => void | Promise<void>
}) {
    const { toast } = useToast()
    const [draft, setDraft] = useState<Draft | null>(null)
    const [removing, setRemoving] = useState<string | null>(null)
    const exerciseCount = new Set(keyLifts.map((lift) => lift.exerciseId)).size
    // Por defecto, la primera semana de test (o la última de la temporada)
    const defaultWeek = weeks.find((week) => week.weekType === 'test')?.weekStart ?? weeks[weeks.length - 1]?.weekStart ?? ''

    const remove = async (lift: SeasonKeyLift) => {
        setRemoving(lift.id)
        const result = await deleteSeasonKeyLift({ coachId, seasonId: season.id, keyLiftId: lift.id })
        setRemoving(null)
        if (!result.success) return toast({ title: 'No se pudo quitar', description: result.error, variant: 'destructive' })
        await onChanged()
    }

    return (
        <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
            <KeyLiftDialog coachId={coachId} season={season} weeks={weeks} keyLifts={keyLifts} draft={draft} onClose={() => setDraft(null)} onSaved={onChanged} />
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-2">
                <div>
                    <h3 className="font-semibold">Levantamientos clave</h3>
                    <p className="text-xs text-muted-foreground">e1RM objetivo (Epley, series de 1 a 12 reps registradas en la app). Hasta {MAX_KEY_LIFTS} ejercicios.</p>
                </div>
                <Button
                    size="sm"
                    variant="outline"
                    className="rounded-full"
                    onClick={() => setDraft({ exerciseId: '', exerciseName: '', weekStart: defaultWeek, target: '', note: '' })}
                >
                    <Plus className="mr-1 h-4 w-4" />Añadir
                </Button>
            </div>
            {keyLifts.length === 0 ? (
                <p className="px-4 py-3 text-sm text-muted-foreground">Sin levantamientos clave. Añade, por ejemplo, el e1RM de sentadilla que quieres al final del bloque de fuerza.</p>
            ) : (
                <ul className="divide-y divide-border/60">
                    {keyLifts.map((lift) => (
                        <li key={lift.id} className="flex flex-wrap items-start gap-3 px-4 py-2.5">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-500/10 text-red-600 dark:text-red-400"><Target className="h-4 w-4" /></span>
                            <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold">
                                    {lift.exerciseName}
                                    <span className="font-normal text-muted-foreground"> · S{lift.weekNumber} ({dayLabel(lift.weekStart)})</span>
                                </p>
                                <p className="text-xs text-muted-foreground tabular-nums">
                                    Objetivo <span className="font-semibold text-foreground">{formatKg(lift.target)}</span>
                                    {' · '}mejor en la temporada {bestLabel(lift.untilWeek)}
                                    {lift.percent !== null ? ` · ${lift.percent} %` : ''}
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                    {lift.timing !== 'future' ? `En su semana: ${bestLabel(lift.inWeek)} · ` : ''}Antes de la temporada: {bestLabel(lift.baseline)}
                                </p>
                            </div>
                            <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', STATUS_META[lift.status].className)}>{STATUS_META[lift.status].label}</span>
                            <div className="flex gap-1">
                                <Button
                                    variant="ghost" size="icon" className="h-8 w-8" aria-label={`Editar ${lift.exerciseName}`}
                                    onClick={() => setDraft({ id: lift.id, exerciseId: lift.exerciseId, exerciseName: lift.exerciseName, weekStart: lift.weekStart, target: String(lift.target).replace('.', ','), note: lift.note ?? '' })}
                                >
                                    <Pencil className="h-4 w-4" />
                                </Button>
                                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Quitar ${lift.exerciseName}`} disabled={removing === lift.id} onClick={() => remove(lift)}>
                                    {removing === lift.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                                </Button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {exerciseCount >= MAX_KEY_LIFTS && (
                <p className="border-t border-border/60 px-4 py-1.5 text-[11px] text-muted-foreground">Ya hay {MAX_KEY_LIFTS} ejercicios: puedes añadir otra semana objetivo a uno de ellos.</p>
            )}
        </div>
    )
}
