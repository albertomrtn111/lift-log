'use client'

import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useRef } from 'react'
import type { CardioPlanContext, CardioPlanInput } from '@/types/cardio-plan'
import type { CatalogExercise } from '@/lib/training/exercise-catalog'
import { CardioSessionEditor } from '@/components/coach/cardio-editor/CardioSessionEditor'
import type { CardioEditorPayload, CardioEditorTemplate } from '@/components/coach/cardio-editor/editor-state'

// Contenedor del editor de cardio por pasos (diseño §1.1 y §9, WP4). En móvil
// ocupa toda la pantalla con los totales y Guardar fijos abajo; en escritorio
// es un diálogo ancho de dos columnas con la vista del atleta a 375 px a la
// derecha. Sin cristal ni fondos translúcidos.
//
// No llama al servidor: `onSave` recibe { name, structure, description,
// coachNotes, declared, expectedUpdatedAt } (más `draft`, listo para
// `prepareCardioPlan`) y lo guarda quien lo abre. Si `onSave` lanza un error,
// su mensaje se enseña junto al botón y el editor sigue abierto.

export interface CardioSessionEditorDialogProps {
    open: boolean
    variant?: 'session' | 'template'
    initial: CardioPlanInput | null
    date?: string | null
    context?: CardioPlanContext | null
    /** Umbrales de cada deporte (`getCardioEditorContexts`); mandan sobre `context`. */
    contexts?: Record<string, CardioPlanContext | null> | null
    templates?: CardioEditorTemplate[]
    /** Deporte con el que empieza una sesión nueva (por ejemplo, 'hybrid'). */
    sport?: string
    onSave: (payload: CardioEditorPayload) => void | Promise<void>
    onClose: () => void
    /** «Usar el editor anterior»: el editor lo recuerda en el navegador y llama a esto. */
    onUseLegacyEditor?: () => void
    /**
     * Catálogo común de ejercicios para buscar el de cada estación (solo
     * lectura). Si no se pasa, el editor lo lee con `useExerciseCatalog` al
     * editar una sesión híbrida.
     */
    exercises?: CatalogExercise[] | null
}

export type { CardioEditorPayload, CardioEditorTemplate }

export function CardioSessionEditorDialog({ open, variant = 'session', initial, date = null, context, contexts, templates, sport, onSave, onClose, onUseLegacyEditor, exercises }: CardioSessionEditorDialogProps) {
    // Escape pasa por el editor: cierra la fila abierta o avisa si hay cambios sin guardar
    const closeRequest = useRef<(() => void) | null>(null)
    return (
        <DialogPrimitive.Root open={open} onOpenChange={value => { if (!value) onClose() }}>
            <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-slate-950/45 data-[state=open]:animate-in data-[state=open]:fade-in-0 dark:bg-black/70" />
                <DialogPrimitive.Content
                    aria-describedby={undefined}
                    onInteractOutside={event => event.preventDefault()}
                    onEscapeKeyDown={event => {
                        if (!closeRequest.current) return
                        event.preventDefault()
                        closeRequest.current()
                    }}
                    // Al abrir, el foco va al diálogo y no al botón de cerrar
                    onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement | null)?.focus() }}
                    tabIndex={-1}
                    className={[
                        'fixed inset-0 z-50 flex flex-col bg-background text-foreground outline-none',
                        'data-[state=open]:animate-in data-[state=open]:fade-in-0',
                        'lg:inset-auto lg:left-1/2 lg:top-1/2 lg:h-[min(860px,calc(100dvh-3rem))] lg:w-[min(1080px,calc(100vw-3rem))] lg:-translate-x-1/2 lg:-translate-y-1/2',
                        'lg:overflow-hidden lg:rounded-2xl lg:border lg:border-border lg:shadow-[0_32px_90px_-36px_rgba(2,6,23,0.55)]',
                    ].join(' ')}
                    data-cardio-editor
                >
                    {open && (
                        <CardioSessionEditor
                            key={`${initial?.id ?? 'nueva'}:${initial?.updated_at ?? ''}`}
                            variant={variant}
                            initial={initial}
                            date={date}
                            context={context}
                            contexts={contexts}
                            templates={templates}
                            sport={sport}
                            onSave={onSave}
                            onClose={onClose}
                            onUseLegacyEditor={onUseLegacyEditor}
                            exercises={exercises}
                            closeRequestRef={closeRequest}
                        />
                    )}
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    )
}
