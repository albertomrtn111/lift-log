'use client'

import { Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { SeasonPhase, SeasonWeek } from '@/types/season'
import { PHASE_TYPE_LABEL, STRENGTH_FOCUS_LABEL } from './season-meta'

// Bandas sobre la rejilla de Temporada (§4.1): los bloques y los programas de
// fuerza que cubren cada tramo de semanas. Los programas se deducen del
// calendario (programNames de cada semana): la temporada no guarda cuál va en
// cada bloque. Fase 2 (NXT-191).

interface Segment {
    from: number
    to: number
    label: string
    detail?: string
    phase?: SeasonPhase
}

function rangeLabel(from: number, to: number) {
    return from === to ? `S${from}` : `S${from}-S${to}`
}

/** Tramos de bloques, con los huecos sin bloque */
function blockSegments(phases: SeasonPhase[], weekCount: number): Segment[] {
    const segments: Segment[] = []
    let next = 1
    for (const phase of [...phases].sort((a, b) => a.fromWeek - b.fromWeek)) {
        if (phase.fromWeek > next) segments.push({ from: next, to: phase.fromWeek - 1, label: 'Sin bloque' })
        const focus = phase.strengthFocus ? STRENGTH_FOCUS_LABEL[phase.strengthFocus] : null
        segments.push({ from: phase.fromWeek, to: phase.toWeek, label: phase.name, detail: focus ?? PHASE_TYPE_LABEL[phase.phaseType], phase })
        next = phase.toWeek + 1
    }
    if (next <= weekCount) segments.push({ from: next, to: weekCount, label: 'Sin bloque' })
    return segments
}

/** Tramos seguidos con los mismos programas de fuerza */
function programSegments(weeks: SeasonWeek[]): Segment[] {
    const segments: Segment[] = []
    for (const week of weeks) {
        const names = week.disciplines.strength.programNames ?? []
        const label = names.length ? names.map((name) => `«${name}»`).join(' · ') : 'Sin programa aún'
        const last = segments[segments.length - 1]
        if (last && last.label === label) last.to = week.weekNumber
        else segments.push({ from: week.weekNumber, to: week.weekNumber, label })
    }
    return segments
}

function Band({ title, segments, weekCount, onSelect }: {
    title: string
    segments: Segment[]
    weekCount: number
    onSelect?: (segment: Segment) => void
}) {
    return (
        <div className="flex items-stretch gap-2">
            <span className="w-16 shrink-0 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</span>
            <div className="flex min-w-0 flex-1 gap-1">
                {segments.map((segment) => {
                    const empty = !segment.phase && (segment.label === 'Sin bloque' || segment.label === 'Sin programa aún')
                    const content = (
                        <>
                            <span className={cn('block truncate font-medium', empty && 'font-normal text-muted-foreground')}>
                                {segment.label}{segment.detail ? <span className="font-normal text-muted-foreground"> · {segment.detail}</span> : null}
                            </span>
                            <span className="block text-[10px] text-muted-foreground tabular-nums">{rangeLabel(segment.from, segment.to)}</span>
                        </>
                    )
                    const className = cn(
                        'min-w-0 rounded-lg border px-2 py-1 text-left text-[11px] leading-tight',
                        empty ? 'border-dashed border-border/70' : 'border-border/70 bg-muted/40'
                    )
                    const style = { flexGrow: segment.to - segment.from + 1, flexBasis: `${((segment.to - segment.from + 1) / weekCount) * 100}%` }
                    return onSelect ? (
                        <button
                            key={`${segment.from}-${segment.label}`}
                            type="button"
                            onClick={() => onSelect(segment)}
                            className={cn(className, 'transition-colors hover:bg-muted')}
                            style={style}
                            aria-label={segment.phase ? `Editar el bloque ${segment.label}` : `Crear un bloque en ${rangeLabel(segment.from, segment.to)}`}
                        >
                            {empty ? <span className="flex items-center gap-1 text-muted-foreground"><Plus className="h-3 w-3" />{content}</span> : content}
                        </button>
                    ) : (
                        <div key={`${segment.from}-${segment.label}`} className={className} style={style}>{content}</div>
                    )
                })}
            </div>
        </div>
    )
}

export function SeasonBands({ weeks, phases, showPrograms, onEditBlock }: {
    weeks: SeasonWeek[]
    phases: SeasonPhase[]
    showPrograms: boolean
    /** Abre el editor de un bloque (o uno nuevo en ese tramo) */
    onEditBlock: (phase: SeasonPhase | null, fromWeek: number, toWeek: number) => void
}) {
    if (!weeks.length) return null
    return (
        <div className="space-y-1.5 overflow-x-auto rounded-2xl border border-border/70 bg-card p-3 shadow-sm">
            <div className="min-w-[560px] space-y-1.5">
                <Band
                    title="Bloques"
                    segments={blockSegments(phases, weeks.length)}
                    weekCount={weeks.length}
                    onSelect={(segment) => onEditBlock(segment.phase ?? null, segment.from, segment.to)}
                />
                {showPrograms && <Band title="Programa" segments={programSegments(weeks)} weekCount={weeks.length} />}
            </div>
        </div>
    )
}
