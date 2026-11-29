'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Loader2, Plus, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useToast } from '@/hooks/use-toast'
import { applySeasonBlockFill, deleteSeasonPhase, saveSeasonPhase } from '@/app/(coach)/coach/workspace/season-actions'
import { blockTemplateError, fillBlock } from '@/lib/season/block-template'
import { formatRir } from '@/lib/season/strength'
import { parseTargetInput } from '@/lib/season/volume'
import type { SeasonPhase, SeasonPhaseType, SeasonPlan, SeasonWeek, StrengthFocus } from '@/types/season'
import { PHASE_TYPES, PHASE_TYPE_LABEL, STRENGTH_FOCUS_HINT, STRENGTH_FOCUS_LABEL, WEEK_TYPE_META } from './season-meta'

// Editor de un bloque de la temporada (§4.6): nombre, tipo, semanas y enfoque
// de fuerza, y la plantilla que rellena las series, el RIR, las descargas y
// las series por grupo de sus semanas. Fase 2 (NXT-191).

export interface BlockDraft {
    phase: SeasonPhase | null
    fromWeek: number
    toWeek: number
}

const NO_FOCUS = 'none'

function parseNumber(text: string) {
    const value = String(text).trim().replace(',', '.')
    if (!value) return null
    if (!/^-?\d+(\.\d+)?$/.test(value)) return NaN
    return Number(value)
}

export function SeasonBlockDialog({ coachId, season, weeks, phases, muscleGroups, draft, onClose, onSaved }: {
    coachId: string
    season: SeasonPlan
    weeks: SeasonWeek[]
    phases: SeasonPhase[]
    muscleGroups: string[]
    draft: BlockDraft | null
    onClose: () => void
    onSaved: () => void | Promise<void>
}) {
    const { toast } = useToast()
    const [name, setName] = useState('')
    const [phaseType, setPhaseType] = useState<SeasonPhaseType>('base')
    const [focusText, setFocusText] = useState('')
    const [strengthFocus, setStrengthFocus] = useState<StrengthFocus | typeof NO_FOCUS>(NO_FOCUS)
    const [fromWeek, setFromWeek] = useState('1')
    const [toWeek, setToWeek] = useState('1')
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)

    // Plantilla
    const hasStrength = season.disciplines.includes('strength')
    const [startSets, setStartSets] = useState('')
    const [stepSets, setStepSets] = useState('0')
    const [rirFrom, setRirFrom] = useState('')
    const [rirTo, setRirTo] = useState('')
    const [deloadEvery, setDeloadEvery] = useState('')
    const [deloadPercent, setDeloadPercent] = useState('60')
    const [deloadRirPlus, setDeloadRirPlus] = useState('1')
    const [groupStarts, setGroupStarts] = useState<Array<{ group: string; sets: string }>>([])
    const [confirmOverwrite, setConfirmOverwrite] = useState(false)
    const [filling, setFilling] = useState(false)

    useEffect(() => {
        if (!draft) return
        const phase = draft.phase
        setName(phase?.name ?? '')
        setPhaseType(phase?.phaseType ?? 'base')
        setFocusText(phase?.focus ?? '')
        setStrengthFocus(phase?.strengthFocus ?? NO_FOCUS)
        setFromWeek(String(phase?.fromWeek ?? draft.fromWeek))
        setToWeek(String(phase?.toWeek ?? draft.toWeek))
        // Punto de partida de la plantilla: lo que ya pide la primera semana
        const first = weeks[(phase?.fromWeek ?? draft.fromWeek) - 1]
        const target = first?.disciplines.strength.target
        setStartSets(target?.target_sets != null ? String(target.target_sets) : '')
        const hint = phase?.strengthFocus ? STRENGTH_FOCUS_HINT[phase.strengthFocus] : null
        setStepSets(String(hint?.step ?? 0))
        setRirFrom(target?.target_rir != null ? formatRir(target.target_rir) : hint ? formatRir(hint.startRir) : '')
        setRirTo(hint ? formatRir(hint.endRir) : '')
        setDeloadEvery('')
        setDeloadPercent('60')
        setDeloadRirPlus('1')
        setGroupStarts(Object.entries(first?.muscleTargets ?? {}).map(([group, sets]) => ({ group, sets: String(sets) })))
        setConfirmOverwrite(false)
        setError(null)
    }, [draft, weeks])

    const chooseFocus = (value: string) => {
        setStrengthFocus(value as StrengthFocus | typeof NO_FOCUS)
        if (value === NO_FOCUS) return
        // Rellena la plantilla con la orientación del enfoque; el entrenador la cambia
        const hint = STRENGTH_FOCUS_HINT[value as StrengthFocus]
        setStepSets(String(hint.step))
        setRirFrom(formatRir(hint.startRir))
        setRirTo(formatRir(hint.endRir))
    }

    const from = Number(fromWeek)
    const to = Number(toWeek)
    const rangeValid = Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to >= from && to <= weeks.length
    const blockWeeks = rangeValid ? weeks.slice(from - 1, to) : []

    const template = useMemo(() => {
        const input = {
            weekCount: blockWeeks.length,
            startSets: parseNumber(startSets) ?? NaN,
            stepSets: parseNumber(stepSets) ?? 0,
            rirFrom: rirFrom.trim() ? parseTargetInput(rirFrom, 'rir') : null,
            rirTo: rirTo.trim() ? parseTargetInput(rirTo, 'rir') : null,
            deloadEvery: deloadEvery.trim() ? parseNumber(deloadEvery) : null,
            deloadPercent: parseNumber(deloadPercent) ?? NaN,
            deloadRirPlus: parseNumber(deloadRirPlus) ?? 0,
        }
        if (!startSets.trim()) return { error: null, rows: [] }
        if ([input.rirFrom, input.rirTo].some((value) => Number.isNaN(value))) return { error: 'El RIR va de 0 a 10 en medios (1,5).', rows: [] }
        const problem = blockTemplateError(input as any)
        if (problem) return { error: problem, rows: [] }
        const groups: Record<string, number> = {}
        for (const entry of groupStarts) {
            const sets = parseNumber(entry.sets)
            if (sets === null) continue
            if (!Number.isInteger(sets) || sets < 0) return { error: `Revisa las series de ${entry.group}.`, rows: [] }
            groups[entry.group] = sets
        }
        const rows = fillBlock({
            ...(input as any),
            groups,
            weeks: blockWeeks.map((week) => ({
                weekStart: week.weekStart,
                weekType: week.weekType,
                hasTargets: (week.disciplines.strength.target?.target_sets ?? null) !== null
                    || (week.disciplines.strength.target?.target_rir ?? null) !== null
                    || Object.keys(week.muscleTargets).length > 0,
            })),
        })
        return { error: null, rows }
    }, [blockWeeks, startSets, stepSets, rirFrom, rirTo, deloadEvery, deloadPercent, deloadRirPlus, groupStarts])

    const overwrites = template.rows.filter((row) => row.overwrites || row.typeChanges).length
    const freeGroups = muscleGroups.filter((group) => !groupStarts.some((entry) => entry.group === group))

    const saveBlock = async () => {
        setError(null)
        if (!rangeValid) return setError(`Las semanas van de 1 a ${weeks.length}.`)
        setSaving(true)
        const result = await saveSeasonPhase({
            coachId,
            seasonId: season.id,
            phase: {
                id: draft?.phase?.id,
                name: name.trim(),
                phaseType,
                fromWeek: from,
                toWeek: to,
                focus: focusText.trim() || null,
                strengthFocus: strengthFocus === NO_FOCUS ? null : strengthFocus,
            },
        })
        setSaving(false)
        if (!result.success) return setError(result.error)
        toast({ title: draft?.phase ? 'Bloque guardado' : 'Bloque creado' })
        await onSaved()
        onClose()
    }

    const removeBlock = async () => {
        if (!draft?.phase) return
        setSaving(true)
        const result = await deleteSeasonPhase({ coachId, seasonId: season.id, phaseId: draft.phase.id })
        setSaving(false)
        if (!result.success) return setError(result.error)
        toast({ title: 'Bloque quitado', description: 'Los objetivos de sus semanas no cambian.' })
        await onSaved()
        onClose()
    }

    const fillWeeks = async () => {
        if (!template.rows.length) return
        if (overwrites > 0 && !confirmOverwrite) return setError('Confirma que quieres cambiar las semanas marcadas.')
        setFilling(true)
        const result = await applySeasonBlockFill({
            coachId,
            weeks: template.rows.map((row) => ({
                seasonWeekId: blockWeeks.find((week) => week.weekStart === row.weekStart)!.id,
                weekType: row.weekType as SeasonWeek['weekType'],
                sets: row.sets,
                rir: row.rir,
                groups: row.groups,
            })),
        })
        setFilling(false)
        if (!result.success) return setError(result.error)
        toast({ title: 'Semanas rellenadas', description: `${template.rows.length} semanas del bloque.` })
        await onSaved()
    }

    const overlapping = rangeValid
        ? phases.find((phase) => phase.id !== draft?.phase?.id && phase.fromWeek <= to && phase.toWeek >= from)
        : null

    return (
        <Dialog open={draft !== null} onOpenChange={(open) => { if (!open) onClose() }}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{draft?.phase ? `Bloque «${draft.phase.name}»` : 'Nuevo bloque'}</DialogTitle>
                    <DialogDescription>
                        Un bloque agrupa semanas con un mismo objetivo. Su enfoque de fuerza orienta la plantilla, que rellena las semanas de una vez; después las retocas en la rejilla.
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                            <Label htmlFor="block-name">Nombre</Label>
                            <Input id="block-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Construcción" />
                        </div>
                        <div className="space-y-1.5">
                            <Label>Tipo de bloque</Label>
                            <Select value={phaseType} onValueChange={(value) => setPhaseType(value as SeasonPhaseType)}>
                                <SelectTrigger><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    {PHASE_TYPES.map((type) => <SelectItem key={type} value={type}>{PHASE_TYPE_LABEL[type]}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>
                        {hasStrength && (
                            <div className="space-y-1.5">
                                <Label>Enfoque de fuerza</Label>
                                <Select value={strengthFocus} onValueChange={chooseFocus}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value={NO_FOCUS}>Sin enfoque</SelectItem>
                                        {(Object.keys(STRENGTH_FOCUS_LABEL) as StrengthFocus[]).map((focus) => (
                                            <SelectItem key={focus} value={focus}>{STRENGTH_FOCUS_LABEL[focus]}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                {strengthFocus !== NO_FOCUS && <p className="text-xs text-muted-foreground">{STRENGTH_FOCUS_HINT[strengthFocus].hint}</p>}
                            </div>
                        )}
                        <div className="space-y-1.5">
                            <Label>Semanas</Label>
                            <div className="flex items-center gap-2">
                                <Input aria-label="Primera semana" type="number" min={1} max={weeks.length} value={fromWeek} onChange={(e) => setFromWeek(e.target.value)} className="tabular-nums" />
                                <span className="text-sm text-muted-foreground">a</span>
                                <Input aria-label="Última semana" type="number" min={1} max={weeks.length} value={toWeek} onChange={(e) => setToWeek(e.target.value)} className="tabular-nums" />
                            </div>
                            {overlapping && <p className="text-xs text-destructive">Se solapa con «{overlapping.name}» (S{overlapping.fromWeek}-S{overlapping.toWeek}).</p>}
                        </div>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="block-focus">Notas del bloque</Label>
                        <Input id="block-focus" value={focusText} onChange={(e) => setFocusText(e.target.value)} placeholder="Opcional: qué se busca en este bloque" />
                    </div>

                    {hasStrength && (
                        <div className="space-y-3 rounded-xl border border-border/70 p-3">
                            <div>
                                <p className="text-sm font-semibold">Rellenar las semanas del bloque</p>
                                <p className="text-xs text-muted-foreground">
                                    Escribe las series de la primera semana y cómo suben; el RIR va de un valor a otro. Las semanas de descarga parten de la anterior.
                                </p>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="flex items-center gap-2 text-sm">
                                    <span className="w-16 shrink-0 text-muted-foreground">Series</span>
                                    <Input aria-label="Series de la primera semana" inputMode="numeric" value={startSets} onChange={(e) => setStartSets(e.target.value)} placeholder="50" className="w-20 text-right tabular-nums" />
                                    <span className="text-muted-foreground">y suben</span>
                                    <Input aria-label="Series que suben por semana" inputMode="numeric" value={stepSets} onChange={(e) => setStepSets(e.target.value)} className="w-16 text-right tabular-nums" />
                                </div>
                                <div className="flex items-center gap-2 text-sm">
                                    <span className="w-16 shrink-0 text-muted-foreground">RIR</span>
                                    <span className="text-muted-foreground">de</span>
                                    <Input aria-label="RIR de la primera semana" inputMode="decimal" value={rirFrom} onChange={(e) => setRirFrom(e.target.value)} placeholder="3" className="w-16 text-right tabular-nums" />
                                    <span className="text-muted-foreground">a</span>
                                    <Input aria-label="RIR de la última semana" inputMode="decimal" value={rirTo} onChange={(e) => setRirTo(e.target.value)} placeholder="1" className="w-16 text-right tabular-nums" />
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-sm sm:col-span-2">
                                    <span className="w-16 shrink-0 text-muted-foreground">Descarga</span>
                                    <span className="text-muted-foreground">cada</span>
                                    <Input aria-label="Descarga cada cuántas semanas" inputMode="numeric" value={deloadEvery} onChange={(e) => setDeloadEvery(e.target.value)} placeholder="—" className="w-14 text-right tabular-nums" />
                                    <span className="text-muted-foreground">semanas · al</span>
                                    <Input aria-label="Porcentaje de series en la descarga" inputMode="numeric" value={deloadPercent} onChange={(e) => setDeloadPercent(e.target.value)} className="w-16 text-right tabular-nums" />
                                    <span className="text-muted-foreground">% de las series · RIR +</span>
                                    <Input aria-label="RIR que sube en la descarga" inputMode="decimal" value={deloadRirPlus} onChange={(e) => setDeloadRirPlus(e.target.value)} className="w-14 text-right tabular-nums" />
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <p className="text-xs font-medium text-muted-foreground">Series por grupo en la primera semana (opcional; suben y bajan como el total)</p>
                                {groupStarts.map((entry, index) => (
                                    <div key={entry.group} className="flex items-center gap-2 text-sm">
                                        <span className="min-w-0 flex-1 truncate">{entry.group}</span>
                                        <Input
                                            aria-label={`Series de ${entry.group} en la primera semana`}
                                            inputMode="numeric"
                                            value={entry.sets}
                                            onChange={(e) => setGroupStarts((current) => current.map((item, i) => (i === index ? { ...item, sets: e.target.value } : item)))}
                                            className="w-20 text-right tabular-nums"
                                        />
                                        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`Quitar ${entry.group}`} onClick={() => setGroupStarts((current) => current.filter((_, i) => i !== index))}>
                                            <X className="h-4 w-4" />
                                        </Button>
                                    </div>
                                ))}
                                {freeGroups.length > 0 && (
                                    <Select value="" onValueChange={(group) => setGroupStarts((current) => [...current, { group, sets: '' }])}>
                                        <SelectTrigger className="h-8 w-48 text-xs"><Plus className="mr-1 h-3.5 w-3.5" /><SelectValue placeholder="Añadir grupo" /></SelectTrigger>
                                        <SelectContent>
                                            {freeGroups.map((group) => <SelectItem key={group} value={group}>{group}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                )}
                            </div>

                            {template.error && <p className="text-xs text-destructive">{template.error}</p>}
                            {template.rows.length > 0 && (
                                <div className="space-y-2">
                                    <p className="text-xs font-medium text-muted-foreground">Vista previa</p>
                                    <div className="flex flex-wrap gap-1.5">
                                        {template.rows.map((row, index) => {
                                            const week = blockWeeks[index]
                                            return (
                                                <div
                                                    key={row.weekStart}
                                                    className={cn(
                                                        'rounded-lg border px-2 py-1 text-xs tabular-nums',
                                                        row.deload ? 'border-sky-500/40 bg-sky-500/[0.06]' : 'border-border/70',
                                                        (row.overwrites || row.typeChanges) && 'ring-1 ring-amber-500/60'
                                                    )}
                                                    title={row.overwrites ? 'Esta semana ya tiene objetivos: se cambian' : row.typeChanges ? `Pasa de ${WEEK_TYPE_META[week.weekType].label.toLowerCase()} a ${WEEK_TYPE_META[row.weekType as SeasonWeek['weekType']].label.toLowerCase()}` : undefined}
                                                >
                                                    <span className="font-semibold">S{week.weekNumber}</span>
                                                    {row.deload && <span className="ml-1 text-sky-700 dark:text-sky-400">descarga</span>}
                                                    <span className="ml-1">{row.sets}</span>
                                                    {row.rir !== null && <span className="text-muted-foreground"> · RIR {formatRir(row.rir)}</span>}
                                                </div>
                                            )
                                        })}
                                    </div>
                                    {overwrites > 0 && (
                                        <label className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400">
                                            <input type="checkbox" checked={confirmOverwrite} onChange={(e) => setConfirmOverwrite(e.target.checked)} className="mt-0.5" />
                                            <span>
                                                <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                                                {overwrites === 1 ? '1 semana ya tiene' : `${overwrites} semanas ya tienen`} objetivos o cambian de tipo (marcadas). Cambiarlas.
                                                Las sesiones y las notas no se tocan.
                                            </span>
                                        </label>
                                    )}
                                    <Button size="sm" variant="secondary" onClick={fillWeeks} disabled={filling || (overwrites > 0 && !confirmOverwrite)}>
                                        {filling && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                        Rellenar semanas
                                    </Button>
                                </div>
                            )}
                        </div>
                    )}

                    {error && <p className="text-sm text-destructive">{error}</p>}
                </div>

                <DialogFooter className="gap-2 sm:justify-between">
                    {draft?.phase ? (
                        <Button variant="ghost" className="text-destructive" onClick={removeBlock} disabled={saving}>
                            <Trash2 className="mr-2 h-4 w-4" />Quitar bloque
                        </Button>
                    ) : <span />}
                    <div className="flex gap-2">
                        <Button variant="outline" onClick={onClose} disabled={saving}>Cerrar</Button>
                        <Button onClick={saveBlock} disabled={saving || !name.trim() || !rangeValid || Boolean(overlapping)}>
                            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            {draft?.phase ? 'Guardar bloque' : 'Crear bloque'}
                        </Button>
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
