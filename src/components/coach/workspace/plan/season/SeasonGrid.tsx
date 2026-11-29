'use client'

import { useEffect, useState } from 'react'
import { CalendarDays, Copy, MoreHorizontal, Percent, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import {
    deviationStatus, formatAmount, parseTargetInput, targetAmount, targetInputValue,
} from '@/lib/season/volume'
import { formatRir, rirStatus } from '@/lib/season/strength'
import { SEASON_STRENGTH_ENABLED } from '@/lib/season/strength-flag'
import type { SeasonTargetChange } from '@/app/(coach)/coach/workspace/season-actions'
import type { SeasonDiscipline, SeasonMeasure, SeasonPlan, SeasonWeek, SeasonWeekType } from '@/types/season'
import { DEVIATION_TEXT, DISCIPLINE_META, MEASURE_LABEL, WEEK_TYPES, WEEK_TYPE_META, dayLabel, seasonColumns } from './season-meta'

const UNIT_SUFFIX: Record<SeasonMeasure, string> = { minutes: 'h', km: 'km', sessions: 'ses', sets: 'ser', rir: '' }

function TargetCell({ value, measure, label, onSave }: {
    value: number | null
    measure: SeasonMeasure
    label: string
    onSave: (value: number | null) => void
}) {
    const [text, setText] = useState(() => targetInputValue(value, measure))
    useEffect(() => { setText(targetInputValue(value, measure)) }, [value, measure])
    const parsed = parseTargetInput(text, measure)
    const invalid = Number.isNaN(parsed)

    const commit = () => {
        if (invalid) { setText(targetInputValue(value, measure)); return }
        if (parsed !== value) onSave(parsed)
    }

    return (
        <div className="relative">
            <Input
                aria-label={label}
                inputMode="decimal"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                    if (e.key === 'Escape') { setText(targetInputValue(value, measure)); (e.target as HTMLInputElement).blur() }
                }}
                placeholder="—"
                className={cn('h-8 pr-8 text-right text-sm font-semibold tabular-nums', invalid && 'border-destructive')}
            />
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">{UNIT_SUFFIX[measure]}</span>
        </div>
    )
}

/** Texto corto de una cantidad en la celda: «3 h 30», «54», «RIR 2» → «2» */
function shortAmount(value: number | null | undefined, measure: SeasonMeasure) {
    if (measure === 'rir') return formatRir(value)
    if (measure === 'sets' || measure === 'sessions') return String(Number(value) || 0)
    return formatAmount(value ?? 0, measure)
}

function CellReading({ week, discipline, measure }: { week: SeasonWeek; discipline: SeasonDiscipline; measure: SeasonMeasure }) {
    const cell = week.disciplines[discipline]
    const target = targetAmount(cell.target, measure)
    const planned = measure === 'rir' ? cell.planned.rir ?? null : Number(cell.planned[measure] ?? 0)
    const done = measure === 'rir' ? cell.done.rir ?? null : Number(cell.done[measure] ?? 0)
    // Con el interruptor apagado, la fuerza se lee como antes: solo sesiones
    const isStrength = discipline === 'strength' && SEASON_STRENGTH_ENABLED
    const noStrength = isStrength && cell.planned.sessions === 0
    const plannedStatus = measure === 'rir' ? rirStatus(target, planned) : deviationStatus(target, planned)
    const doneStatus = measure === 'rir' ? rirStatus(target ?? planned, done) : deviationStatus(Number(planned) || target, done)
    const estimated = measure === 'sets' ? cell.doneEstimated ?? 0 : 0
    const missing = isStrength ? 0 : cell.doneMissingData

    let plannedText: string
    let plannedClass: string
    if (isStrength && noStrength) {
        // Sin sesiones de fuerza esa semana: solo la columna de sesiones lo dice
        plannedText = measure === 'sessions' ? (week.timing === 'future' ? 'Sin programa aún' : 'Sin programa') : '—'
        plannedClass = week.timing === 'future' || measure !== 'sessions' || target === null ? 'text-muted-foreground' : DEVIATION_TEXT.empty
    } else if (measure === 'rir' && planned === null) {
        plannedText = 'Sin RIR'
        plannedClass = 'text-muted-foreground'
    } else if (measure !== 'rir' && plannedStatus === 'empty') {
        plannedText = week.timing === 'future' ? 'Sin sesiones aún' : 'Sin planificar'
        // En el futuro, sin sesiones todavía no es un error: aún hay tiempo para rellenarla
        plannedClass = week.timing === 'future' ? 'text-muted-foreground' : DEVIATION_TEXT.empty
    } else {
        plannedText = `Prog. ${isStrength ? shortAmount(planned, measure) : formatAmount(planned, measure)}`
        plannedClass = DEVIATION_TEXT[plannedStatus]
    }

    const doneText = measure === 'rir' && done === null
        ? 'Hecho —'
        : `Hecho ${isStrength ? shortAmount(done, measure) : formatAmount(done, measure)}`
    const doneTitle = missing
        ? `${missing} sesión(es) hechas sin duración ni distancia`
        : estimated ? `${estimated} serie(s) con la fecha estimada (antes del 24-10-2026)` : 'Realizado'

    const adjustments = isStrength && measure === 'sessions' ? cell.adjustments ?? [] : []
    return (
        <div className="mt-1 space-y-0.5 text-[11px] leading-tight">
            <p className={cn('truncate', plannedClass)} title="Programado en el calendario">{plannedText}</p>
            {adjustments.length > 0 && (
                <p className="truncate text-sky-700 dark:text-sky-400" title={adjustments.join('\n')}>Ajustada</p>
            )}
            {week.timing !== 'future' && (
                <p
                    className={cn('truncate', week.timing === 'current' || (measure === 'rir' && done === null) ? 'text-muted-foreground' : DEVIATION_TEXT[doneStatus])}
                    title={doneTitle}
                >
                    {doneText}{week.timing === 'current' ? '…' : ''}{missing || estimated ? ' *' : ''}
                </p>
            )}
        </div>
    )
}

/** Programado y hecho de un grupo muscular (vista «Por grupo», fase 2) */
function GroupReading({ week, group }: { week: SeasonWeek; group: string }) {
    const target = week.muscleTargets[group] ?? null
    const volume = week.disciplines.strength.groups?.[group]
    const planned = volume?.planned ?? 0
    const done = volume?.done ?? 0
    const plannedStatus = deviationStatus(target, planned)
    const doneStatus = deviationStatus(planned || target, done)
    return (
        <div className="mt-1 space-y-0.5 text-[11px] leading-tight">
            <p className={cn('truncate', planned === 0 && (week.timing === 'future' || target === null) ? 'text-muted-foreground' : DEVIATION_TEXT[plannedStatus])} title="Series programadas de este grupo">
                {planned === 0 ? '—' : `Prog. ${planned}`}{volume?.days ? <span className="text-muted-foreground"> · {volume.days} d</span> : null}
            </p>
            {week.timing !== 'future' && (
                <p className={cn('truncate', week.timing === 'current' ? 'text-muted-foreground' : DEVIATION_TEXT[doneStatus])} title="Series registradas de este grupo">
                    Hecho {done}{week.timing === 'current' ? '…' : ''}
                </p>
            )}
        </div>
    )
}

/** Suma de las series por grupo de una semana, para compararla con el total */
function groupSum(week: SeasonWeek) {
    return Object.values(week.muscleTargets).reduce((sum, value) => sum + value, 0)
}

export function SeasonGrid({ season, weeks, groups, onTargetsChange, onWeekTypeChange, onOpenWeek, onAdjustWeek }: {
    season: SeasonPlan
    weeks: SeasonWeek[]
    /** Fase 3: abre «Ajustar la semana» del programa de fuerza */
    onAdjustWeek?: (week: SeasonWeek) => void
    /** Vista «Por grupo» (fase 2): grupos musculares que se enseñan en lugar de sesiones y RIR */
    groups?: string[]
    onTargetsChange: (changes: SeasonTargetChange[]) => void
    onWeekTypeChange: (week: SeasonWeek, weekType: SeasonWeekType) => void
    onOpenWeek: (week: SeasonWeek) => void
}) {
    const disciplines = season.disciplines
    const columns = seasonColumns(season, { groups })
    const groupMode = Boolean(groups)
    // Copiar y reescalar llevan también las series por grupo que tenga la semana
    const hasStrength = SEASON_STRENGTH_ENABLED && disciplines.includes('strength')
    // Segunda fila de cabecera solo si alguna disciplina tiene varias columnas (fuerza: sesiones, series y RIR)
    const twoHeaderRows = columns.some((column) => column.grouped)

    const copyToNext = (index: number, all: boolean) => {
        const source = weeks[index]
        const targetsWeeks = all ? weeks.slice(index + 1) : weeks.slice(index + 1, index + 2)
        const allColumns = seasonColumns(season)
        const changes: SeasonTargetChange[] = targetsWeeks.flatMap((week) => [
            ...allColumns.map(({ discipline, measure }) => (
                { seasonWeekId: week.id, discipline, measure, value: targetAmount(source.disciplines[discipline].target, measure) }
            )),
            ...(hasStrength
                ? [...new Set([...Object.keys(source.muscleTargets), ...Object.keys(week.muscleTargets)])].map((muscleGroup) => ({
                    seasonWeekId: week.id, discipline: 'strength' as const, measure: 'sets' as const, muscleGroup, value: source.muscleTargets[muscleGroup] ?? null,
                }))
                : []),
        ])
        if (changes.length) onTargetsChange(changes)
    }

    const [rescaleIndex, setRescaleIndex] = useState<number | null>(null)
    const [rescalePercent, setRescalePercent] = useState('-10')
    const parsedPercent = Number(rescalePercent.replace(',', '.').replace('%', '').trim())
    const validPercent = rescalePercent.trim() !== '' && Number.isFinite(parsedPercent) && parsedPercent > -100 && parsedPercent <= 200

    const rescaleFrom = (index: number, percent: number) => {
        const factor = 1 + percent / 100
        // El RIR no se reescala: es intensidad, no volumen. Las series por grupo, como el total.
        const changes: SeasonTargetChange[] = weeks.slice(index).flatMap((week) => [
            ...seasonColumns(season).filter(({ measure }) => measure !== 'rir').flatMap(({ discipline, measure }) => {
                const current = targetAmount(week.disciplines[discipline].target, measure)
                if (current === null) return []
                const scaled = measure === 'minutes'
                    ? Math.round((current * factor) / 5) * 5
                    : measure === 'km' ? Math.round(current * factor * 10) / 10 : Math.round(current * factor)
                return [{ seasonWeekId: week.id, discipline, measure, value: Math.max(0, scaled) }]
            }),
            ...(hasStrength
                ? Object.entries(week.muscleTargets).map(([muscleGroup, sets]) => ({
                    seasonWeekId: week.id, discipline: 'strength' as const, measure: 'sets' as const, muscleGroup, value: Math.max(0, Math.round(sets * factor)),
                }))
                : []),
        ])
        if (changes.length) onTargetsChange(changes)
    }

    return (
        <>
        <Dialog open={rescaleIndex !== null} onOpenChange={(open) => { if (!open) setRescaleIndex(null) }}>
            <DialogContent className="sm:max-w-sm">
                <DialogHeader>
                    <DialogTitle>Reescalar desde la semana {rescaleIndex !== null ? weeks[rescaleIndex]?.weekNumber : ''}</DialogTitle>
                    <DialogDescription>
                        Sube o baja todos los objetivos desde esta semana hasta el final, sin tocar las sesiones. El tiempo se redondea a 5 min{SEASON_STRENGTH_ENABLED ? ' y el RIR no cambia' : ''}.
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-1.5">
                    <Label htmlFor="season-rescale">Cambio (%)</Label>
                    <Input id="season-rescale" inputMode="decimal" value={rescalePercent} onChange={(e) => setRescalePercent(e.target.value)} />
                    <p className="text-xs text-muted-foreground">Negativo para bajar (p. ej. -15), positivo para subir.</p>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={() => setRescaleIndex(null)}>Cancelar</Button>
                    <Button
                        disabled={!validPercent}
                        onClick={() => {
                            if (rescaleIndex !== null && validPercent) rescaleFrom(rescaleIndex, parsedPercent)
                            setRescaleIndex(null)
                        }}
                    >
                        Aplicar
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
        <div className="relative overflow-x-auto rounded-2xl border border-border/70 bg-card shadow-sm">
            <table className="w-full border-collapse text-sm" style={{ minWidth: Math.max(640, 160 + columns.length * 112) }}>
                <thead>
                    <tr className={cn('text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground', !twoHeaderRows && 'border-b border-border/60')}>
                        <th rowSpan={twoHeaderRows ? 2 : 1} className={cn('sticky left-0 z-10 w-36 bg-card px-3 py-2 align-bottom', twoHeaderRows && 'border-b border-border/60')}>Semana</th>
                        {disciplines.map((discipline) => {
                            const meta = DISCIPLINE_META[discipline]
                            const Icon = meta.icon
                            const span = columns.filter((column) => column.discipline === discipline).length
                            return (
                                <th key={discipline} colSpan={span} className={cn('px-2', twoHeaderRows ? 'pt-2' : 'py-2', span > 1 && 'border-l border-border/40')}>
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className={cn('flex h-5 w-5 items-center justify-center rounded', meta.chipClass)}><Icon className="h-3 w-3" /></span>
                                        {meta.label}
                                    </span>
                                </th>
                            )
                        })}
                        <th rowSpan={twoHeaderRows ? 2 : 1} className={cn('w-10 px-2 py-2', twoHeaderRows && 'border-b border-border/60')}><span className="sr-only">Acciones</span></th>
                    </tr>
                    {twoHeaderRows && (
                        <tr className="border-b border-border/60 text-left text-[10px] font-medium text-muted-foreground">
                            {columns.map(({ discipline, measure, muscleGroup, first, grouped }) => (
                                <th key={`${discipline}-${measure}-${muscleGroup ?? ''}`} className={cn('px-2 pb-1.5 pt-0.5 font-medium normal-case', grouped && first && 'border-l border-border/40')}>
                                    {muscleGroup ?? (groupMode && discipline === 'strength' ? 'Series (total)' : MEASURE_LABEL[measure])}
                                </th>
                            ))}
                        </tr>
                    )}
                </thead>
                <tbody>
                    {weeks.map((week, index) => (
                        <tr
                            key={week.id}
                            className={cn(
                                'border-b border-border/40 align-top last:border-b-0',
                                week.weekType === 'descarga' && 'bg-sky-500/[0.04]',
                                week.timing === 'current' && 'bg-primary/[0.05]'
                            )}
                        >
                            {/* Fija al desplazar la rejilla en horizontal (móvil) */}
                            <td className="sticky left-0 z-10 bg-card px-3 py-2">
                                <div className="flex items-baseline gap-1.5">
                                    <span className="font-semibold tabular-nums">S{week.weekNumber}</span>
                                    <span className="text-xs text-muted-foreground">{dayLabel(week.weekStart)}</span>
                                    {week.timing === 'current' && <span className="text-[10px] font-semibold uppercase text-primary">Actual</span>}
                                </div>
                                {week.phaseName && <p className="text-[11px] text-muted-foreground">{week.phaseName}</p>}
                                {week.keyLifts.map((lift) => (
                                    <p key={lift.id} className="truncate text-[11px] font-medium text-red-600 dark:text-red-400" title={`Levantamiento clave: ${lift.exerciseName}, e1RM objetivo ${lift.target} kg`}>
                                        ◎ {lift.exerciseName} {lift.target.toLocaleString('es-ES')} kg
                                    </p>
                                ))}
                                <Select value={week.weekType} onValueChange={(value) => onWeekTypeChange(week, value as SeasonWeekType)}>
                                    <SelectTrigger
                                        aria-label={`Tipo de la semana ${week.weekNumber}`}
                                        className={cn('mt-1 h-6 w-auto gap-1 rounded-full border-0 px-2 text-[11px] font-semibold', WEEK_TYPE_META[week.weekType].badgeClass)}
                                    >
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {WEEK_TYPES.map((type) => <SelectItem key={type} value={type}>{WEEK_TYPE_META[type].label}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            </td>
                            {columns.map(({ discipline, measure, muscleGroup, first, grouped }) => (
                                <td key={`${discipline}-${measure}-${muscleGroup ?? ''}`} className={cn('px-2 py-2', grouped && first && 'border-l border-border/40')}>
                                    {muscleGroup ? (
                                        <>
                                            <TargetCell
                                                value={week.muscleTargets[muscleGroup] ?? null}
                                                measure="sets"
                                                label={`Series de ${muscleGroup} en la semana ${week.weekNumber}`}
                                                onSave={(value) => onTargetsChange([{ seasonWeekId: week.id, discipline: 'strength', measure: 'sets', muscleGroup, value }])}
                                            />
                                            <GroupReading week={week} group={muscleGroup} />
                                        </>
                                    ) : (
                                        <>
                                            <TargetCell
                                                value={targetAmount(week.disciplines[discipline].target, measure)}
                                                measure={measure}
                                                label={`Objetivo de ${DISCIPLINE_META[discipline].label}${grouped ? ` (${MEASURE_LABEL[measure].toLowerCase()})` : ''} en la semana ${week.weekNumber}`}
                                                onSave={(value) => onTargetsChange([{ seasonWeekId: week.id, discipline, measure, value }])}
                                            />
                                            <CellReading week={week} discipline={discipline} measure={measure} />
                                            {groupMode && discipline === 'strength' && groupSum(week) > 0 && (
                                                <p className="mt-0.5 text-[10px] text-muted-foreground" title="Suma de los objetivos por grupo: no tiene por qué coincidir con el total">
                                                    Grupos: {groupSum(week)}
                                                </p>
                                            )}
                                        </>
                                    )}
                                </td>
                            ))}
                            <td className="px-1 py-2">
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Acciones de la semana ${week.weekNumber}`}>
                                            <MoreHorizontal className="h-4 w-4" />
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end">
                                        <DropdownMenuLabel>Semana {week.weekNumber}</DropdownMenuLabel>
                                        <DropdownMenuItem onClick={() => onOpenWeek(week)}>
                                            <CalendarDays className="mr-2 h-4 w-4" />Abrir en Planificación
                                        </DropdownMenuItem>
                                        {onAdjustWeek && hasStrength && (
                                            <DropdownMenuItem onClick={() => onAdjustWeek(week)}>
                                                <SlidersHorizontal className="mr-2 h-4 w-4" />Ajustar el programa esta semana…
                                            </DropdownMenuItem>
                                        )}
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem disabled={index === weeks.length - 1} onClick={() => copyToNext(index, false)}>
                                            <Copy className="mr-2 h-4 w-4" />Copiar a la semana siguiente
                                        </DropdownMenuItem>
                                        <DropdownMenuItem disabled={index === weeks.length - 1} onClick={() => copyToNext(index, true)}>
                                            <Copy className="mr-2 h-4 w-4" />Copiar a todas las siguientes
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => setRescaleIndex(index)}>
                                            <Percent className="mr-2 h-4 w-4" />Reescalar desde aquí…
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
        </>
    )
}
