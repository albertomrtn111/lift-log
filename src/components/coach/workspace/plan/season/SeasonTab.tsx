'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Archive, CalendarRange, Flag, Loader2, MoreVertical, Plus } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { sortGroups } from '@/lib/season/muscle-groups'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useToast } from '@/hooks/use-toast'
import {
    archiveSeasonPlan, getSeasonOverview, saveSeasonWeek, saveSeasonWeekTargets, type SeasonTargetChange,
} from '@/app/(coach)/coach/workspace/season-actions'
import { measureFor, targetColumn } from '@/lib/season/volume'
import { SEASON_STRENGTH_ENABLED } from '@/lib/season/strength-flag'
import type { SeasonEventOption, SeasonOverview, SeasonWeek, SeasonWeekTarget, SeasonWeekType } from '@/types/season'
import { DISCIPLINE_META, dayLabel } from './season-meta'
import { SeasonCreateDialog } from './SeasonCreateDialog'
import { SeasonGrid } from './SeasonGrid'
import { SeasonVolumeChart } from './SeasonVolumeChart'
import { SeasonBands } from './SeasonBands'
import { SeasonBlockDialog, type BlockDraft } from './SeasonBlockDialog'
import { StrengthWeekAdjustDialog } from './StrengthWeekAdjustDialog'
import { SeasonKeyLifts } from './SeasonKeyLifts'

function applyChanges(overview: SeasonOverview, changes: SeasonTargetChange[]): SeasonOverview {
    const unit = overview.season.primaryUnit
    return {
        ...overview,
        weeks: overview.weeks.map((week) => {
            const weekChanges = changes.filter((change) => change.seasonWeekId === week.id)
            if (!weekChanges.length) return week
            const disciplines = { ...week.disciplines }
            const muscleTargets = { ...week.muscleTargets }
            for (const change of weekChanges) {
                // Series por grupo (fase 2): un número por grupo; null lo quita
                if (change.muscleGroup) {
                    if (change.value === null) delete muscleTargets[change.muscleGroup]
                    else muscleTargets[change.muscleGroup] = change.value
                    continue
                }
                // Cada cambio toca una medida; las demás de la fila se conservan (la fuerza tiene tres)
                const measure = change.measure ?? measureFor(change.discipline, unit)
                const current: SeasonWeekTarget = disciplines[change.discipline].target ?? {
                    target_minutes: null, target_km: null, target_sessions: null, target_sets: null, target_rir: null,
                }
                const next = { ...current, [targetColumn(measure)]: change.value }
                const empty = Object.values(next).every((value) => value === null || value === undefined)
                disciplines[change.discipline] = { ...disciplines[change.discipline], target: empty ? null : next }
            }
            return { ...week, disciplines, muscleTargets }
        }),
    }
}

export function SeasonTab({ clientId, coachId, onOpenWeek }: {
    clientId: string
    coachId: string
    /** Abre Planificación en la semana indicada (lunes "YYYY-MM-DD") */
    onOpenWeek: (weekStart: string) => void
}) {
    const { toast } = useToast()
    const requestId = useRef(0)
    const [loading, setLoading] = useState(true)
    const [overview, setOverview] = useState<SeasonOverview | null>(null)
    const [events, setEvents] = useState<SeasonEventOption[]>([])
    const [error, setError] = useState<string | null>(null)
    const [confirmArchive, setConfirmArchive] = useState(false)
    // Fase 2: vista «Por grupo», grupos añadidos a mano y editor de bloques
    const [groupMode, setGroupMode] = useState(false)
    const [addedGroups, setAddedGroups] = useState<string[]>([])
    const [blockDraft, setBlockDraft] = useState<BlockDraft | null>(null)
    // Fase 3: semana del programa que se está ajustando (lunes)
    const [adjustWeekStart, setAdjustWeekStart] = useState<string | null>(null)

    // Grupos de la vista «Por grupo»: los que tienen objetivo en alguna semana y los añadidos
    const shownGroups = useMemo(() => {
        const withTargets = (overview?.weeks ?? []).flatMap((week) => Object.keys(week.muscleTargets))
        return sortGroups([...new Set([...withTargets, ...addedGroups])], overview?.muscleGroups)
    }, [overview, addedGroups])

    const load = useCallback(async () => {
        const id = ++requestId.current
        setLoading(true)
        const result = await getSeasonOverview(clientId, coachId)
        if (id !== requestId.current) return
        if (result.success) {
            setOverview(result.data.overview)
            setEvents(result.data.events)
            setError(null)
        } else {
            setError(result.error)
        }
        setLoading(false)
    }, [clientId, coachId])

    useEffect(() => { load() }, [load])

    const handleTargetsChange = async (changes: SeasonTargetChange[]) => {
        setOverview((current) => current ? applyChanges(current, changes) : current)
        const result = await saveSeasonWeekTargets({ coachId, changes })
        if (!result.success) {
            toast({ title: 'No se guardó el objetivo', description: result.error, variant: 'destructive' })
            load()
        }
    }

    const handleWeekTypeChange = async (week: SeasonWeek, weekType: SeasonWeekType) => {
        setOverview((current) => current ? {
            ...current,
            weeks: current.weeks.map((item) => item.id === week.id ? { ...item, weekType } : item),
        } : current)
        const result = await saveSeasonWeek({ coachId, seasonWeekId: week.id, weekType })
        if (!result.success) {
            toast({ title: 'No se guardó el tipo de semana', description: result.error, variant: 'destructive' })
            load()
        }
    }

    const handleArchive = async () => {
        if (!overview) return
        const result = await archiveSeasonPlan({ coachId, seasonId: overview.season.id })
        setConfirmArchive(false)
        if (!result.success) {
            toast({ title: 'No se pudo archivar', description: result.error, variant: 'destructive' })
            return
        }
        toast({ title: 'Temporada archivada' })
        load()
    }

    if (loading && !overview) {
        return (
            <div className="flex items-center justify-center py-20 text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" />
            </div>
        )
    }

    if (error && !overview) {
        return (
            <Card className="border-dashed p-8 text-center">
                <p className="text-sm text-muted-foreground">{error}</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={load}>Reintentar</Button>
            </Card>
        )
    }

    if (!overview) {
        return (
            <Card className="border-dashed border-border/70 p-8 text-center">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted/50">
                    <CalendarRange className="h-5 w-5 text-muted-foreground" />
                </div>
                <h3 className="font-semibold">Sin plan de temporada</h3>
                <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                    Decide primero cuánto debe entrenar cada semana por disciplina, con sus descargas, y después rellena las semanas con sesiones en Planificación.
                </p>
                <div className="mt-4">
                    <SeasonCreateDialog clientId={clientId} coachId={coachId} events={events} onCreated={load} />
                </div>
            </Card>
        )
    }

    const { season, weeks } = overview
    const currentWeek = weeks.find((week) => week.timing === 'current')
    const openWeek = (week: SeasonWeek) => onOpenWeek(week.weekStart)

    return (
        <div className="space-y-4 p-0 sm:p-4">
            <AlertDialog open={confirmArchive} onOpenChange={setConfirmArchive}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>¿Archivar «{season.name}»?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Deja de aparecer en Planificación y podrás crear otra temporada. Las sesiones del calendario no cambian.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={handleArchive}>Archivar</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="truncate text-xl font-bold leading-tight tracking-tight sm:text-2xl">{season.name}</h2>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground sm:text-sm">
                        <span>{weeks.length} semanas · {dayLabel(season.startDate)} – {dayLabel(season.endDate)}</span>
                        {currentWeek && <span>· vas por la semana {currentWeek.weekNumber}</span>}
                        {season.targetEvent && (
                            <span className="inline-flex items-center gap-1">
                                · <Flag className="h-3 w-3" />{season.targetEvent.title} ({dayLabel(season.targetEvent.eventDate)})
                            </span>
                        )}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                        {season.disciplines.map((discipline) => {
                            const meta = DISCIPLINE_META[discipline]
                            const Icon = meta.icon
                            return (
                                <span key={discipline} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${meta.chipClass}`}>
                                    <Icon className="h-3 w-3" />{meta.label}
                                </span>
                            )
                        })}
                        <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                            {season.primaryUnit === 'time' ? 'Objetivo en tiempo' : 'Objetivo en km'}
                        </span>
                    </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full" aria-label="Opciones de la temporada">
                                <MoreVertical className="h-4 w-4" />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => setConfirmArchive(true)}>
                                <Archive className="mr-2 h-4 w-4" />Archivar temporada
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </div>

            <SeasonVolumeChart season={season} weeks={weeks} onOpenWeek={openWeek} />

            {SEASON_STRENGTH_ENABLED && season.disciplines.includes('strength') && (
                <SeasonKeyLifts coachId={coachId} season={season} weeks={weeks} keyLifts={overview.keyLifts} onChanged={load} />
            )}

            {SEASON_STRENGTH_ENABLED && (
                <>
                    <SeasonBands
                        weeks={weeks}
                        phases={overview.phases}
                        showPrograms={season.disciplines.includes('strength')}
                        onEditBlock={(phase, fromWeek, toWeek) => setBlockDraft({ phase, fromWeek, toWeek })}
                    />
                    <StrengthWeekAdjustDialog
                        clientId={clientId}
                        coachId={coachId}
                        weekStart={adjustWeekStart}
                        onClose={() => setAdjustWeekStart(null)}
                        onChanged={load}
                    />
                    <SeasonBlockDialog
                        coachId={coachId}
                        season={season}
                        weeks={weeks}
                        phases={overview.phases}
                        muscleGroups={overview.muscleGroups}
                        draft={blockDraft}
                        onClose={() => setBlockDraft(null)}
                        onSaved={load}
                    />
                </>
            )}

            <div className="space-y-2">
                <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-semibold">Objetivos por semana</h3>
                        {SEASON_STRENGTH_ENABLED && season.disciplines.includes('strength') && (
                            <div className="flex flex-wrap items-center gap-2">
                                {groupMode && (
                                    <Select value="" onValueChange={(group) => setAddedGroups((current) => [...current, group])}>
                                        <SelectTrigger className="h-8 w-44 text-xs"><Plus className="mr-1 h-3.5 w-3.5" /><SelectValue placeholder="Añadir grupo" /></SelectTrigger>
                                        <SelectContent>
                                            {overview.muscleGroups.filter((group) => !shownGroups.includes(group)).map((group) => (
                                                <SelectItem key={group} value={group}>{group}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                )}
                                <div className="flex gap-1 rounded-xl bg-muted p-1" role="tablist" aria-label="Columnas de fuerza">
                                    {([[false, 'Fuerza: total'], [true, 'Por grupo']] as const).map(([value, label]) => (
                                        <button
                                            key={label}
                                            type="button"
                                            role="tab"
                                            aria-selected={groupMode === value}
                                            onClick={() => setGroupMode(value)}
                                            className={cn('rounded-lg px-3 py-1 text-xs font-medium transition-all', groupMode === value ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
                                        >
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                        {SEASON_STRENGTH_ENABLED ? (
                            <>
                                Escribe el objetivo en {season.primaryUnit === 'time' ? 'horas (3, 3,5 o 3:30)' : 'km'}
                                {season.disciplines.includes('strength') ? '; la fuerza, en sesiones, series y RIR (de 0 a 10, con medios: 1,5)' : ''}.
                                Debajo, en color, lo programado y lo hecho (verde dentro del 90-110 %; el RIR, a 0,5 o menos).
                                * Hay sesiones hechas sin duración ni distancia o series con la fecha estimada.
                                {season.disciplines.includes('strength') && overview.studioSetsExcluded ? ' Las series de fuerza son solo las de los entrenos de la app: las de Modo Sala no cuentan.' : ''}
                            </>
                        ) : (
                            <>
                                Escribe el objetivo en {season.primaryUnit === 'time' ? 'horas (3, 3,5 o 3:30)' : 'km'}; la fuerza, en sesiones. Debajo, en color, lo programado y lo hecho
                                (verde dentro del 90-110 %). * Hay sesiones hechas sin duración ni distancia.
                            </>
                        )}
                    </p>
                </div>
                {SEASON_STRENGTH_ENABLED && groupMode && shownGroups.length === 0 && (
                    <p className="text-xs text-muted-foreground">Añade los grupos musculares que quieras planificar: cada uno tendrá su objetivo de series por semana. Los demás grupos no hace falta ponerlos.</p>
                )}
                <SeasonGrid
                    season={season}
                    weeks={weeks}
                    groups={SEASON_STRENGTH_ENABLED && groupMode ? shownGroups : undefined}
                    onTargetsChange={handleTargetsChange}
                    onWeekTypeChange={handleWeekTypeChange}
                    onOpenWeek={openWeek}
                    onAdjustWeek={SEASON_STRENGTH_ENABLED ? (week) => setAdjustWeekStart(week.weekStart) : undefined}
                />
            </div>
        </div>
    )
}
