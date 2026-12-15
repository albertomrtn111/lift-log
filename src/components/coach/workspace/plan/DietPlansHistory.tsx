'use client'

import { useEffect, useRef, useState } from 'react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
    AlertCircle,
    Archive,
    ChevronDown,
    ChevronUp,
    Copy,
    Eye,
    History,
    Loader2,
    MoreHorizontal,
    Pencil,
    Play,
    Trash2,
    Utensils,
} from 'lucide-react'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import {
    useActivateDietPlan,
    useArchiveDietPlan,
    useDeleteDietPlan,
    useDietPlans,
    useDuplicateDietPlan,
} from '@/hooks/useDietOptions'
import type { DietPlan, DietPlanStatus } from '@/data/nutrition/types'
import { DietPlanViewerModal } from './DietPlanViewerModal'

interface DietPlansHistoryProps {
    coachId: string
    clientId: string
    /** Dieta activa ahora (se archiva al activar otra) */
    activePlan?: DietPlan | null
    /** Abre el editor con esa dieta */
    onEdit: (planId: string) => void
}

const STATUS_CONFIG: Record<DietPlanStatus, { label: string; variant: 'default' | 'secondary' | 'outline' }> = {
    active: { label: 'Activa', variant: 'default' },
    draft: { label: 'Borrador', variant: 'secondary' },
    scheduled: { label: 'Programada', variant: 'secondary' },
    archived: { label: 'Archivada', variant: 'outline' },
}

const shortDate = (value: string) => format(new Date(`${value.slice(0, 10)}T12:00:00`), 'd MMM yy', { locale: es })

/** Fechas de cada dieta: cuándo se creó un borrador o qué periodo estuvo activa una archivada */
function planDates(plan: DietPlan) {
    if (plan.status === 'archived') {
        return `${shortDate(plan.effective_from)} → ${plan.effective_to ? shortDate(plan.effective_to) : 'sin fin'}`
    }
    return `Creada el ${shortDate(plan.created_at)}`
}

/**
 * Historial de dietas por opciones: borradores (también los del MCP) y dietas
 * archivadas, como el historial de programas de entrenamiento. Activar una
 * archiva la que estaba activa.
 */
export function DietPlansHistory({ coachId, clientId, activePlan, onEdit }: DietPlansHistoryProps) {
    const { data: allPlans, isLoading, error, refetch } = useDietPlans(coachId, clientId)
    const duplicateMutation = useDuplicateDietPlan(clientId)
    const activateMutation = useActivateDietPlan(coachId, clientId)
    const archiveMutation = useArchiveDietPlan(clientId)
    const deleteMutation = useDeleteDietPlan(clientId)

    const [viewingPlanId, setViewingPlanId] = useState<string | null>(null)
    const [activatingPlan, setActivatingPlan] = useState<DietPlan | null>(null)
    const [deletingPlanId, setDeletingPlanId] = useState<string | null>(null)
    const [isExpanded, setIsExpanded] = useState(false)

    // Todo lo que no es la dieta activa: borradores primero, después las archivadas
    const historyPlans = (allPlans || [])
        .filter(plan => plan.status !== 'active')
        .sort((a, b) => {
            const priority: Record<DietPlanStatus, number> = { draft: 0, scheduled: 0, archived: 1, active: 2 }
            const byStatus = (priority[a.status] ?? 9) - (priority[b.status] ?? 9)
            if (byStatus !== 0) return byStatus
            return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        })
    const draftCount = historyPlans.filter(plan => plan.status === 'draft' || plan.status === 'scheduled').length

    // Con borradores pendientes (p. ej. del MCP), el historial se abre solo
    const autoExpanded = useRef(false)
    useEffect(() => {
        if (autoExpanded.current || draftCount === 0) return
        autoExpanded.current = true
        setIsExpanded(true)
    }, [draftCount])

    const viewingPlan = historyPlans.find(plan => plan.id === viewingPlanId) ?? null

    const handleDuplicate = (plan: DietPlan) => {
        duplicateMutation.mutate({
            planId: plan.id,
            overrides: {
                name: `Copia de ${plan.name}`,
                status: 'draft',
                effective_from: new Date().toISOString().split('T')[0],
                effective_to: null,
            },
        })
    }

    const confirmActivate = () => {
        if (!activatingPlan) return
        activateMutation.mutate(activatingPlan.id)
        setActivatingPlan(null)
    }

    const handleDelete = async () => {
        if (!deletingPlanId) return
        await deleteMutation.mutateAsync(deletingPlanId)
        setDeletingPlanId(null)
    }

    if (isLoading) {
        return (
            <Card className="p-4">
                <Skeleton className="h-6 w-48 mb-4" />
                <Skeleton className="h-24 w-full" />
            </Card>
        )
    }

    if (error) {
        return (
            <Card className="p-4">
                <div className="text-center text-destructive">
                    <AlertCircle className="h-6 w-6 mx-auto mb-2" />
                    <p className="text-sm">Error al cargar el historial de dietas</p>
                    <Button variant="outline" size="sm" className="mt-2" onClick={() => refetch()}>
                        Reintentar
                    </Button>
                </div>
            </Card>
        )
    }

    const busy = activateMutation.isPending || archiveMutation.isPending || deleteMutation.isPending

    return (
        <>
            <Card className="rounded-2xl border-border/70 p-4">
                <button
                    type="button"
                    onClick={() => setIsExpanded(!isExpanded)}
                    className="flex w-full items-center justify-between gap-2 text-left"
                    aria-expanded={isExpanded}
                >
                    <h3 className="flex flex-wrap items-center gap-2 font-medium">
                        <History className="h-4 w-4 text-muted-foreground" />
                        Historial de dietas
                        <Badge variant="secondary">{historyPlans.length}</Badge>
                        {draftCount > 0 && (
                            <Badge className="border-0 bg-primary/10 text-primary hover:bg-primary/10">
                                {draftCount} {draftCount === 1 ? 'borrador' : 'borradores'}
                            </Badge>
                        )}
                    </h3>
                    {isExpanded ? (
                        <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
                    ) : (
                        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                    )}
                </button>

                {isExpanded && (
                    <div className="mt-4">
                        {historyPlans.length === 0 ? (
                            <div className="py-8 text-center text-muted-foreground">
                                <Utensils className="mx-auto mb-3 h-10 w-10 opacity-30" />
                                <p className="text-sm">No hay dietas anteriores</p>
                                <p className="mt-1 text-xs">Los borradores y las dietas archivadas aparecerán aquí</p>
                            </div>
                        ) : (
                            <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
                                {historyPlans.map(plan => {
                                    const status = STATUS_CONFIG[plan.status] ?? STATUS_CONFIG.archived
                                    const isDraft = plan.status === 'draft' || plan.status === 'scheduled'
                                    return (
                                        <li key={plan.id} className="flex items-center gap-2 py-2.5 pl-3.5 pr-1.5">
                                            <button type="button" onClick={() => setViewingPlanId(plan.id)} className="min-w-0 flex-1 text-left">
                                                <span className="line-clamp-2 text-sm font-semibold leading-snug">{plan.name}</span>
                                                <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                                                    <Badge
                                                        variant={status.variant}
                                                        className={isDraft ? 'border-0 bg-primary/10 px-1.5 py-0 text-[10px] text-primary hover:bg-primary/10' : 'px-1.5 py-0 text-[10px]'}
                                                    >
                                                        {status.label}
                                                    </Badge>
                                                    {plan.with_macros === false && <span>Sin macros ·</span>}
                                                    <span>{planDates(plan)}</span>
                                                </span>
                                            </button>
                                            {isDraft && (
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    className="hidden h-8 shrink-0 rounded-full sm:inline-flex"
                                                    onClick={() => setActivatingPlan(plan)}
                                                    disabled={busy}
                                                >
                                                    <Play className="h-3.5 w-3.5" />
                                                    Activar
                                                </Button>
                                            )}
                                            {/* modal={false}: estas acciones abren ventanas; con el menú modal, al cerrarlas la página se quedaba sin clics */}
                                            <DropdownMenu modal={false}>
                                                <DropdownMenuTrigger asChild>
                                                    <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0 rounded-full" disabled={busy} aria-label={`Acciones de ${plan.name}`}>
                                                        <MoreHorizontal className="h-4 w-4" />
                                                    </Button>
                                                </DropdownMenuTrigger>
                                                <DropdownMenuContent align="end">
                                                    <DropdownMenuItem onClick={() => setViewingPlanId(plan.id)}>
                                                        <Eye className="mr-2 h-4 w-4" />
                                                        Ver dieta
                                                    </DropdownMenuItem>
                                                    <DropdownMenuItem onClick={() => setActivatingPlan(plan)}>
                                                        <Play className="mr-2 h-4 w-4" />
                                                        Activar
                                                    </DropdownMenuItem>
                                                    <DropdownMenuItem onClick={() => onEdit(plan.id)}>
                                                        <Pencil className="mr-2 h-4 w-4" />
                                                        Editar
                                                    </DropdownMenuItem>
                                                    <DropdownMenuItem onClick={() => handleDuplicate(plan)} disabled={duplicateMutation.isPending}>
                                                        <Copy className="mr-2 h-4 w-4" />
                                                        Duplicar como borrador
                                                    </DropdownMenuItem>
                                                    <DropdownMenuSeparator />
                                                    {isDraft ? (
                                                        <DropdownMenuItem onClick={() => archiveMutation.mutate(plan.id)}>
                                                            <Archive className="mr-2 h-4 w-4" />
                                                            Archivar
                                                        </DropdownMenuItem>
                                                    ) : (
                                                        <DropdownMenuItem
                                                            onClick={() => setDeletingPlanId(plan.id)}
                                                            className="text-destructive focus:text-destructive"
                                                        >
                                                            <Trash2 className="mr-2 h-4 w-4" />
                                                            Eliminar
                                                        </DropdownMenuItem>
                                                    )}
                                                </DropdownMenuContent>
                                            </DropdownMenu>
                                        </li>
                                    )
                                })}
                            </ul>
                        )}
                    </div>
                )}
            </Card>

            {/* Ver la dieta, con sus acciones al pie */}
            <DietPlanViewerModal
                planId={viewingPlanId}
                open={!!viewingPlanId}
                onOpenChange={(open) => !open && setViewingPlanId(null)}
                footer={viewingPlan ? (
                    <>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setViewingPlanId(null)
                                onEdit(viewingPlan.id)
                            }}
                        >
                            <Pencil className="h-4 w-4" />
                            Editar
                        </Button>
                        <Button
                            onClick={() => {
                                setViewingPlanId(null)
                                setActivatingPlan(viewingPlan)
                            }}
                            disabled={busy}
                        >
                            <Play className="h-4 w-4" />
                            Activar esta dieta
                        </Button>
                    </>
                ) : undefined}
            />

            {/* Activar: la dieta activa pasa al historial */}
            <AlertDialog open={!!activatingPlan} onOpenChange={(open) => !open && setActivatingPlan(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>¿Activar esta dieta?</AlertDialogTitle>
                        <AlertDialogDescription>
                            «{activatingPlan?.name}» será la dieta del atleta desde hoy.
                            {activePlan
                                ? ` La dieta activa ahora, «${activePlan.name}», se archivará y quedará en este historial.`
                                : ''}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={confirmActivate}>Activar</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Eliminar (solo archivadas) */}
            <AlertDialog open={!!deletingPlanId} onOpenChange={(open) => !open && setDeletingPlanId(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>¿Eliminar la dieta?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Esta acción no se puede deshacer. Se eliminará la dieta archivada con sus comidas y opciones.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={handleDelete}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            disabled={deleteMutation.isPending}
                        >
                            {deleteMutation.isPending ? (
                                <>
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    Eliminando…
                                </>
                            ) : (
                                'Eliminar'
                            )}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
