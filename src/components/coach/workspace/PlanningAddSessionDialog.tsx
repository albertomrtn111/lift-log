"use client"

import { useState, useTransition, useEffect, useMemo } from "react"
import { format, parseISO } from "date-fns"
import { es } from "date-fns/locale"
import {
    Dumbbell,
    Footprints,
    CalendarPlus,
    Loader2,
    FileText,
    PenLine,
    Search,
    Check,
    ArrowLeft,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog"
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { ScrollArea } from "@/components/ui/scroll-area"

import { getActiveProgram, scheduleStrengthSession, scheduleCardioSession } from "@/app/(coach)/coach/workspace/planning-actions"
import { getTemplates } from "../../../../app/(coach)/coach/templates/actions"
import { CardioSessionForm, type CardioLegacySubmit } from "./CardioSessionForm"
import { CardioSessionEditorDialog, type CardioEditorPayload } from "./CardioSessionEditorDialog"
import { forgetLegacyCardioEditor, prefersLegacyCardioEditor } from "@/components/coach/cardio-editor/CardioSessionEditor"
import { useCardioEditorContext } from "./use-cardio-editor-context"
import { cardioIcon, sportToneClass } from "@/components/cardio/cardio-icons"
import { resolveCardioCategory, STRENGTH_CATEGORY } from "@/lib/cardio/taxonomy"
import { cardioTemplateInput, toEditorTemplates } from "@/components/coach/templates/cardio-template"
import type { CardioCategory, CardioPlanInput } from "@/types/cardio-plan"
import type { TrainingTemplate } from "@/types/templates"
import { cn } from "@/lib/utils"

// Añadir una sesión al calendario del coach (diseño §1.1): Fuerza o Cardio.
// Cardio abre el editor por pasos, con las plantillas en «Empezar desde…» y
// Híbrido / Hyrox como un deporte más. Con «Usar el editor anterior», el
// formulario antiguo (con la lista de plantillas solo si hay alguna).

function templateInput(template: TrainingTemplate): CardioPlanInput {
    return cardioTemplateInput(template)
}

function templateCategory(template: TrainingTemplate) {
    return resolveCardioCategory(cardioTemplateInput(template))
}

function TemplateIcon({ category, selected }: { category: CardioCategory; selected: boolean }) {
    const Icon = cardioIcon(category.icon)
    return (
        <div className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
            selected ? "bg-primary text-primary-foreground" : cn("nt-sport-tile", sportToneClass(category.tone))
        )}>
            {selected ? <Check className="h-5 w-5" /> : <Icon className="h-5 w-5" />}
        </div>
    )
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
interface PlanningAddSessionDialogProps {
    clientId: string;
    coachId: string;
    date: string;
    onSessionAdded: () => void;
}

type SessionType = 'strength' | 'cardio' | null;
type CardioMode = 'choose' | 'template-list' | 'editor';

export function PlanningAddSessionDialog({ clientId, coachId, date, onSessionAdded }: PlanningAddSessionDialogProps) {
    const [open, setOpen] = useState(false);
    const [step, setStep] = useState<1 | 2>(1);
    const [sessionType, setSessionType] = useState<SessionType>(null);
    const [isPending, startTransition] = useTransition();
    const { toast } = useToast();

    // Strength State
    const [activeProgram, setActiveProgram] = useState<any>(null);
    const [selectedDayId, setSelectedDayId] = useState<string>("");
    const [loadingProgram, setLoadingProgram] = useState(false);

    // Cardio: editor por pasos y, como respaldo, el anterior
    const [stepEditorOpen, setStepEditorOpen] = useState(false);
    const [cardioMode, setCardioMode] = useState<CardioMode>('choose');
    const [templates, setTemplates] = useState<TrainingTemplate[]>([]);
    const [templatesLoaded, setTemplatesLoaded] = useState(false);
    const [loadingTemplates, setLoadingTemplates] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedTemplate, setSelectedTemplate] = useState<TrainingTemplate | null>(null);
    const [legacyInitial, setLegacyInitial] = useState<CardioPlanInput | null>(null);
    const editorContext = useCardioEditorContext(clientId, 'run', stepEditorOpen);

    // Fetch Active Program when dialog opens or session type changes to strength
    useEffect(() => {
        if (open && sessionType === 'strength' && !activeProgram) {
            setLoadingProgram(true);
            getActiveProgram(clientId)
                .then(res => {
                    if (res.success) {
                        setActiveProgram(res.data);
                    } else {
                        toast({
                            title: "Error",
                            description: "No se pudo cargar el programa activo.",
                            variant: "destructive"
                        });
                    }
                })
                .finally(() => setLoadingProgram(false));
        }
    }, [open, sessionType, clientId, activeProgram, toast]);

    // Plantillas de cardio (una vez): para «Empezar desde…» y para el editor anterior
    useEffect(() => {
        if ((open || stepEditorOpen) && !templatesLoaded && !loadingTemplates) {
            setLoadingTemplates(true);
            getTemplates('cardio')
                .then(data => setTemplates(data))
                .catch((_err: unknown) => { /* sin plantillas se puede crear igual */ })
                .finally(() => { setLoadingTemplates(false); setTemplatesLoaded(true) });
        }
    }, [open, stepEditorOpen, templatesLoaded, loadingTemplates]);

    const filteredTemplates = useMemo(() => {
        if (!searchQuery.trim()) return templates;
        const q = searchQuery.toLowerCase();
        return templates.filter(t =>
            t.name.toLowerCase().includes(q) ||
            t.description?.toLowerCase().includes(q) ||
            t.tags?.some(tag => tag.toLowerCase().includes(q))
        );
    }, [templates, searchQuery]);

    const editorTemplates = useMemo(() => toEditorTemplates(templates), [templates]);

    const handleReset = () => {
        setStep(1);
        setSessionType(null);
        setSelectedDayId("");
        setCardioMode('choose');
        setSearchQuery('');
        setSelectedTemplate(null);
        setLegacyInitial(null);
    };

    // Editor anterior: lista de plantillas solo si hay alguna
    const openLegacyCardio = () => {
        setSessionType('cardio');
        setLegacyInitial(null);
        if (templates.length > 0) {
            setCardioMode('choose');
            setStep(1);
        } else {
            setCardioMode('editor');
            setStep(2);
        }
        setOpen(true);
    };

    const handleSelectType = (type: 'strength' | 'cardio') => {
        if (type === 'strength') {
            setSessionType(type);
            setStep(2);
            return;
        }
        if (prefersLegacyCardioEditor()) {
            openLegacyCardio();
            return;
        }
        // El editor por pasos va en su propio contenedor (pantalla completa en el móvil)
        setOpen(false);
        handleReset();
        setStepEditorOpen(true);
    };

    // When user picks "Crear desde cero"
    const handleCardioFromScratch = () => {
        setLegacyInitial(null);
        setCardioMode('editor');
        setStep(2);
    };

    // When user picks "Usar plantilla"
    const handleShowTemplateList = () => {
        setCardioMode('template-list');
    };

    // When user selects a template and confirms
    const handleConfirmTemplate = () => {
        if (!selectedTemplate) return;
        setLegacyInitial(templateInput(selectedTemplate));
        setCardioMode('editor');
        setStep(2);
    };

    // Go back within cardio sub-steps
    const handleCardioBack = () => {
        if (cardioMode === 'template-list') {
            setCardioMode('choose');
            setSearchQuery('');
            setSelectedTemplate(null);
        } else if (cardioMode === 'editor' && templates.length > 0) {
            setCardioMode('choose');
            setLegacyInitial(null);
            setStep(1);
        } else {
            // Back to type selection
            setCardioMode('choose');
            setLegacyInitial(null);
            setStep(1);
            setSessionType(null);
        }
    };

    // SUBMIT STRENGTH
    const handleStrengthSubmit = () => {
        if (!selectedDayId || !activeProgram) return;

        startTransition(async () => {
            const result = await scheduleStrengthSession({
                clientId,
                date,
                programId: activeProgram.id,
                dayId: selectedDayId,
            });

            if (result.success) {
                toast({
                    title: "Sesión agendada",
                    description: "La sesión de fuerza se ha añadido al calendario.",
                    className: "bg-green-500 text-white border-none",
                });
                onSessionAdded();
                setOpen(false);
                handleReset();
            } else {
                toast({
                    title: "Error",
                    description: result.error || "No se pudo agendar la sesión.",
                    variant: "destructive"
                });
            }
        });
    };

    // SUBMIT CARDIO: los dos editores guardan con la misma acción (prepareCardioPlan en el servidor)
    const saveCardio = async (name: string, draft: CardioEditorPayload['draft']) => {
        const result = await scheduleCardioSession({ clientId, coachId, date, name, draft });
        if (!result.success) throw new Error(result.error || "No se pudo agendar la sesión.");
        toast({
            title: "Sesión agendada",
            description: "La sesión de cardio se ha añadido al calendario.",
        });
        onSessionAdded();
    };

    const handleEditorSave = async (payload: CardioEditorPayload) => {
        await saveCardio(payload.name, payload.draft);
        setStepEditorOpen(false);
    };

    const handleLegacySubmit = async (data: CardioLegacySubmit) => {
        await new Promise<void>((resolve, reject) => {
            startTransition(async () => {
                try {
                    await saveCardio(data.name, data.draft);
                    setOpen(false);
                    handleReset();
                    resolve();
                } catch (error) {
                    reject(error);
                }
            });
        });
    };

    // Compute dialog title
    const dialogTitle = (() => {
        if (step === 2 && sessionType === 'cardio') {
            return `Sesión de cardio · ${format(parseISO(date), "d 'de' MMMM", { locale: es })}`;
        }
        return `Añadir sesión · ${format(parseISO(date), "EEEE d 'de' MMMM", { locale: es })}`;
    })();

    const dialogDescription = (() => {
        if (sessionType === 'cardio' && cardioMode === 'choose') {
            return 'Elige cómo quieres añadir la sesión de cardio.';
        }
        if (sessionType === 'cardio' && cardioMode === 'template-list') {
            return 'Selecciona una plantilla para empezar.';
        }
        if (step === 2 && sessionType === 'cardio') {
            return selectedTemplate
                ? `Basada en «${selectedTemplate.name}». Puedes cambiar todo antes de guardar.`
                : 'Configura los detalles de la sesión.';
        }
        return 'Agenda un entrenamiento para este día.';
    })();

    const StrengthIcon = cardioIcon(STRENGTH_CATEGORY.icon);

    return (
        <>
        <Dialog open={open} onOpenChange={(val) => {
            setOpen(val);
            if (!val) handleReset();
        }}>
            <DialogTrigger asChild>
                <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-primary/20 hover:text-primary" aria-label="Añadir sesión a este día" title="Añadir sesión">
                    <CalendarPlus className="h-4 w-4" />
                </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-[640px]">
                <DialogHeader className="pr-8 text-left">
                    <DialogTitle className="leading-snug">{dialogTitle}</DialogTitle>
                    <DialogDescription>{dialogDescription}</DialogDescription>
                </DialogHeader>

                {/* Paso 1: Fuerza o Cardio (Híbrido / Hyrox es un deporte dentro de Cardio) */}
                {step === 1 && !sessionType && (
                    <div className="grid grid-cols-1 gap-3 py-4 min-[420px]:grid-cols-2">
                        <button
                            type="button"
                            className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card p-4 text-left transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => handleSelectType('strength')}
                        >
                            <span className={cn("nt-sport-tile flex h-11 w-11 shrink-0 items-center justify-center rounded-xl", sportToneClass(STRENGTH_CATEGORY.tone))}>
                                <StrengthIcon className="h-6 w-6" />
                            </span>
                            <span className="min-w-0">
                                <span className="block font-semibold">Fuerza</span>
                                <span className="block text-xs text-muted-foreground">Un día del programa activo</span>
                            </span>
                        </button>

                        <button
                            type="button"
                            className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card p-4 text-left transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => handleSelectType('cardio')}
                        >
                            <span className={cn("nt-sport-tile flex h-11 w-11 shrink-0 items-center justify-center rounded-xl", sportToneClass('run'))}>
                                <Footprints className="h-6 w-6" />
                            </span>
                            <span className="min-w-0">
                                <span className="block font-semibold">Cardio</span>
                                <span className="block text-xs text-muted-foreground">Carrera, bici, natación, Hyrox…</span>
                            </span>
                        </button>
                    </div>
                )}

                {/* Editor anterior: usar plantilla o crear desde cero (solo si hay plantillas) */}
                {step === 1 && sessionType === 'cardio' && cardioMode === 'choose' && (
                    <div className="space-y-4 py-4">
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={handleCardioBack}
                            className="p-0 h-auto font-normal text-muted-foreground hover:text-foreground"
                        >
                            <ArrowLeft className="mr-1 h-4 w-4" /> Volver
                        </Button>

                        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
                            <Card
                                className="cursor-pointer hover:border-primary hover:bg-primary/5 transition-all"
                                onClick={handleShowTemplateList}
                            >
                                <CardContent className="flex items-center gap-3 p-4">
                                    <div className="rounded-xl bg-primary/10 p-3">
                                        <FileText className="h-6 w-6 text-primary" />
                                    </div>
                                    <div>
                                        <h3 className="font-semibold">Usar plantilla</h3>
                                        <p className="text-xs text-muted-foreground">Rellena con una plantilla existente</p>
                                    </div>
                                </CardContent>
                            </Card>

                            <Card
                                className="cursor-pointer hover:border-primary hover:bg-primary/5 transition-all"
                                onClick={handleCardioFromScratch}
                            >
                                <CardContent className="flex items-center gap-3 p-4">
                                    <div className="rounded-xl bg-primary/10 p-3">
                                        <PenLine className="h-6 w-6 text-primary" />
                                    </div>
                                    <div>
                                        <h3 className="font-semibold">Crear desde cero</h3>
                                        <p className="text-xs text-muted-foreground">Formulario vacío</p>
                                    </div>
                                </CardContent>
                            </Card>
                        </div>
                    </div>
                )}

                {/* ═══════════════════════════════════════════════ */}
                {/* CARDIO SUB-STEP: Template list                 */}
                {/* ═══════════════════════════════════════════════ */}
                {step === 1 && sessionType === 'cardio' && cardioMode === 'template-list' && (
                    <div className="space-y-4 py-2">
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={handleCardioBack}
                            className="p-0 h-auto font-normal text-muted-foreground hover:text-foreground"
                        >
                            <ArrowLeft className="mr-1 h-4 w-4" /> Volver
                        </Button>

                        {/* Search */}
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                            <Input
                                placeholder="Buscar plantilla..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="pl-9"
                            />
                        </div>

                        {/* Template list */}
                        {loadingTemplates ? (
                            <div className="flex justify-center py-8">
                                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                            </div>
                        ) : filteredTemplates.length === 0 ? (
                            <div className="text-center py-8 text-muted-foreground">
                                <FileText className="h-8 w-8 mx-auto mb-2 opacity-40" />
                                <p className="text-sm">
                                    {templates.length === 0
                                        ? 'No tienes plantillas de cardio. Crea una en Plantillas.'
                                        : 'No se encontraron plantillas con esa búsqueda.'}
                                </p>
                            </div>
                        ) : (
                            <ScrollArea className="max-h-[280px]">
                                <div className="space-y-2 pr-2">
                                    {filteredTemplates.map((template) => {
                                        const category = templateCategory(template);
                                        const isSelected = selectedTemplate?.id === template.id;
                                        return (
                                            <Card
                                                key={template.id}
                                                className={cn(
                                                    "cursor-pointer transition-all hover:bg-accent/50",
                                                    isSelected && "border-primary bg-primary/5"
                                                )}
                                                onClick={() => setSelectedTemplate(template)}
                                            >
                                                <CardContent className="p-3 flex items-center gap-3">
                                                    <TemplateIcon category={category} selected={isSelected} />
                                                    <div className="flex-1 min-w-0">
                                                        <p className="font-medium text-sm truncate">{template.name}</p>
                                                        <p className="text-xs text-muted-foreground truncate">
                                                            <span>{category.label}</span>
                                                            {template.description && (
                                                                <span> · {template.description}</span>
                                                            )}
                                                        </p>
                                                    </div>
                                                    {template.tags && template.tags.length > 0 && (
                                                        <div className="hidden sm:flex gap-1 shrink-0">
                                                            {template.tags.slice(0, 2).map((tag, i) => (
                                                                <Badge key={i} variant="secondary" className="text-[10px] px-1.5 py-0">
                                                                    {tag}
                                                                </Badge>
                                                            ))}
                                                        </div>
                                                    )}
                                                </CardContent>
                                            </Card>
                                        );
                                    })}
                                </div>
                            </ScrollArea>
                        )}

                        {/* Confirm button */}
                        <div className="flex justify-end pt-2">
                            <Button
                                onClick={handleConfirmTemplate}
                                disabled={!selectedTemplate}
                            >
                                Continuar con plantilla
                            </Button>
                        </div>
                    </div>
                )}

                {/* ═══════════════════════════════════════════════ */}
                {/* STEP 2: STRENGTH FORM                          */}
                {/* ═══════════════════════════════════════════════ */}
                {step === 2 && sessionType === 'strength' && (
                    <div className="space-y-6 py-4">
                        <div className="flex items-center justify-between">
                            <Button variant="ghost" size="sm" onClick={() => { setStep(1); setSessionType(null); }} className="p-0 h-auto font-normal text-muted-foreground hover:text-foreground">
                                <ArrowLeft className="mr-1 h-4 w-4" /> Volver
                            </Button>
                        </div>

                        {loadingProgram ? (
                            <div className="flex justify-center py-8">
                                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                            </div>
                        ) : activeProgram ? (
                            <div className="space-y-4">
                                <div className="space-y-2">
                                    <Label>Programa Activo: <span className="font-bold">{activeProgram.name}</span></Label>
                                    <Select value={selectedDayId} onValueChange={setSelectedDayId}>
                                        <SelectTrigger>
                                            <SelectValue placeholder="Selecciona un día de entrenamiento" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {activeProgram.training_days?.map((day: any) => (
                                                <SelectItem key={day.id} value={day.id}>
                                                    {day.order}. {day.name}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>

                                <div className="flex justify-end pt-4">
                                    <Button onClick={handleStrengthSubmit} disabled={!selectedDayId || isPending}>
                                        {isPending ? "Agendando..." : "Agendar Sesión"}
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <div className="text-center py-8 text-muted-foreground">
                                <p>No hay un programa de entrenamiento activo para este cliente.</p>
                                <Button variant="link" onClick={() => { setStep(1); setSessionType(null); }}>Volver</Button>
                            </div>
                        )}
                    </div>
                )}

                {/* ═══════════════════════════════════════════════ */}
                {/* STEP 2: CARDIO (editor anterior)               */}
                {/* ═══════════════════════════════════════════════ */}
                {step === 2 && sessionType === 'cardio' && (
                    <div className="space-y-4">
                        <div className="flex items-center justify-between mb-2">
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={handleCardioBack}
                                className="p-0 h-auto font-normal text-muted-foreground hover:text-foreground"
                            >
                                <ArrowLeft className="mr-1 h-4 w-4" /> Volver
                            </Button>
                        </div>

                        <CardioSessionForm
                            key={selectedTemplate?.id || 'blank'}
                            initial={legacyInitial}
                            onSubmit={handleLegacySubmit}
                            isSubmitting={isPending}
                            onCancel={handleCardioBack}
                            onUseNewEditor={() => {
                                forgetLegacyCardioEditor();
                                setOpen(false);
                                handleReset();
                                setStepEditorOpen(true);
                            }}
                        />
                    </div>
                )}

            </DialogContent>
        </Dialog>

        <CardioSessionEditorDialog
            open={stepEditorOpen && editorContext.ready}
            initial={null}
            date={date}
            context={editorContext.context}
            templates={editorTemplates}
            onSave={handleEditorSave}
            onClose={() => setStepEditorOpen(false)}
            onUseLegacyEditor={() => {
                setStepEditorOpen(false);
                openLegacyCardio();
            }}
        />
        </>
    )
}
