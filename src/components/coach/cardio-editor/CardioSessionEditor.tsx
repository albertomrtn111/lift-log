'use client'

import { useCallback, useDeferredValue, useEffect, useId, useMemo, useReducer, useRef, useState, type MutableRefObject } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { MoreHorizontal, X } from 'lucide-react'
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
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cardioSessionTypeDef } from '@/lib/cardio/taxonomy'
import type { CardioPlanContext, CardioPlanInput } from '@/types/cardio-plan'
import type { CatalogExercise } from '@/lib/training/exercise-catalog'
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog'
import { cn } from '@/lib/utils'
import {
    CARDIO_EDITOR_MODE_KEY,
    CARDIO_LEGACY_EDITOR_KEY,
    createEditorState,
    declarableTotals,
    descriptionRepeatsSteps,
    editorContext,
    editorDirtyKey,
    editorPayload,
    editorReducer,
    editorView,
    explainTotals,
    isPristinePreset,
    issuesById,
    locateNode,
    prepareEditorState,
    sessionName,
    suggestedName,
    totalsLine,
    type CardioEditorPayload,
    type CardioEditorState,
    type CardioEditorTemplate,
} from './editor-state'
import {
    AddPill,
    EditorEnvContext,
    EditorIntensityBar,
    EditorPanel,
    FieldErrors,
    SmallLabel,
    inputClass,
    linkButtonClass,
    textareaClass,
    useDesktop,
    type EditorAction,
    type EditorEnv,
} from './editor-ui'
import { ModeSwitch, SportTypePicker } from './SportTypePicker'
import { StartFromMenu } from './StartFromMenu'
import { StepList } from './StepList'
import { StepSheet, type StepPlace } from './StepSheet'
import { AthletePreviewButton, AthletePreviewPanel } from './AthletePreview'
import { TotalsBar } from './TotalsBar'
import { HyroxOptions } from './HyroxOptions'
import { buildStationCatalog, emptyStationCatalog } from './stations'

// Editor de sesiones de cardio por pasos (diseño §1.1). No llama al servidor:
// recibe la fila (o nada si es nueva) y el contexto de umbrales del atleta, y
// devuelve en `onSave` lo que hay que guardar. La vista previa es la ficha del
// atleta con la fila preparada con la misma función que usará el servidor.

export interface CardioSessionEditorProps {
    variant?: 'session' | 'template'
    /** Fila guardada (`cardioPlanInput`) o null para crear. */
    initial: CardioPlanInput | null
    /** Fecha de la sesión (AAAA-MM-DD), solo para la cabecera y la vista previa. */
    date?: string | null
    /** Umbrales del atleta (`buildCardioPlanContext`). Sin él se usa el guardado en la fila. */
    context?: CardioPlanContext | null
    /**
     * Umbrales de cada deporte. Mandan sobre `context`: la vista previa, los
     * esqueletos y «Lo verá así» usan siempre los del deporte elegido.
     */
    contexts?: Record<string, CardioPlanContext | null> | null
    templates?: CardioEditorTemplate[]
    /** Deporte con el que empieza una sesión nueva. */
    sport?: string
    onSave: (payload: CardioEditorPayload) => void | Promise<void>
    onClose: () => void
    /** «Usar el editor anterior» (diseño §6.5). Sin él no se ofrece. */
    onUseLegacyEditor?: () => void
    /**
     * El editor deja aquí su «cerrar» con aviso de cambios sin guardar, para
     * que el diálogo lo use con la tecla Escape.
     */
    closeRequestRef?: MutableRefObject<(() => void) | null>
    /**
     * Catálogo común de ejercicios para las estaciones (solo lectura). Sin él,
     * el editor lo lee con `useExerciseCatalog` cuando la sesión es híbrida.
     */
    exercises?: CatalogExercise[] | null
}

/** Lee el catálogo compartido de la página (solo lectura) y lo pasa al editor. */
function SharedCatalogLoader({ onLoad }: { onLoad: (exercises: CatalogExercise[], loading: boolean) => void }) {
    const { exercises, loading } = useExerciseCatalog()
    useEffect(() => { onLoad(exercises, loading) }, [exercises, loading, onLoad])
    return null
}

function readLastMode(): string | null {
    try {
        return window.localStorage.getItem(CARDIO_EDITOR_MODE_KEY)
    } catch {
        return null
    }
}

function rememberMode(mode: string) {
    try {
        window.localStorage.setItem(CARDIO_EDITOR_MODE_KEY, mode)
    } catch {
        // sin almacenamiento (ventana privada): no pasa nada
    }
}

/** ¿El entrenador eligió «Usar el editor anterior»? (se recuerda en su navegador) */
export function prefersLegacyCardioEditor(): boolean {
    try {
        return window.localStorage.getItem(CARDIO_LEGACY_EDITOR_KEY) === '1'
    } catch {
        return false
    }
}

/** Vuelve a abrir siempre el editor por pasos. */
export function forgetLegacyCardioEditor() {
    try {
        window.localStorage.removeItem(CARDIO_LEGACY_EDITOR_KEY)
    } catch {
        // nada
    }
}

function formatHeaderDate(date: string | null | undefined): string | null {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
    const value = new Date(`${date}T12:00:00`)
    const weekday = value.toLocaleDateString('es-ES', { weekday: 'long' })
    const day = value.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '')
    return `${weekday} ${day}`
}

function headerTitle(variant: 'session' | 'template', editing: boolean, date: string | null | undefined, name: string) {
    if (variant === 'template') return editing ? `Editar plantilla${name ? ` · ${name}` : ''}` : 'Nueva plantilla de cardio'
    const day = formatHeaderDate(date)
    if (editing) return `Editar sesión · ${name || day || ''}`.replace(/ · $/, '')
    return day ? `Nueva sesión · ${day}` : 'Nueva sesión de cardio'
}

export function CardioSessionEditor({
    variant = 'session', initial, date = null, context, contexts, templates = [], sport: startSport, onSave, onClose, onUseLegacyEditor, exercises, closeRequestRef,
}: CardioSessionEditorProps) {
    const uid = useId()
    const desktop = useDesktop()
    const [state, dispatch] = useReducer(
        editorReducer,
        null,
        (): CardioEditorState => createEditorState({ initial, variant, context: context ?? null, contexts: contexts ?? null, lastMode: initial ? null : readLastMode(), sport: startSport }),
    )
    const [expandedId, setExpandedId] = useState<string | null>(null)
    const [attempted, setAttempted] = useState(false)
    const [saving, setSaving] = useState(false)
    const [saveError, setSaveError] = useState<string | null>(null)
    const [confirmText, setConfirmText] = useState(false)
    // Salir sin guardar: se pregunta si hay cambios
    const [confirmLeave, setConfirmLeave] = useState<null | 'close' | 'legacy'>(null)
    const [startKey] = useState(() => editorDirtyKey(state))
    const [showNotes, setShowNotes] = useState(() => Boolean(state.coachNotes))
    const focusAfterSave = useRef<string | null>(null)

    // Catálogo de ejercicios para las estaciones: el que llega o el compartido de la página
    const [sharedCatalog, setSharedCatalog] = useState<{ exercises: CatalogExercise[]; loading: boolean } | null>(null)
    const onSharedCatalog = useCallback((list: CatalogExercise[], loading: boolean) => setSharedCatalog({ exercises: list, loading }), [])
    const catalogLoading = exercises === undefined && (sharedCatalog?.loading ?? true)
    const sharedExercises = sharedCatalog?.exercises
    const stationCatalog = useMemo(() => {
        const source = exercises !== undefined ? exercises : sharedExercises
        return source?.length ? buildStationCatalog(source) : emptyStationCatalog()
    }, [exercises, sharedExercises])
    const needsCatalog = state.sport === 'hybrid'
    useEffect(() => {
        if (stationCatalog.entries.length) dispatch({ type: 'catalog', catalog: stationCatalog })
    }, [stationCatalog])

    // Lo derivado (preparar, vista previa y totales) va un paso por detrás al escribir rápido.
    const deferred = useDeferredValue(state)
    const result = useMemo(() => prepareEditorState(deferred, { previous: initial }), [deferred, initial])
    const view = useMemo(() => editorView(deferred, result.prepared, { id: initial?.id ?? null, date }), [deferred, result.prepared, initial, date])
    const issuesKey = JSON.stringify(result.issues)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const allErrors = useMemo(() => issuesById(result.issues), [issuesKey])
    const emptyErrors = useMemo(() => new Map<string, string[]>(), [])
    const errorsById = attempted ? allErrors : emptyErrors
    const declarable = useMemo(() => (deferred.mode === 'steps' && deferred.sections.some(section => section.items.length) ? declarableTotals(deferred) : null), [deferred])
    const explanation = useMemo(() => explainTotals(view, result.prepared?.warnings ?? []), [view, result.prepared])

    const typeDef = cardioSessionTypeDef(state.sport, state.sessionType)
    const sportContext = editorContext(state)
    const domId = useCallback((nodeId: string) => `${uid}-n-${nodeId}`, [uid])
    const openStep = useCallback((id: string | null) => setExpandedId(id), [])
    const env = useMemo<EditorEnv>(() => ({
        dispatch: dispatch as (action: EditorAction) => void,
        sport: state.sport,
        soft: typeDef?.soft ?? false,
        context: sportContext,
        desktop,
        openStep,
        domId,
        catalog: stationCatalog,
        catalogLoading,
    }), [state.sport, typeDef?.soft, sportContext, desktop, openStep, domId, stationCatalog, catalogLoading])

    const editing = Boolean(initial)
    const name = sessionName(state)
    const title = headerTitle(variant, editing, date, name)

    const sheetNode = !desktop && expandedId ? locateNode(state.sections, expandedId) : null
    const sheetStep = sheetNode && sheetNode.node.type !== 'repeat' ? sheetNode.node : null
    const sheetPlace: StepPlace | null = sheetNode && sheetStep ? {
        sectionKind: sheetNode.sectionKind,
        inRepeat: sheetNode.depth > 0,
        canWrap: !(sheetNode.parentRepeat && ['emom', 'amrap'].includes(sheetNode.parentRepeat.format ?? '')) && sheetNode.depth + 1 <= 2,
        canUp: sheetNode.index > 0,
        canDown: sheetNode.index < sheetNode.length - 1,
    } : null

    // Un paso que desaparece (eliminar, deshacer) cierra su hoja o su fila
    useEffect(() => {
        if (expandedId && !locateNode(state.sections, expandedId)) setExpandedId(null)
    }, [expandedId, state.sections])

    useEffect(() => {
        if (!focusAfterSave.current) return
        const element = document.getElementById(focusAfterSave.current)
        focusAfterSave.current = null
        if (element) {
            element.scrollIntoView({ block: 'center', behavior: 'smooth' })
            element.focus({ preventScroll: true })
        }
    })

    const sessionProblems = attempted
        ? result.issues.filter(item => item.id === null && !['name', 'description', 'textDistance', 'textDuration'].includes(item.path)).map(item => item.message)
        : []
    const fieldErrors = (path: string) => (attempted ? result.issues.filter(item => item.id === null && item.path === path).map(item => item.message) : [])

    const changeMode = (mode: 'steps' | 'text') => {
        if (mode === state.mode) return
        if (mode === 'text' && state.sections.some(section => section.items.length)) {
            setConfirmText(true)
            return
        }
        dispatch({ type: 'mode', mode })
        rememberMode(mode)
    }

    const save = async () => {
        setAttempted(true)
        setSaveError(null)
        const fresh = prepareEditorState(state, { previous: initial })
        if (!fresh.prepared || fresh.issues.length) {
            const first = fresh.issues[0]
            if (first?.id) {
                focusAfterSave.current = domId(first.id)
                if (!desktop && locateNode(state.sections, first.id)?.node.type !== 'repeat') setExpandedId(null)
            } else if (first) {
                focusAfterSave.current = `${uid}-field-${first.path}`
            }
            if (first?.path === 'name') focusAfterSave.current = null
            return
        }
        setSaving(true)
        try {
            await onSave(editorPayload(state, fresh.draft))
        } catch (error) {
            setSaveError(error instanceof Error && error.message ? error.message : 'No se ha podido guardar. Inténtalo de nuevo.')
        } finally {
            setSaving(false)
        }
    }

    const leaveToLegacy = () => {
        try {
            window.localStorage.setItem(CARDIO_LEGACY_EDITOR_KEY, '1')
        } catch {
            // nada
        }
        onUseLegacyEditor?.()
    }

    const dirty = editorDirtyKey(state) !== startKey
    const requestClose = () => (dirty ? setConfirmLeave('close') : onClose())
    const useLegacy = () => (dirty ? setConfirmLeave('legacy') : leaveToLegacy())
    // Escape: primero cierra la fila abierta; después, el editor (con aviso)
    const requestEscape = () => {
        if (expandedId) setExpandedId(null)
        else requestClose()
    }
    useEffect(() => {
        if (!closeRequestRef) return
        closeRequestRef.current = requestEscape
        return () => { closeRequestRef.current = null }
    })

    const mustConfirmReplace = state.sections.some(section => section.items.length) && !isPristinePreset(state)
    const showRepeatNote = state.mode === 'steps' && descriptionRepeatsSteps(state.description)

    const descriptionField = (
        <div className="space-y-1.5">
            <SmallLabel htmlFor={`${uid}-field-description`}>Indicaciones para el atleta</SmallLabel>
            <textarea
                id={`${uid}-field-description`}
                className={textareaClass}
                value={state.description}
                placeholder="Lo que no cabe en los pasos: para qué es la sesión, qué priorizar…"
                onChange={event => dispatch({ type: 'field', field: 'description', value: event.target.value })}
            />
            <p className="text-[12px] text-muted-foreground">
                {showRepeatNote ? 'El atleta ya ve los pasos debajo. Aquí basta con lo que no cabe en ellos.' : 'Se le muestran encima de los pasos.'}
            </p>
        </div>
    )

    const notesField = showNotes ? (
        <div className="space-y-1.5">
            <SmallLabel htmlFor={`${uid}-notes`}>Notas del entrenador</SmallLabel>
            <textarea
                id={`${uid}-notes`}
                className={textareaClass}
                value={state.coachNotes}
                placeholder="Se ven al final de la sesión."
                onChange={event => dispatch({ type: 'field', field: 'coachNotes', value: event.target.value })}
            />
        </div>
    ) : (
        <div>
            <AddPill onClick={() => setShowNotes(true)}>Añadir nota</AddPill>
        </div>
    )

    const editorColumn = (
        <div className="space-y-4 lg:space-y-5">
            <EditorPanel title="Sesión">
                <SportTypePicker
                    sport={state.sport}
                    sessionType={state.sessionType}
                    poolLength={state.poolLength}
                    name={state.name}
                    suggested={suggestedName(state)}
                    nameTouched={state.nameTouched}
                    mode={state.mode}
                    nameErrors={fieldErrors('name')}
                    onMode={changeMode}
                    showMode={!desktop}
                />
            </EditorPanel>

            {state.mode === 'steps' ? (
                <>
                    <EditorPanel
                        title="Estructura"
                        action={<StartFromMenu sport={state.sport} templates={templates} mustConfirm={mustConfirmReplace} />}
                    >
                        <div className="space-y-5">
                            {state.hyrox && state.presetKey && state.sport === 'hybrid' && (
                                <HyroxOptions hyrox={state.hyrox} presetKey={state.presetKey} pristine={isPristinePreset(state)} />
                            )}
                            {state.previousText && (
                                <details className="rounded-xl border border-border bg-secondary/40 px-3 py-2">
                                    <summary className="cursor-pointer text-[13px] font-medium">Texto que tenías (no se guarda)</summary>
                                    <p className="mt-2 whitespace-pre-line text-[13px] text-muted-foreground">{state.previousText}</p>
                                    <button type="button" className={linkButtonClass} onClick={() => dispatch({ type: 'dismissPreviousText' })}>Quitar</button>
                                </details>
                            )}
                            <EditorIntensityBar chart={view.chart} />
                            <StepList sections={state.sections} view={view} expandedId={desktop ? expandedId : null} errorsById={errorsById} />
                        </div>
                    </EditorPanel>
                    <EditorPanel title="Para el atleta">
                        <div className="space-y-4">
                            {descriptionField}
                            {notesField}
                        </div>
                    </EditorPanel>
                </>
            ) : (
                <EditorPanel title="Entrenamiento">
                    <div className="space-y-4">
                        <div className="space-y-1.5">
                            <SmallLabel htmlFor={`${uid}-field-description`} className="sr-only">Entrenamiento</SmallLabel>
                            <textarea
                                id={`${uid}-field-description`}
                                className={cn(textareaClass, 'min-h-[180px]')}
                                value={state.freeText}
                                placeholder="45 min suaves + 6 rectas de 20 s"
                                aria-invalid={fieldErrors('description').length ? true : undefined}
                                aria-describedby={fieldErrors('description').length ? `${uid}-description-error` : undefined}
                                onChange={event => dispatch({ type: 'field', field: 'freeText', value: event.target.value })}
                            />
                            <FieldErrors id={`${uid}-description-error`} messages={fieldErrors('description')} />
                        </div>
                        <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
                            {([['textDistance', 'Distancia (km)', '10,5'], ['textDuration', 'Duración (min)', '50']] as const).map(([field, label, placeholder]) => (
                                <div key={field} className="space-y-1.5">
                                    <SmallLabel htmlFor={`${uid}-field-${field}`}>{label}</SmallLabel>
                                    <input
                                        id={`${uid}-field-${field}`}
                                        inputMode="decimal"
                                        autoComplete="off"
                                        className={inputClass}
                                        value={state[field]}
                                        placeholder={placeholder}
                                        aria-invalid={fieldErrors(field).length ? true : undefined}
                                        onChange={event => dispatch({ type: 'field', field, value: event.target.value })}
                                    />
                                    <FieldErrors id={`${uid}-${field}-error`} messages={fieldErrors(field)} />
                                </div>
                            ))}
                        </div>
                        {notesField}
                    </div>
                </EditorPanel>
            )}

            {!desktop && <AthletePreviewButton view={view} />}
        </div>
    )

    return (
        <EditorEnvContext.Provider value={env}>
            {exercises === undefined && needsCatalog && <SharedCatalogLoader onLoad={onSharedCatalog} />}
            <div className="flex h-full min-h-0 flex-col">
                <div className="flex shrink-0 items-center gap-2 border-b border-border/70 bg-background px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] lg:gap-3 lg:px-6 lg:py-3.5">
                    <DialogPrimitive.Title className="min-w-0 flex-1 truncate text-base font-semibold tracking-[-0.01em] lg:text-[19px]">{title}</DialogPrimitive.Title>
                    {desktop && <ModeSwitch mode={state.mode} onMode={changeMode} />}
                    {onUseLegacyEditor && (
                        <DropdownMenu>
                            <DropdownMenuTrigger
                                className="inline-flex h-11 w-11 lg:h-10 lg:w-10 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                aria-label="Más opciones del editor"
                            >
                                <MoreHorizontal className="h-4 w-4" aria-hidden />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                                <DropdownMenuItem onSelect={useLegacy}>Usar el editor anterior</DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                    <button
                        type="button"
                        onClick={requestClose}
                        className="inline-flex h-11 w-11 lg:h-10 lg:w-10 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label="Cerrar sin guardar"
                    >
                        <X className="h-4 w-4" aria-hidden />
                    </button>
                </div>

                {desktop ? (
                    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto]">
                        <div className="min-h-0 overflow-y-auto bg-secondary/35 px-6 py-5 dark:bg-background" data-editor-column>{editorColumn}</div>
                        <aside className="min-h-0 overflow-y-auto border-l border-border/70 bg-background px-6 py-5 dark:bg-secondary/25">
                            <AthletePreviewPanel view={view} />
                        </aside>
                    </div>
                ) : (
                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-secondary/35 px-3 py-3 dark:bg-background" data-editor-column>{editorColumn}</div>
                )}

                <TotalsBar
                    line={totalsLine(view)}
                    declarable={declarable}
                    declared={state.declared}
                    sport={state.sport}
                    explanation={explanation}
                    problems={sessionProblems}
                    saveError={saveError}
                    saving={saving}
                    onSave={save}
                    onCancel={requestClose}
                    saveLabel={variant === 'template' ? 'Guardar plantilla' : 'Guardar'}
                    desktop={desktop}
                />
            </div>

            {!desktop && (
                <StepSheet
                    step={sheetStep}
                    place={sheetPlace}
                    errors={sheetStep ? errorsById.get(sheetStep.id) : undefined}
                    errorId={`${uid}-sheet-error`}
                    onClose={() => setExpandedId(null)}
                />
            )}

            <AlertDialog open={confirmLeave !== null} onOpenChange={open => { if (!open) setConfirmLeave(null) }}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>¿Salir sin guardar?</AlertDialogTitle>
                        <AlertDialogDescription>Perderás los cambios que has hecho en esta sesión.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Seguir editando</AlertDialogCancel>
                        <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={() => {
                                const target = confirmLeave
                                setConfirmLeave(null)
                                if (target === 'legacy') leaveToLegacy()
                                else onClose()
                            }}
                        >
                            Salir sin guardar
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={confirmText} onOpenChange={setConfirmText}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>¿Pasar a texto libre?</AlertDialogTitle>
                        <AlertDialogDescription>Los pasos pasarán a ser texto. Puedes volver atrás mientras no guardes.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Seguir por pasos</AlertDialogCancel>
                        <AlertDialogAction onClick={() => { dispatch({ type: 'mode', mode: 'text' }); rememberMode('text') }}>Pasar a texto</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </EditorEnvContext.Provider>
    )
}
