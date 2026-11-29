'use client'

import { FormEvent, useMemo, useState, useTransition } from 'react'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import {
    CalendarPlus,
    CheckCircle2,
    CircleDot,
    Flag,
    MapPin,
    MoreHorizontal,
    Pencil,
    RotateCcw,
    Target,
    Timer,
    Trash2,
    Trophy,
    XCircle,
} from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import { parseLocalDate } from '@/lib/date-utils'
import type { ClientEvent, ClientEventPriority, ClientEventStatus, ClientEventType } from '@/data/workspace'
import { eventDistanceKm, formatResultPace, formatResultTime } from '@/lib/events/result'
import {
    createClientEventAction,
    deleteClientEventAction,
    setClientEventStatusAction,
    updateClientEventAction,
} from './event-actions'

interface EventsTabProps {
    coachId: string
    clientId: string
    events: ClientEvent[]
    onRefresh: () => void
}

type EventFormState = {
    title: string
    eventDate: string
    eventType: ClientEventType
    status: ClientEventStatus
    priority: ClientEventPriority
    location: string
    target: string
    notes: string
    resultTime: string
    resultPosition: string
    resultNotes: string
}

type ResultFormState = Pick<EventFormState, 'resultTime' | 'resultPosition' | 'resultNotes'>

/** Carreras y tests tienen marca; concentraciones y otros, solo comentario. */
function hasTimedResult(eventType: ClientEventType) {
    return eventType === 'race' || eventType === 'test'
}

function resultFromEvent(event: ClientEvent | null): ResultFormState {
    return {
        resultTime: formatResultTime(event?.result_time_seconds) ?? '',
        resultPosition: event?.result_position ? String(event.result_position) : '',
        resultNotes: event?.result_notes ?? '',
    }
}

const eventTypeLabels: Record<ClientEventType, string> = {
    race: 'Carrera',
    test: 'Test',
    camp: 'Concentración',
    other: 'Otro',
}

const eventStatusLabels: Record<ClientEventStatus, string> = {
    planned: 'Planificado',
    completed: 'Completado',
    cancelled: 'Cancelado',
}

const priorityLabels: Record<ClientEventPriority, string> = {
    a: 'A',
    b: 'B',
    c: 'C',
}

function toLocalDateInputValue(date: Date) {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
}

function startOfLocalDay(date: Date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function getDaysUntil(eventDate: string) {
    const today = startOfLocalDay(new Date())
    const date = startOfLocalDay(parseLocalDate(eventDate))
    return Math.round((date.getTime() - today.getTime()) / (24 * 60 * 60 * 1000))
}

function formatDaysUntil(days: number) {
    if (days === 0) return 'Hoy'
    if (days === 1) return 'Mañana'
    if (days > 1 && days < 7) return `${days} días`
    if (days >= 7) {
        const weeks = Math.floor(days / 7)
        const rest = days % 7
        const weeksLabel = rest === 0 ? `${weeks} sem` : `${weeks} sem ${rest} d`
        return `${weeksLabel} · ${days} días`
    }
    if (days === -1) return 'Ayer'
    return `Hace ${Math.abs(days)} días`
}

function createEmptyForm(): EventFormState {
    return {
        title: '',
        eventDate: toLocalDateInputValue(new Date()),
        eventType: 'race',
        status: 'planned',
        priority: 'b',
        location: '',
        target: '',
        notes: '',
        ...resultFromEvent(null),
    }
}

function formFromEvent(event: ClientEvent): EventFormState {
    return {
        title: event.title,
        eventDate: event.event_date,
        eventType: event.event_type,
        status: event.status,
        priority: event.priority,
        location: event.location ?? '',
        target: event.target ?? '',
        notes: event.notes ?? '',
        ...resultFromEvent(event),
    }
}

function EventDateTile({ eventDate }: { eventDate: string }) {
    const date = parseLocalDate(eventDate)

    return (
        <div className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-xl border bg-muted/45">
            <span className="text-lg font-bold leading-none">{format(date, 'dd')}</span>
            <span className="mt-1 text-[10px] font-semibold uppercase text-muted-foreground">
                {format(date, 'MMM', { locale: es }).replace('.', '')}
            </span>
        </div>
    )
}

function StatusBadge({ status }: { status: ClientEventStatus }) {
    if (status === 'completed') {
        return <Badge className="border-0 bg-emerald-500/10 text-emerald-600">Completado</Badge>
    }

    if (status === 'cancelled') {
        return <Badge className="border-0 bg-muted text-muted-foreground">Cancelado</Badge>
    }

    return <Badge className="border-0 bg-primary/10 text-primary">Planificado</Badge>
}

function PriorityBadge({ priority }: { priority: ClientEventPriority }) {
    return (
        <Badge
            variant="outline"
            className={cn(
                'px-2 py-0 text-[10px]',
                priority === 'a' && 'border-rose-500/30 text-rose-500',
                priority === 'b' && 'border-blue-500/30 text-blue-500',
                priority === 'c' && 'border-muted-foreground/25 text-muted-foreground'
            )}
        >
            Objetivo {priorityLabels[priority]}
        </Badge>
    )
}

function ResultFields({
    eventType,
    value,
    onChange,
}: {
    eventType: ClientEventType
    value: ResultFormState
    onChange: (next: ResultFormState) => void
}) {
    const timed = hasTimedResult(eventType)

    return (
        <div className="grid gap-4 sm:grid-cols-2">
            {timed && (
                <>
                    <label className="space-y-2">
                        <span className="text-sm font-medium">Marca</span>
                        <Input
                            value={value.resultTime}
                            onChange={event => onChange({ ...value, resultTime: event.target.value })}
                            placeholder="3:28:15"
                            inputMode="numeric"
                            autoComplete="off"
                        />
                        <span className="block text-xs text-muted-foreground">Horas:minutos:segundos o minutos:segundos.</span>
                    </label>
                    <label className="space-y-2">
                        <span className="text-sm font-medium">Puesto <span className="font-normal text-muted-foreground">(opcional)</span></span>
                        <Input
                            value={value.resultPosition}
                            onChange={event => onChange({ ...value, resultPosition: event.target.value })}
                            placeholder="152"
                            inputMode="numeric"
                            autoComplete="off"
                        />
                    </label>
                </>
            )}
            <label className="space-y-2 sm:col-span-2">
                <span className="text-sm font-medium">{timed ? 'Comentario' : 'Cómo fue'} <span className="font-normal text-muted-foreground">(opcional)</span></span>
                <Textarea
                    value={value.resultNotes}
                    onChange={event => onChange({ ...value, resultNotes: event.target.value })}
                    placeholder={timed ? 'Sensaciones, ritmo por tramos, incidencias...' : 'Qué tal fue, conclusiones...'}
                />
            </label>
        </div>
    )
}

function EventResultSummary({ event }: { event: ClientEvent }) {
    const time = formatResultTime(event.result_time_seconds)
    const pace = event.event_type === 'race'
        ? formatResultPace(event.result_time_seconds, eventDistanceKm(event))
        : null
    if (!time && !event.result_position && !event.result_notes) return null

    return (
        <div className="mt-3 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-emerald-700 dark:text-emerald-400">
                <Timer className="h-3 w-3" />
                Resultado
            </p>
            {(time || event.result_position) && (
                <p className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    {time && <span className="text-lg font-bold tabular-nums">{time}</span>}
                    {pace && <span className="text-sm text-muted-foreground tabular-nums">{pace}</span>}
                    {event.result_position && (
                        <span className="text-sm font-medium">Puesto {event.result_position.toLocaleString('es-ES')}</span>
                    )}
                </p>
            )}
            {event.result_notes && (
                <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{event.result_notes}</p>
            )}
        </div>
    )
}

function EventCard({
    event,
    onEdit,
    onDelete,
    onComplete,
    onSetStatus,
    deleting,
}: {
    event: ClientEvent
    onEdit: (event: ClientEvent) => void
    onDelete: (event: ClientEvent) => void
    onComplete: (event: ClientEvent) => void
    onSetStatus: (event: ClientEvent, status: ClientEventStatus) => void
    deleting: boolean
}) {
    const daysUntil = getDaysUntil(event.event_date)
    const isInactive = event.status === 'completed' || event.status === 'cancelled'
    // Ya pasó y nadie lo ha cerrado: se pide el resultado
    const awaitingResult = event.status === 'planned' && daysUntil < 0

    return (
        <Card className={cn('p-4 transition-colors', isInactive && 'bg-muted/25')}>
            <div className="flex gap-4">
                <EventDateTile eventDate={event.event_date} />
                <div className="min-w-0 flex-1">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                                <h3 className="min-w-0 truncate text-sm font-semibold sm:text-base">{event.title}</h3>
                                <PriorityBadge priority={event.priority} />
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                <span className="inline-flex items-center gap-1">
                                    <Trophy className="h-3.5 w-3.5" />
                                    {eventTypeLabels[event.event_type]}
                                </span>
                                {event.location && (
                                    <span className="inline-flex items-center gap-1">
                                        <MapPin className="h-3.5 w-3.5" />
                                        {event.location}
                                    </span>
                                )}
                            </div>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <StatusBadge status={event.status} />
                            <span className={cn(
                                'min-w-[4.75rem] text-right text-xs font-semibold',
                                daysUntil < 0 ? 'text-muted-foreground' : 'text-primary'
                            )}>
                                {formatDaysUntil(daysUntil)}
                            </span>
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <Button variant="ghost" size="icon" className="h-10 w-10 sm:h-8 sm:w-8">
                                        <MoreHorizontal className="h-4 w-4" />
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    {event.status !== 'completed' && (
                                        <DropdownMenuItem onClick={() => onComplete(event)} disabled={deleting}>
                                            <CheckCircle2 className="mr-2 h-4 w-4" />
                                            Marcar como completado
                                        </DropdownMenuItem>
                                    )}
                                    {event.status === 'completed' && (
                                        <DropdownMenuItem onClick={() => onComplete(event)} disabled={deleting}>
                                            <Timer className="mr-2 h-4 w-4" />
                                            Editar resultado
                                        </DropdownMenuItem>
                                    )}
                                    {event.status === 'planned' && (
                                        <DropdownMenuItem onClick={() => onSetStatus(event, 'cancelled')} disabled={deleting}>
                                            <XCircle className="mr-2 h-4 w-4" />
                                            Marcar como cancelado
                                        </DropdownMenuItem>
                                    )}
                                    {event.status !== 'planned' && (
                                        <DropdownMenuItem onClick={() => onSetStatus(event, 'planned')} disabled={deleting}>
                                            <RotateCcw className="mr-2 h-4 w-4" />
                                            Volver a planificado
                                        </DropdownMenuItem>
                                    )}
                                    <DropdownMenuItem onClick={() => onEdit(event)}>
                                        <Pencil className="mr-2 h-4 w-4" />
                                        Editar
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                        onClick={() => onDelete(event)}
                                        disabled={deleting}
                                        className="text-destructive focus:text-destructive"
                                    >
                                        <Trash2 className="mr-2 h-4 w-4" />
                                        Eliminar
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </div>
                    </div>

                    {(event.target || event.notes) && (
                        <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                            {event.target && (
                                <div className="rounded-lg bg-muted/40 px-3 py-2">
                                    <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                                        <Target className="h-3 w-3" />
                                        Objetivo
                                    </p>
                                    <p className="mt-1 text-sm">{event.target}</p>
                                </div>
                            )}
                            {event.notes && (
                                <div className="rounded-lg bg-muted/40 px-3 py-2">
                                    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                                        Notas
                                    </p>
                                    <p className="mt-1 line-clamp-2 text-sm">{event.notes}</p>
                                </div>
                            )}
                        </div>
                    )}

                    {event.status === 'completed' && <EventResultSummary event={event} />}

                    {awaitingResult && (
                        <div className="mt-3 flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                            <p className="text-sm">
                                <span className="font-medium">Ya ha pasado.</span>{' '}
                                <span className="text-muted-foreground">
                                    {hasTimedResult(event.event_type) ? '¿Cómo fue? Apunta la marca.' : '¿Se hizo?'}
                                </span>
                            </p>
                            <div className="flex shrink-0 gap-2">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="min-h-10 flex-1 sm:min-h-8 sm:flex-none"
                                    disabled={deleting}
                                    onClick={() => onSetStatus(event, 'cancelled')}
                                >
                                    No se hizo
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    className="min-h-10 flex-1 gap-1.5 sm:min-h-8 sm:flex-none"
                                    disabled={deleting}
                                    onClick={() => onComplete(event)}
                                >
                                    <CheckCircle2 className="h-4 w-4" />
                                    {hasTimedResult(event.event_type) ? 'Registrar resultado' : 'Completado'}
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </Card>
    )
}

export function EventsTab({ coachId, clientId, events, onRefresh }: EventsTabProps) {
    const { toast } = useToast()
    const [isPending, startTransition] = useTransition()
    const [dialogOpen, setDialogOpen] = useState(false)
    const [editingEvent, setEditingEvent] = useState<ClientEvent | null>(null)
    const [form, setForm] = useState<EventFormState>(createEmptyForm)
    const [resultEvent, setResultEvent] = useState<ClientEvent | null>(null)
    const [resultForm, setResultForm] = useState<ResultFormState>(() => resultFromEvent(null))

    const { upcomingEvents, pastEvents, nextEvent, mainObjectives } = useMemo(() => {
        const upcoming = events.filter(event => event.status === 'planned' && getDaysUntil(event.event_date) >= 0)
        const past = events.filter(event => event.status !== 'planned' || getDaysUntil(event.event_date) < 0)

        return {
            upcomingEvents: upcoming,
            pastEvents: past.slice().reverse(),
            nextEvent: upcoming[0] ?? null,
            mainObjectives: upcoming.filter(event => event.priority === 'a').length,
        }
    }, [events])

    const openCreateDialog = () => {
        setEditingEvent(null)
        setForm(createEmptyForm())
        setDialogOpen(true)
    }

    const openEditDialog = (event: ClientEvent) => {
        setEditingEvent(event)
        setForm(formFromEvent(event))
        setDialogOpen(true)
    }

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault()

        startTransition(async () => {
            const payload = {
                coachId,
                clientId,
                title: form.title,
                eventDate: form.eventDate,
                eventType: form.eventType,
                status: form.status,
                priority: form.priority,
                location: form.location,
                target: form.target,
                notes: form.notes,
                resultTime: form.resultTime,
                resultPosition: form.resultPosition,
                resultNotes: form.resultNotes,
            }

            const result = editingEvent
                ? await updateClientEventAction(editingEvent.id, payload)
                : await createClientEventAction(payload)

            if (result.success) {
                toast({
                    title: editingEvent ? 'Evento actualizado' : 'Evento creado',
                    description: editingEvent ? 'Los cambios se han guardado correctamente.' : 'Ya aparece en el workspace del atleta.',
                })
                setDialogOpen(false)
                onRefresh()
            } else {
                toast({
                    title: 'No se pudo guardar',
                    description: result.error,
                    variant: 'destructive',
                })
            }
        })
    }

    const openResultDialog = (event: ClientEvent) => {
        setResultEvent(event)
        setResultForm(resultFromEvent(event))
    }

    const handleSaveResult = (formEvent: FormEvent<HTMLFormElement>) => {
        formEvent.preventDefault()
        if (!resultEvent) return
        const wasCompleted = resultEvent.status === 'completed'

        startTransition(async () => {
            const result = await setClientEventStatusAction(coachId, clientId, resultEvent.id, 'completed', resultForm)
            if (result.success) {
                toast({
                    title: wasCompleted ? 'Resultado guardado' : 'Evento completado',
                    description: wasCompleted ? 'Se ha actualizado el resultado.' : 'Ya aparece en el historial con su resultado.',
                })
                setResultEvent(null)
                onRefresh()
            } else {
                toast({ title: 'No se pudo guardar', description: result.error, variant: 'destructive' })
            }
        })
    }

    const handleSetStatus = (event: ClientEvent, status: ClientEventStatus) => {
        startTransition(async () => {
            const result = await setClientEventStatusAction(coachId, clientId, event.id, status)
            if (result.success) {
                toast({
                    title: status === 'cancelled' ? 'Evento cancelado' : 'Evento planificado',
                    description: status === 'planned' && event.status === 'completed'
                        ? 'Se ha quitado el resultado.'
                        : undefined,
                })
                onRefresh()
            } else {
                toast({ title: 'No se pudo actualizar', description: result.error, variant: 'destructive' })
            }
        })
    }

    const handleDelete = (event: ClientEvent) => {
        startTransition(async () => {
            const result = await deleteClientEventAction(coachId, clientId, event.id)
            if (result.success) {
                toast({ title: 'Evento eliminado', description: 'El evento se ha quitado del calendario del atleta.' })
                onRefresh()
            } else {
                toast({ title: 'No se pudo eliminar', description: result.error, variant: 'destructive' })
            }
        })
    }

    return (
        <div className="space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h2 className="text-lg font-semibold">Eventos y carreras</h2>
                    <p className="text-sm text-muted-foreground">
                        Objetivos de competición, tests importantes y fechas que condicionan la planificación.
                    </p>
                </div>
                <Button onClick={openCreateDialog} className="w-full gap-2 sm:w-auto">
                    <CalendarPlus className="h-4 w-4" />
                    Crear evento
                </Button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
                <Card className="p-4">
                    <p className="text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">Próximo evento</p>
                    <p className="mt-2 text-lg font-semibold break-words">{nextEvent ? nextEvent.title : 'Sin fecha'}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                        {nextEvent ? formatDaysUntil(getDaysUntil(nextEvent.event_date)) : 'Crea una carrera o test objetivo'}
                    </p>
                </Card>
                <Card className="p-4">
                    <p className="text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">Eventos futuros</p>
                    <p className="mt-2 text-lg font-semibold">{upcomingEvents.length}</p>
                    <p className="mt-1 text-sm text-muted-foreground">Planificados para este atleta</p>
                </Card>
                <Card className="p-4">
                    <p className="text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">Objetivos A</p>
                    <p className="mt-2 text-lg font-semibold">{mainObjectives}</p>
                    <p className="mt-1 text-sm text-muted-foreground">Fechas clave de mayor prioridad</p>
                </Card>
            </div>

            {events.length === 0 ? (
                <Card className="p-6 text-center sm:p-10">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                        <Flag className="h-6 w-6" />
                    </div>
                    <h3 className="mt-4 font-semibold">Sin eventos todavía</h3>
                    <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                        Añade la carrera objetivo, un test de rendimiento o una fecha límite para que la planificación tenga contexto.
                    </p>
                    <Button onClick={openCreateDialog} className="mt-4 w-full gap-2 sm:w-auto">
                        <CalendarPlus className="h-4 w-4" />
                        Crear primer evento
                    </Button>
                </Card>
            ) : (
                <div className="space-y-6">
                    <section className="space-y-3">
                        <div className="flex items-center gap-2">
                            <CircleDot className="h-4 w-4 text-primary" />
                            <h3 className="text-sm font-semibold">Próximos eventos</h3>
                            <Badge variant="secondary">{upcomingEvents.length}</Badge>
                        </div>
                        {upcomingEvents.length > 0 ? (
                            <div className="space-y-3">
                                {upcomingEvents.map(event => (
                                    <EventCard
                                        key={event.id}
                                        event={event}
                                        onEdit={openEditDialog}
                                        onDelete={handleDelete}
                                        onComplete={openResultDialog}
                                        onSetStatus={handleSetStatus}
                                        deleting={isPending}
                                    />
                                ))}
                            </div>
                        ) : (
                            <Card className="p-6 text-center text-sm text-muted-foreground">
                                No hay eventos futuros planificados.
                            </Card>
                        )}
                    </section>

                    {pastEvents.length > 0 && (
                        <section className="space-y-3">
                            <div className="flex items-center gap-2">
                                <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
                                <h3 className="text-sm font-semibold">Historial</h3>
                                <Badge variant="secondary">{pastEvents.length}</Badge>
                            </div>
                            <div className="space-y-3">
                                {pastEvents.map(event => (
                                    <EventCard
                                        key={event.id}
                                        event={event}
                                        onEdit={openEditDialog}
                                        onDelete={handleDelete}
                                        onComplete={openResultDialog}
                                        onSetStatus={handleSetStatus}
                                        deleting={isPending}
                                    />
                                ))}
                            </div>
                        </section>
                    )}
                </div>
            )}

            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>{editingEvent ? 'Editar evento' : 'Crear evento'}</DialogTitle>
                        <DialogDescription>
                            Registra carreras, tests o fechas importantes que deben orientar la planificación.
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="grid gap-4 sm:grid-cols-2">
                            <label className="space-y-2 sm:col-span-2">
                                <span className="text-sm font-medium">Nombre del evento</span>
                                <Input
                                    value={form.title}
                                    onChange={event => setForm(prev => ({ ...prev, title: event.target.value }))}
                                    placeholder="10K Ciudad de México"
                                    required
                                />
                            </label>

                            <label className="space-y-2">
                                <span className="text-sm font-medium">Fecha</span>
                                <Input
                                    type="date"
                                    value={form.eventDate}
                                    onChange={event => setForm(prev => ({ ...prev, eventDate: event.target.value }))}
                                    required
                                />
                            </label>

                            <label className="space-y-2">
                                <span className="text-sm font-medium">Tipo</span>
                                <Select
                                    value={form.eventType}
                                    onValueChange={(value: ClientEventType) => setForm(prev => ({ ...prev, eventType: value }))}
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="race">Carrera</SelectItem>
                                        <SelectItem value="test">Test</SelectItem>
                                        <SelectItem value="camp">Concentración</SelectItem>
                                        <SelectItem value="other">Otro</SelectItem>
                                    </SelectContent>
                                </Select>
                            </label>

                            <label className="space-y-2">
                                <span className="text-sm font-medium">Prioridad</span>
                                <Select
                                    value={form.priority}
                                    onValueChange={(value: ClientEventPriority) => setForm(prev => ({ ...prev, priority: value }))}
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="a">Objetivo A</SelectItem>
                                        <SelectItem value="b">Objetivo B</SelectItem>
                                        <SelectItem value="c">Objetivo C</SelectItem>
                                    </SelectContent>
                                </Select>
                            </label>

                            <label className="space-y-2">
                                <span className="text-sm font-medium">Estado</span>
                                <Select
                                    value={form.status}
                                    onValueChange={(value: ClientEventStatus) => setForm(prev => ({ ...prev, status: value }))}
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="planned">Planificado</SelectItem>
                                        <SelectItem value="completed">Completado</SelectItem>
                                        <SelectItem value="cancelled">Cancelado</SelectItem>
                                    </SelectContent>
                                </Select>
                            </label>

                            <label className="space-y-2">
                                <span className="text-sm font-medium">Ubicación</span>
                                <Input
                                    value={form.location}
                                    onChange={event => setForm(prev => ({ ...prev, location: event.target.value }))}
                                    placeholder="Madrid"
                                />
                            </label>

                            <label className="space-y-2">
                                <span className="text-sm font-medium">Objetivo</span>
                                <Input
                                    value={form.target}
                                    onChange={event => setForm(prev => ({ ...prev, target: event.target.value }))}
                                    placeholder="Sub 45 min, acabar fuerte..."
                                />
                            </label>

                            {form.status === 'completed' && (
                                <div className="space-y-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4 sm:col-span-2">
                                    <p className="flex items-center gap-1.5 text-sm font-semibold">
                                        <Timer className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                                        Resultado
                                    </p>
                                    <ResultFields
                                        eventType={form.eventType}
                                        value={form}
                                        onChange={next => setForm(prev => ({ ...prev, ...next }))}
                                    />
                                </div>
                            )}

                            <label className="space-y-2 sm:col-span-2">
                                <span className="text-sm font-medium">Notas</span>
                                <Textarea
                                    value={form.notes}
                                    onChange={event => setForm(prev => ({ ...prev, notes: event.target.value }))}
                                    placeholder="Detalles logísticos, estrategia, referencias de ritmo o ajustes del taper."
                                />
                            </label>
                        </div>

                        <DialogFooter>
                            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                                Cancelar
                            </Button>
                            <Button type="submit" disabled={isPending} className="gap-2">
                                {form.status === 'completed' ? <CheckCircle2 className="h-4 w-4" /> : form.status === 'cancelled' ? <XCircle className="h-4 w-4" /> : <Flag className="h-4 w-4" />}
                                {isPending ? 'Guardando...' : editingEvent ? 'Guardar cambios' : 'Crear evento'}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <Dialog open={resultEvent !== null} onOpenChange={open => { if (!open) setResultEvent(null) }}>
                <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>
                            {resultEvent?.status === 'completed' ? 'Editar resultado' : 'Marcar como completado'}
                        </DialogTitle>
                        <DialogDescription>
                            {resultEvent
                                ? `${resultEvent.title} · ${format(parseLocalDate(resultEvent.event_date), "d 'de' MMMM yyyy", { locale: es })}`
                                : null}
                            {resultEvent?.target ? ` · Objetivo: ${resultEvent.target}` : null}
                        </DialogDescription>
                    </DialogHeader>
                    {resultEvent && (
                        <form onSubmit={handleSaveResult} className="space-y-4">
                            <ResultFields eventType={resultEvent.event_type} value={resultForm} onChange={setResultForm} />
                            <DialogFooter>
                                <Button type="button" variant="outline" onClick={() => setResultEvent(null)}>
                                    Cancelar
                                </Button>
                                <Button type="submit" disabled={isPending} className="gap-2">
                                    <CheckCircle2 className="h-4 w-4" />
                                    {isPending ? 'Guardando...' : resultEvent.status === 'completed' ? 'Guardar resultado' : 'Marcar como completado'}
                                </Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
        </div>
    )
}
