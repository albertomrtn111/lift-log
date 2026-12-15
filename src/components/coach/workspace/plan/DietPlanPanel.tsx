'use client'

import { useState } from 'react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { AIActionButton } from '@/components/ui/ai-action-button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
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
    Plus,
    Pencil,
    Copy,
    Archive,
    MoreVertical,
    ChevronDown,
    AlertCircle,
    Utensils,
} from 'lucide-react'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import {
    useActiveDietPlan,
    useDietPlanStructure,
    useDietPlans,
    useArchiveDietPlan,
    useDuplicateDietPlan,
} from '@/hooks/useDietOptions'
import type { DayType, DietPlan, DietPlanWithStructure } from '@/data/nutrition/types'
import { DietOptionsWizard } from './DietOptionsWizard'
import { FreeDietEditor } from './FreeDietEditor'
import { NewDietDialog } from './NewDietDialog'
import { OptionMacroView, mealTargetLabel, savedDayRange, savedMealRange } from './diet-editor/OptionMacroView'
import { DailyOptionsRange, referenceForDayType, useMacroPlanReference } from './diet-editor/MealTargets'
import { isUnevenRange } from '@/lib/nutrition/diet-macros'
import { DietCsvImportWizard } from './DietCsvImportWizard'
import { usePlanStartIntent } from '@/components/coach/onboarding/plan-start'
import { DietPlansHistory } from './DietPlansHistory'
import { AINutritionDialog } from './AINutritionDialog'

interface DietPlanPanelProps {
    coachId: string
    clientId: string
}

// Labels for all day_type values (including future weekly support)
const DAY_TYPE_LABELS: Record<DayType, string> = {
    default: 'Normal',
    training: 'Entreno',
    rest: 'Descanso',
    mon: 'Lunes',
    tue: 'Martes',
    wed: 'Miércoles',
    thu: 'Jueves',
    fri: 'Viernes',
    sat: 'Sábado',
    sun: 'Domingo',
}

export function DietPlanPanel({ coachId, clientId }: DietPlanPanelProps) {
    // 1. Fetch both specific active plan AND full list
    const { data: activeFromQuery, isLoading: loadingActive, error: errorActive, refetch } = useActiveDietPlan(coachId, clientId)
    const { data: allPlans } = useDietPlans(coachId, clientId)

    // 2. Derive robust active plan (Query preferred, List fallback)
    const activeFromList = allPlans?.find(p => p.status === 'active') || null
    const activePlan = activeFromQuery || activeFromList

    // 3. Fetch structure based on derived ID
    const { data: structure, isLoading: loadingStructure } = useDietPlanStructure(activePlan?.id || null)

    const archiveMutation = useArchiveDietPlan(clientId)
    const duplicateMutation = useDuplicateDietPlan(clientId)

    // Con macros y sin macros son dos editores distintos
    const [newDietOpen, setNewDietOpen] = useState(false)
    const [wizardOpen, setWizardOpen] = useState(false)
    const [freeEditorOpen, setFreeEditorOpen] = useState(false)
    const [editingPlanId, setEditingPlanId] = useState<string | null>(null)
    const [csvImportOpen, setCsvImportOpen] = useState(false)
    usePlanStartIntent('csv', () => setCsvImportOpen(true))
    const [archiveDialogOpen, setArchiveDialogOpen] = useState(false)
    const [planToArchive, setPlanToArchive] = useState<DietPlan | null>(null)

    const isLoading = loadingActive || (activePlan && loadingStructure)

    const openEditor = (planId: string | null, withMacros: boolean) => {
        setEditingPlanId(planId)
        if (withMacros) setWizardOpen(true)
        else setFreeEditorOpen(true)
    }

    const editPlan = (planId: string) => {
        const plan = allPlans?.find(p => p.id === planId) ?? (activePlan?.id === planId ? activePlan : null)
        openEditor(planId, plan?.with_macros !== false)
    }

    const handleImportCsv = () => {
        setCsvImportOpen(true)
    }

    const handleEdit = () => {
        if (activePlan) editPlan(activePlan.id)
    }

    const handleDuplicate = () => {
        if (!activePlan) return
        duplicateMutation.mutate({ planId: activePlan.id })
    }

    const handleArchive = () => {
        if (!activePlan) return
        setPlanToArchive(activePlan)
        setArchiveDialogOpen(true)
    }

    const confirmArchive = () => {
        if (!planToArchive) return
        archiveMutation.mutate(planToArchive.id)
        setArchiveDialogOpen(false)
        setPlanToArchive(null)
    }

    if (isLoading) {
        return (
            <Card className="p-6 space-y-4">
                <Skeleton className="h-6 w-48" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-32 w-full" />
            </Card>
        )
    }

    if (errorActive) {
        return (
            <Card className="p-6">
                <div className="text-center text-destructive">
                    <AlertCircle className="h-8 w-8 mx-auto mb-2" />
                    <p>Error al cargar la dieta</p>
                    <Button variant="outline" size="sm" className="mt-2" onClick={() => refetch()}>
                        Reintentar
                    </Button>
                </div>
            </Card>
        )
    }

    const draftPlans = (allPlans || []).filter(p => p.status === 'draft')

    return (
        <>
            <Card className="rounded-2xl border-border/70 p-4 sm:p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-lg font-semibold">Dieta por opciones</h3>
                    <div className="flex flex-wrap gap-2">
                        <AINutritionDialog
                            coachId={coachId}
                            clientId={clientId}
                            nutritionType="options_diet"
                            trigger={
                                <AIActionButton size="sm" className="rounded-full">IA Dieta</AIActionButton>
                            }
                        />
                        {activePlan && (
                            // modal={false}: estos menús abren ventanas (editor, archivar). Con el menú
                            // modal, al cerrar la ventana la página se quedaba sin responder a los clics.
                            <DropdownMenu modal={false}>
                                <DropdownMenuTrigger asChild>
                                    <Button variant="outline" size="sm" className="rounded-full" aria-label="Acciones del plan activo">
                                        <MoreVertical className="h-4 w-4" />
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    <DropdownMenuItem onClick={handleEdit}>
                                        <Pencil className="h-4 w-4 mr-2" />
                                        Editar
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={handleDuplicate}>
                                        <Copy className="h-4 w-4 mr-2" />
                                        Duplicar
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={handleArchive} className="text-destructive">
                                        <Archive className="h-4 w-4 mr-2" />
                                        Archivar
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        )}
                        <Button size="sm" variant="outline" className="rounded-full" onClick={() => setNewDietOpen(true)}>
                            <Plus className="h-4 w-4 mr-1" />
                            Nueva
                        </Button>
                    </div>
                </div>

                {activePlan && structure ? (
                    <ActivePlanView plan={activePlan} structure={structure} clientId={clientId} />
                ) : (
                    <EmptyState onCreateClick={() => setNewDietOpen(true)} draftCount={draftPlans.length} />
                )}

            </Card>

            {/* Historial: borradores (también los del MCP) y dietas archivadas */}
            <DietPlansHistory
                coachId={coachId}
                clientId={clientId}
                activePlan={activePlan}
                onEdit={editPlan}
            />

            {/* DEV DEBUG */}
            {process.env.NODE_ENV === 'development' && (
                <Card className="mt-4 border-border/70 bg-card/95 p-4 font-mono text-xs text-card-foreground">
                    <p className="font-bold text-yellow-400 mb-2">DEBUG: Diet Plan Status</p>
                    <div className="grid grid-cols-2 gap-x-8 gap-y-1">
                        <span>Resolved Active ID:</span>
                        <span className={activePlan ? "text-green-400" : "text-red-400"}>
                            {activePlan?.id || 'None'}
                        </span>

                        <span>• From Query:</span>
                        <span className="text-blue-300">{activeFromQuery?.id || 'null'}</span>

                        <span>• From List:</span>
                        <span className="text-purple-300">{activeFromList?.id || 'null'}</span>

                        <span>Active Status (DB):</span>
                        <span className="text-blue-300">{activePlan?.status || 'N/A'}</span>

                        <span>Counts (All Plans):</span>
                        <span>{(allPlans || []).length}</span>

                        <div className="col-span-2 my-1 border-t border-border/70"></div>

                        <span>• Active count:</span>
                        <span>{(allPlans || []).filter(p => p.status === 'active').length}</span>

                        <span>• Draft count:</span>
                        <span>{(allPlans || []).filter(p => p.status === 'draft').length}</span>

                        <span>• Archived count:</span>
                        <span>{(allPlans || []).filter(p => p.status === 'archived').length}</span>
                    </div>
                </Card>
            )}

            {/* Nueva dieta: con o sin macros */}
            <NewDietDialog
                open={newDietOpen}
                onOpenChange={setNewDietOpen}
                onCreateWithMacros={() => openEditor(null, true)}
                onCreateWithoutMacros={() => openEditor(null, false)}
                onImportCsv={handleImportCsv}
            />

            <FreeDietEditor
                open={freeEditorOpen}
                onOpenChange={setFreeEditorOpen}
                coachId={coachId}
                clientId={clientId}
                editingPlanId={editingPlanId}
            />

            {/* Manual creation wizard */}
            <DietOptionsWizard
                open={wizardOpen}
                onOpenChange={setWizardOpen}
                coachId={coachId}
                clientId={clientId}
                editingPlanId={editingPlanId}
            />

            {/* CSV Import wizard */}
            <DietCsvImportWizard
                open={csvImportOpen}
                onOpenChange={setCsvImportOpen}
                coachId={coachId}
                clientId={clientId}
                hasActivePlan={!!activePlan}
            />

            {/* Archive Confirmation */}
            <AlertDialog open={archiveDialogOpen} onOpenChange={setArchiveDialogOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>¿Archivar dieta?</AlertDialogTitle>
                        <AlertDialogDescription>
                            La dieta &quot;{planToArchive?.name}&quot; se archivará y dejará de estar activa.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={confirmArchive}>Archivar</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}

function ActivePlanView({ plan, structure, clientId }: { plan: DietPlan; structure: DietPlanWithStructure; clientId: string }) {
    // Get unique day types from meals
    const dayTypes = [...new Set(structure.meals.map(m => m.day_type))] as DayType[]
    const macroPlan = useMacroPlanReference(clientId)
    const withMacros = plan.with_macros !== false

    return (
        <div className="space-y-4">
            <div className="rounded-2xl border border-border/70 bg-muted/30 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                    <h4 className="min-w-0 font-semibold leading-snug">{plan.name}</h4>
                    <Badge
                        variant="secondary"
                        className={plan.status === 'active' ? 'border-0 bg-success/10 text-success' : undefined}
                    >
                        {/* El badge depende solo del estado */}
                        {plan.status === 'active' ? 'Activo' : plan.status === 'draft' ? 'Borrador' : 'Archivado'}
                    </Badge>
                    {!withMacros && <Badge variant="outline">Sin macros</Badge>}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                    Desde el {format(new Date(plan.effective_from), "d 'de' MMMM yyyy", { locale: es })}
                    {plan.effective_to && ` · hasta el ${format(new Date(plan.effective_to), "d 'de' MMMM yyyy", { locale: es })}`}
                </p>
            </div>

            {dayTypes.length > 1 ? (
                <Tabs defaultValue={dayTypes[0]} className="w-full">
                    <TabsList className="w-full grid" style={{ gridTemplateColumns: `repeat(${dayTypes.length}, 1fr)` }}>
                        {dayTypes.map(dt => (
                            <TabsTrigger key={dt} value={dt}>
                                {DAY_TYPE_LABELS[dt]}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                    {dayTypes.map(dt => (
                        <TabsContent key={dt} value={dt} className="space-y-3">
                            {withMacros && (
                                <DailyOptionsRange
                                    range={savedDayRange(structure.meals.filter(m => m.day_type === dt))}
                                    reference={referenceForDayType(macroPlan, dt)}
                                />
                            )}
                            <MealsList meals={structure.meals.filter(m => m.day_type === dt)} withMacros={withMacros} />
                        </TabsContent>
                    ))}
                </Tabs>
            ) : (
                <div className="space-y-3">
                    {withMacros && (
                        <DailyOptionsRange
                            range={savedDayRange(structure.meals)}
                            reference={referenceForDayType(macroPlan, dayTypes[0] ?? 'default')}
                        />
                    )}
                    <MealsList meals={structure.meals} withMacros={withMacros} />
                </div>
            )}
        </div>
    )
}

function MealsList({ meals, withMacros }: { meals: DietPlanWithStructure['meals']; withMacros: boolean }) {
    return (
        <div className="space-y-2">
            {meals.map(meal => (
                <Collapsible key={meal.id}>
                    <Card className="overflow-hidden">
                        <CollapsibleTrigger className="w-full flex items-center justify-between gap-3 p-4 hover:bg-muted/30 transition-colors">
                            <div className="flex min-w-0 items-center gap-2">
                                <Utensils className="h-4 w-4 shrink-0 text-muted-foreground" />
                                <span className="min-w-0 text-left">
                                    <span className="font-medium">{meal.name}</span>
                                    {/* En el móvil, el rango va debajo del nombre */}
                                    {withMacros && <MealRangeLabel meal={meal} className="block sm:hidden" />}
                                </span>
                                {withMacros && mealTargetLabel(meal) && (
                                    <span className="hidden text-xs tabular-nums text-muted-foreground sm:inline">· {mealTargetLabel(meal)}</span>
                                )}
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                                {withMacros && <MealRangeLabel meal={meal} className="hidden sm:inline" />}
                                <Badge variant="secondary" className="whitespace-nowrap">{meal.options.length} {meal.options.length === 1 ? 'opción' : 'opciones'}</Badge>
                                <ChevronDown className="h-4 w-4 text-muted-foreground" />
                            </div>
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                            <div className="border-t divide-y">
                                {meal.options.map(option => (
                                    <div key={option.id} className="p-4">
                                        <OptionMacroView meal={meal} option={option} withMacros={withMacros} />
                                    </div>
                                ))}
                            </div>
                        </CollapsibleContent>
                    </Card>
                </Collapsible>
            ))}
        </div>
    )
}

/** kcal de la opción más ligera a la más completa; en ámbar si se separan demasiado */
function MealRangeLabel({ meal, className }: { meal: DietPlanWithStructure['meals'][number]; className?: string }) {
    const range = savedMealRange(meal)
    if (!range) return null
    const uneven = isUnevenRange(range)
    const low = Math.round(range.min.kcal)
    const high = Math.round(range.max.kcal)
    return (
        <span
            className={cn('whitespace-nowrap text-xs tabular-nums', uneven ? 'font-medium text-amber-600 dark:text-amber-400' : 'text-muted-foreground', className)}
            title={uneven ? 'Las opciones no son equivalentes: el atleta come distinto según cuál elija' : 'Las opciones se parecen entre sí'}
        >
            {low === high ? `${low} kcal` : `${low}–${high} kcal`}
        </span>
    )
}

function EmptyState({
    onCreateClick,
    draftCount,
}: {
    onCreateClick: () => void
    draftCount: number
}) {
    return (
        <div className="text-center py-8 space-y-2">
            <AlertCircle className="h-12 w-12 text-muted-foreground mx-auto mb-3 opacity-30" />
            <p className="text-muted-foreground">Sin dieta por opciones activa</p>
            {draftCount > 0 && (
                <p className="text-sm text-primary">
                    {draftCount === 1 ? 'Tienes un borrador' : `Tienes ${draftCount} borradores`} en el historial de abajo: ábrelo para revisarlo y activarlo.
                </p>
            )}
            <div className="flex items-center justify-center gap-2 mt-4">
                <Button variant="outline" onClick={onCreateClick}>
                    <Plus className="h-4 w-4 mr-1" />
                    Nueva dieta
                </Button>
            </div>
        </div>
    )
}
