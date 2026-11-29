'use client'

import { useState } from 'react'
import { AlertTriangle, ChevronDown, Info, SlidersHorizontal } from 'lucide-react'
import { NO_GROUP, OTHER_GROUPS, isTargetGroup, sortGroups } from '@/lib/season/muscle-groups'
import { cn } from '@/lib/utils'
import { deviationStatus, formatAmount, measureFor, percentOf, targetAmount } from '@/lib/season/volume'
import { formatRir, rirStatus } from '@/lib/season/strength'
import type { KeyLiftBest, SeasonDiscipline, SeasonMeasure, SeasonPlanningWeeks, SeasonWeek } from '@/types/season'
import { DEVIATION_TEXT, DISCIPLINE_META, STRENGTH_FOCUS_LABEL, WEEK_TYPE_META, dayLabel } from './season-meta'

// Tarjeta de temporada de Planificación (NXT-190): objetivo, programado y hecho
// de cada disciplina en una sola tarjeta, con los avisos de la semana. En la
// vista de mes, una tira con el estado de cada semana.

const FILL_CLASS: Record<string, string> = {
    none: 'bg-muted-foreground/50',
    empty: 'bg-rose-500',
    low: 'bg-amber-500',
    ok: 'bg-emerald-500',
    high: 'bg-violet-500',
}

/** «3 h 10», «45 min», «54», «RIR 1,5» */
function compactAmount(value: number | null | undefined, measure: SeasonMeasure) {
    if (measure === 'rir') return formatRir(value)
    const number = Number(value) || 0
    if (measure === 'minutes') {
        const total = Math.round(number)
        if (total < 60) return `${total} min`
        const rest = total % 60
        return rest ? `${Math.floor(total / 60)} h ${String(rest).padStart(2, '0')}` : `${Math.floor(total / 60)} h`
    }
    if (measure === 'km') return `${number.toLocaleString('es-ES', { maximumFractionDigits: 1 })} km`
    return String(number)
}

function kg(value: number) {
    return `${value.toLocaleString('es-ES', { maximumFractionDigits: 1 })} kg`
}

/** «144 kg (135 × 2)» */
function bestShort(best: KeyLiftBest | null) {
    return best ? `${kg(best.e1rm)} (${best.weightKg.toLocaleString('es-ES')} × ${best.reps})` : '—'
}

function plural(value: number, one: string, many: string) {
    return value === 1 ? one : many
}

/**
 * Barra: se llena con lo hecho, la marca es lo programado y el final, el objetivo.
 * En una semana futura no hay relleno; en la actual, el relleno no lleva color de fallo.
 */
function VolumeBar({ target, planned, done, timing, label }: {
    target: number | null
    planned: number
    done: number
    timing: SeasonWeek['timing']
    label: string
}) {
    const max = Math.max(target ?? 0, planned, timing === 'future' ? 0 : done, 1)
    const pct = (value: number) => `${Math.min(100, (value / max) * 100)}%`
    const fillStatus = deviationStatus(target ?? planned, done)
    return (
        <div className="relative mt-1 h-2 overflow-visible rounded-full bg-muted" role="img" aria-label={label}>
            {timing !== 'future' && done > 0 && (
                <div
                    className={cn('absolute inset-y-0 left-0 rounded-full', timing === 'current' ? 'bg-primary/70' : FILL_CLASS[fillStatus])}
                    style={{ width: pct(done) }}
                />
            )}
            {planned > 0 && (
                <div className="absolute -top-0.5 h-3 w-0.5 -translate-x-1/2 rounded bg-foreground" style={{ left: pct(planned) }} />
            )}
            {target !== null && target < max && (
                <div className="absolute -top-1 h-4 w-px bg-foreground/40" style={{ left: pct(target) }} />
            )}
        </div>
    )
}

function CardioRow({ week, discipline, measure }: { week: SeasonWeek; discipline: SeasonDiscipline; measure: SeasonMeasure }) {
    const meta = DISCIPLINE_META[discipline]
    const Icon = meta.icon
    const cell = week.disciplines[discipline]
    const target = targetAmount(cell.target, measure)
    const planned = Number(cell.planned[measure] ?? 0)
    const done = Number(cell.done[measure] ?? 0)
    const percent = percentOf(target, planned)
    const plannedStatus = deviationStatus(target, planned)
    return (
        <li className="min-w-0">
            <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-muted-foreground">
                    <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded', meta.chipClass)}><Icon className="h-3 w-3" /></span>
                    <span className="truncate">{meta.label}</span>
                </span>
                {week.timing !== 'future' && (
                    <span className="whitespace-nowrap tabular-nums">
                        Hecho <span className="font-bold">{formatAmount(done, measure)}</span>{week.timing === 'current' ? '…' : ''}
                        {cell.doneMissingData ? <span className="text-muted-foreground" title={`${cell.doneMissingData} sesión(es) sin duración ni distancia`}> *</span> : null}
                    </span>
                )}
            </div>
            <VolumeBar target={target} planned={planned} done={done} timing={week.timing} label={`${meta.label}: hecho, programado y objetivo`} />
            <p className="mt-1 text-[11px] text-muted-foreground">
                <span className={cn(target !== null && plannedStatus !== 'ok' && !(week.timing === 'future' && planned === 0) && DEVIATION_TEXT[plannedStatus])}>
                    Prog. {formatAmount(planned, measure)}
                </span>
                {target !== null ? ` · objetivo ${formatAmount(target, measure)}${percent !== null ? ` (${percent} %)` : ''}` : ' · sin objetivo'}
            </p>
        </li>
    )
}

function StrengthRow({ week, measure, label }: { week: SeasonWeek; measure: 'sessions' | 'sets'; label: string }) {
    const cell = week.disciplines.strength
    const target = targetAmount(cell.target, measure)
    const planned = Number(cell.planned[measure] ?? 0)
    const done = Number(cell.done[measure] ?? 0)
    const percent = percentOf(target, planned)
    const plannedStatus = deviationStatus(target, planned)
    // «sesión» y «serie» son femeninas: «1 hecha», «3 programadas»
    const doneWord = plural(done, 'hecha', 'hechas')
    const plannedWord = plural(planned, 'programada', 'programadas')
    return (
        <div className="grid grid-cols-[4.5rem_1fr] items-start gap-x-2">
            <span className="pt-0.5 text-[11px] font-medium text-muted-foreground">{label}</span>
            <div className="min-w-0">
                <VolumeBar target={target} planned={planned} done={done} timing={week.timing} label={`${label}: hecho, programado y objetivo`} />
                <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                    {week.timing !== 'future' && (
                        <>
                            <span className="font-semibold text-foreground">{done} {doneWord}</span>
                            {week.timing === 'current' ? '…' : ''}
                            {measure === 'sets' && cell.doneEstimated ? <span title={`${cell.doneEstimated} serie(s) con la fecha estimada`}> *</span> : null}
                            {' · '}
                        </>
                    )}
                    <span className={cn(target !== null && plannedStatus !== 'ok' && planned > 0 && DEVIATION_TEXT[plannedStatus])}>{planned} {plannedWord}</span>
                    {target !== null ? ` · objetivo ${target}${percent !== null && measure === 'sets' ? ` (${percent} %)` : ''}` : ''}
                </p>
            </div>
        </div>
    )
}

const GROUP_MARK: Record<string, { symbol: string; label: string; className: string }> = {
    ok: { symbol: '✓', label: 'dentro', className: 'text-emerald-600 dark:text-emerald-400' },
    low: { symbol: '▼', label: 'por debajo', className: 'text-amber-600 dark:text-amber-400' },
    high: { symbol: '▲', label: 'por encima', className: 'text-violet-600 dark:text-violet-400' },
    empty: { symbol: '—', label: 'sin series', className: 'text-rose-600 dark:text-rose-400' },
}

/**
 * Series por grupo muscular de la semana (§4.5): los grupos con objetivo y los
 * que tienen series programadas, y aparte «Otros grupos» y «Sin grupo».
 */
function GroupDetail({ week, order }: { week: SeasonWeek; order: string[] }) {
    const volume = week.disciplines.strength.groups ?? {}
    const keys = sortGroups([...new Set([
        ...Object.keys(week.muscleTargets),
        ...Object.entries(volume).filter(([, value]) => value.planned > 0 || value.done > 0).map(([key]) => key),
    ])], order)
    if (!keys.length) return <p className="text-[11px] text-muted-foreground">Sin series por grupo esta semana.</p>
    const targetSum = Object.values(week.muscleTargets).reduce((sum, value) => sum + value, 0)
    return (
        <div className="overflow-x-auto">
            <table className="w-full min-w-[320px] text-[11px] tabular-nums">
                <thead>
                    <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                        <th className="py-1 pr-2 font-medium">Grupo</th>
                        <th className="px-1 py-1 text-right font-medium">Objetivo</th>
                        <th className="px-1 py-1 text-right font-medium">Programado</th>
                        {week.timing !== 'future' && <th className="px-1 py-1 text-right font-medium">Hecho</th>}
                        <th className="py-1 pl-1 text-right font-medium" title="Días de la semana con el grupo programado">Días</th>
                    </tr>
                </thead>
                <tbody>
                    {keys.map((key) => {
                        const target = isTargetGroup(key) ? week.muscleTargets[key] ?? null : null
                        const value = volume[key] ?? { planned: 0, done: 0, days: 0, doneDays: 0 }
                        const status = deviationStatus(target, value.planned)
                        const mark = target !== null ? GROUP_MARK[status] : null
                        return (
                            <tr key={key} className="border-t border-border/40">
                                <td className={cn('py-1 pr-2', !isTargetGroup(key) && 'text-muted-foreground')}>
                                    {key}
                                    {key === NO_GROUP && <span className="block text-[10px]">Asígnales grupo en el programa</span>}
                                    {key === OTHER_GROUPS && <span className="block text-[10px]">Piernas, cuerpo completo…: no cuentan por grupo</span>}
                                </td>
                                <td className="px-1 py-1 text-right">{target ?? '—'}</td>
                                <td className="px-1 py-1 text-right">
                                    {value.planned}
                                    {mark && <span className={cn('ml-1', mark.className)} title={mark.label}>{mark.symbol}</span>}
                                </td>
                                {week.timing !== 'future' && <td className="px-1 py-1 text-right">{value.done}{week.timing === 'current' ? '…' : ''}</td>}
                                <td className="py-1 pl-1 text-right">{value.days || '—'}</td>
                            </tr>
                        )
                    })}
                </tbody>
            </table>
            {targetSum > 0 && (
                <p className="mt-1 text-[10px] text-muted-foreground">
                    Los objetivos por grupo suman {targetSum} series{week.disciplines.strength.target?.target_sets != null ? ` y el total de la semana es ${week.disciplines.strength.target.target_sets}` : ''}: no tienen por qué coincidir.
                </p>
            )}
        </div>
    )
}

function StrengthBlock({ week, exercisesPerSession, studioSetsExcluded, groupOrder }: {
    week: SeasonWeek
    exercisesPerSession: number | null
    studioSetsExcluded: boolean
    groupOrder: string[]
}) {
    const [showGroups, setShowGroups] = useState(false)
    const meta = DISCIPLINE_META.strength
    const Icon = meta.icon
    const cell = week.disciplines.strength
    const targetRir = targetAmount(cell.target, 'rir')
    const plannedRir = cell.planned.rir ?? null
    const doneRir = cell.done.rir ?? null
    return (
        <li className="min-w-0 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-muted-foreground">
                    <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded', meta.chipClass)}><Icon className="h-3 w-3" /></span>
                    <span className="truncate">{meta.label}</span>
                </span>
                {cell.programNames && cell.programNames.length > 0 && (
                    <span className="truncate text-[11px] text-muted-foreground">{cell.programNames.join(' · ')}</span>
                )}
            </div>
            <StrengthRow week={week} measure="sessions" label="Sesiones" />
            <StrengthRow week={week} measure="sets" label="Series" />
            <div className="grid grid-cols-[4.5rem_1fr] items-baseline gap-x-2 text-[11px]">
                <span className="font-medium text-muted-foreground">RIR</span>
                <p className="tabular-nums text-muted-foreground">
                    objetivo <span className="font-semibold text-foreground">{formatRir(targetRir)}</span>
                    {' · '}programado <span className={cn('font-semibold', targetRir !== null && plannedRir !== null ? DEVIATION_TEXT[rirStatus(targetRir, plannedRir)] : 'text-foreground')}>{formatRir(plannedRir)}</span>
                    {week.timing !== 'future' && (
                        <>
                            {' · '}hecho <span className={cn('font-semibold', week.timing === 'past' && doneRir !== null ? DEVIATION_TEXT[rirStatus(targetRir ?? plannedRir, doneRir)] : 'text-foreground')}>{formatRir(doneRir)}</span>
                            {week.timing === 'current' ? '…' : ''}
                        </>
                    )}
                </p>
            </div>
            {(exercisesPerSession || studioSetsExcluded) && (
                <p className="text-[11px] text-muted-foreground">
                    {exercisesPerSession ? `${exercisesPerSession.toLocaleString('es-ES', { maximumFractionDigits: 1 })} ejercicios por sesión` : ''}
                    {exercisesPerSession && studioSetsExcluded ? ' · ' : ''}
                    {studioSetsExcluded ? 'Series hechas: solo entrenos de la app' : ''}
                </p>
            )}
            {week.keyLifts.length > 0 && (
                <div className="space-y-0.5 rounded-lg bg-red-500/[0.05] px-2 py-1.5 text-[11px]">
                    <p className="font-semibold text-red-700 dark:text-red-400">
                        {week.weekType === 'test' ? 'Semana de test' : 'Levantamientos clave de esta semana'}
                    </p>
                    {week.keyLifts.map((lift) => (
                        <p key={lift.id} className="tabular-nums text-muted-foreground">
                            <span className="font-medium text-foreground">{lift.exerciseName}</span>: objetivo {kg(lift.target)}
                            {week.timing !== 'future' && <> · esta semana {bestShort(lift.inWeek)}</>}
                            {' · '}mejor de la temporada {bestShort(lift.untilWeek)}
                            {lift.status === 'reached' ? ' ✓' : ''}
                        </p>
                    ))}
                </div>
            )}
            <button
                type="button"
                onClick={() => setShowGroups((current) => !current)}
                aria-expanded={showGroups}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
            >
                {showGroups ? 'Ocultar grupos musculares' : 'Ver por grupo muscular'}
                <ChevronDown className={cn('h-3 w-3 transition-transform', showGroups && 'rotate-180')} />
            </button>
            {showGroups && <GroupDetail week={week} order={groupOrder} />}
        </li>
    )
}

function WeekCard({ data, week, exercisesPerSession, onOpenSeason, onAdjustWeek }: {
    data: SeasonPlanningWeeks
    week: SeasonWeek
    exercisesPerSession: number | null
    onOpenSeason?: () => void
    onAdjustWeek?: (weekStart: string) => void
}) {
    const adjustments = week.disciplines.strength.adjustments ?? []
    const { season } = data
    const cardio = season.disciplines.filter((discipline) => discipline !== 'strength')
    const hasStrength = season.disciplines.includes('strength')
    return (
        <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Temporada · semana {week.weekNumber} de {data.totalWeeks}
                    {week.phaseName && <span className="normal-case tracking-normal"> · {week.phaseName}</span>}
                    {week.phaseStrengthFocus && <span className="normal-case tracking-normal"> · {STRENGTH_FOCUS_LABEL[week.phaseStrengthFocus]}</span>}
                </p>
                <div className="flex items-center gap-2">
                    <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', WEEK_TYPE_META[week.weekType].badgeClass)}>
                        {WEEK_TYPE_META[week.weekType].label}
                    </span>
                    {onOpenSeason && (
                        <button type="button" onClick={onOpenSeason} className="text-[11px] font-medium text-primary hover:underline">
                            Ver temporada
                        </button>
                    )}
                </div>
            </div>
            <ul className={cn('grid gap-x-6 gap-y-4 px-4 py-3', cardio.length + (hasStrength ? 1 : 0) > 1 && 'md:grid-cols-2', cardio.length > 2 && 'xl:grid-cols-3')}>
                {cardio.map((discipline) => (
                    <CardioRow key={discipline} week={week} discipline={discipline} measure={measureFor(discipline, season.primaryUnit) as SeasonMeasure} />
                ))}
                {hasStrength && (
                    <StrengthBlock week={week} exercisesPerSession={exercisesPerSession} studioSetsExcluded={data.studioSetsExcluded} groupOrder={data.muscleGroups} />
                )}
            </ul>
            {(week.warnings.length > 0 || week.athleteSeesDeload || adjustments.length > 0) && (
                <ul className="space-y-1 border-t border-border/60 px-4 py-2">
                    {week.warnings.map((warning) => (
                        <li key={warning.kind} className="flex flex-wrap items-start gap-x-2 gap-y-1 text-xs text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span className="min-w-0 flex-1">{warning.message}</span>
                            {/* Fase 3: el ajuste lo hace siempre el entrenador */}
                            {onAdjustWeek && (warning.kind === 'deload' || warning.kind === 'sets' || warning.kind === 'rir') && (
                                <button type="button" onClick={() => onAdjustWeek(week.weekStart)} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                                    <SlidersHorizontal className="h-3 w-3" />Ajustar semana
                                </button>
                            )}
                        </li>
                    ))}
                    {adjustments.map((adjustment) => (
                        <li key={adjustment} className="flex items-start gap-2 text-xs text-sky-700 dark:text-sky-400">
                            <SlidersHorizontal className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span className="min-w-0 flex-1">Semana ajustada: {adjustment}.</span>
                            {onAdjustWeek && (
                                <button type="button" onClick={() => onAdjustWeek(week.weekStart)} className="font-medium text-primary hover:underline">Cambiar</button>
                            )}
                        </li>
                    ))}
                    {week.athleteSeesDeload && (
                        <li className="flex items-start gap-2 text-xs text-muted-foreground">
                            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>El atleta verá «Semana de descarga» en Fuerza esta semana{adjustments.length ? ', con las series ajustadas' : ''}.</span>
                        </li>
                    )}
                </ul>
            )}
        </div>
    )
}

type StripStatus = 'ok' | 'progress' | 'warn' | 'future' | 'none'

const STRIP_SYMBOL: Record<StripStatus, string> = { ok: '✓', progress: '…', warn: '⚠', future: '—', none: '' }
const STRIP_CLASS: Record<StripStatus, string> = {
    ok: 'text-emerald-600 dark:text-emerald-400',
    progress: 'text-primary',
    warn: 'text-amber-600 dark:text-amber-400',
    future: 'text-muted-foreground',
    none: 'text-muted-foreground',
}

/** Estado de una celda de la tira: ✓ dentro, … en curso, ⚠ no cuadra, — futura */
function stripCell(week: SeasonWeek, discipline: SeasonDiscipline, measure: SeasonMeasure) {
    const cell = week.disciplines[discipline]
    const target = targetAmount(cell.target, measure)
    const planned = Number(cell.planned[measure] ?? 0)
    const done = Number(cell.done[measure] ?? 0)
    const show = (value: number) => compactAmount(value, measure)
    if (week.timing === 'future') {
        const status = deviationStatus(target, planned)
        if (target !== null && planned > 0 && status !== 'ok') return { status: 'warn' as StripStatus, text: `${show(planned)}/${show(target)}` }
        return { status: 'future' as StripStatus, text: target !== null ? show(target) : planned > 0 ? show(planned) : '' }
    }
    const reference = target ?? (planned || null)
    if (week.timing === 'current') return { status: 'progress' as StripStatus, text: reference !== null ? `${show(done)}/${show(reference)}` : show(done) }
    if (reference === null) return { status: 'none' as StripStatus, text: done > 0 ? show(done) : '' }
    const status = deviationStatus(reference, done)
    return { status: (status === 'ok' ? 'ok' : 'warn') as StripStatus, text: `${show(done)}/${show(reference)}` }
}

function MonthStrip({ data, onOpenSeason, onOpenWeek }: {
    data: SeasonPlanningWeeks
    onOpenSeason?: () => void
    onOpenWeek: (weekStart: string) => void
}) {
    const { season, weeks } = data
    const strengthMeasure: 'sets' | 'sessions' = weeks.some((week) => (week.disciplines.strength.target?.target_sets ?? 0) > 0 || (week.disciplines.strength.planned.sets ?? 0) > 0)
        ? 'sets'
        : 'sessions'
    const rows = season.disciplines.map((discipline) => ({
        discipline,
        measure: (discipline === 'strength' ? strengthMeasure : measureFor(discipline, season.primaryUnit)) as SeasonMeasure,
    }))
    return (
        <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Temporada · semanas del mes</p>
                {onOpenSeason && (
                    <button type="button" onClick={onOpenSeason} className="text-[11px] font-medium text-primary hover:underline">
                        Ver temporada
                    </button>
                )}
            </div>
            <div className="overflow-x-auto overscroll-x-contain">
                <table className="w-full border-collapse text-xs" style={{ minWidth: 120 + weeks.length * 104 }}>
                    <thead>
                        <tr>
                            <th className="w-28 px-4 py-2" />
                            {weeks.map((week) => (
                                <th key={week.id} className="px-1 py-1.5 text-left font-normal">
                                    <button
                                        type="button"
                                        onClick={() => onOpenWeek(week.weekStart)}
                                        className={cn('w-full rounded-lg px-2 py-1 text-left transition-colors hover:bg-muted/60', week.timing === 'current' && 'bg-primary/[0.06]')}
                                        aria-label={`Abrir la semana ${week.weekNumber} (${dayLabel(week.weekStart)})`}
                                    >
                                        <span className="block font-semibold tabular-nums">S{week.weekNumber} <span className="font-normal text-muted-foreground">{dayLabel(week.weekStart)}</span></span>
                                        <span className={cn('mt-0.5 inline-block rounded-full px-1.5 text-[10px] font-semibold', WEEK_TYPE_META[week.weekType].badgeClass)}>
                                            {WEEK_TYPE_META[week.weekType].label}
                                        </span>
                                        {week.warnings.length > 0 && <AlertTriangle className="ml-1 inline h-3 w-3 text-amber-600 dark:text-amber-400" aria-label="Con avisos" />}
                                    </button>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(({ discipline, measure }) => {
                            const meta = DISCIPLINE_META[discipline]
                            const Icon = meta.icon
                            return (
                                <tr key={discipline} className="border-t border-border/50">
                                    <td className="px-4 py-2">
                                        <span className="inline-flex items-center gap-1.5 font-semibold text-muted-foreground">
                                            <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded', meta.chipClass)}><Icon className="h-3 w-3" /></span>
                                            {meta.label}{discipline === 'strength' ? <span className="font-normal"> · {measure === 'sets' ? 'series' : 'sesiones'}</span> : null}
                                        </span>
                                    </td>
                                    {weeks.map((week) => {
                                        const { status, text } = stripCell(week, discipline, measure)
                                        return (
                                            <td key={week.id} className="px-3 py-2 tabular-nums">
                                                <button type="button" onClick={() => onOpenWeek(week.weekStart)} className="text-left" tabIndex={-1}>
                                                    <span className={cn('mr-1 font-semibold', STRIP_CLASS[status])}>{STRIP_SYMBOL[status]}</span>
                                                    <span className={cn(status === 'future' || status === 'none' ? 'text-muted-foreground' : 'text-foreground')}>{text || '—'}</span>
                                                </button>
                                            </td>
                                        )
                                    })}
                                </tr>
                            )
                        })}
                    </tbody>
                </table>
            </div>
            <p className="border-t border-border/60 px-4 py-1.5 text-[11px] text-muted-foreground">
                ✓ dentro del objetivo · … en curso · ⚠ no cuadra · — futura. Toca una semana para abrirla.
            </p>
        </div>
    )
}

/** Una sola tarjeta de temporada: la semana visible o, en la vista de mes, sus semanas */
export function SeasonPlanningCard({ data, mode, exercisesPerSession = null, onOpenSeason, onOpenWeek, onAdjustWeek }: {
    data: SeasonPlanningWeeks
    mode: 'week' | 'month'
    /** Ejercicios por sesión de fuerza (lo que daba «Carga de la semana») */
    exercisesPerSession?: number | null
    onOpenSeason?: () => void
    onOpenWeek: (weekStart: string) => void
    /** Fase 3: abre «Ajustar la semana» del programa de fuerza */
    onAdjustWeek?: (weekStart: string) => void
}) {
    if (mode === 'month') return <MonthStrip data={data} onOpenSeason={onOpenSeason} onOpenWeek={onOpenWeek} />
    const week = data.weeks[0]
    if (!week) return null
    return <WeekCard data={data} week={week} exercisesPerSession={exercisesPerSession} onOpenSeason={onOpenSeason} onAdjustWeek={onAdjustWeek} />
}
