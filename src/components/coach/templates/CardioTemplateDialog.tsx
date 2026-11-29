'use client'

import { cloneElement, isValidElement, useEffect, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'

import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import { useToast } from '@/hooks/use-toast'

import { createTemplate, updateTemplate } from '../../../../app/(coach)/coach/templates/actions'
import type { TrainingTemplate } from '@/types/templates'
import type { CardioPlanDraft } from '@/lib/cardio/plan-write'
import { CardioSessionEditorDialog, type CardioEditorPayload } from '@/components/coach/workspace/CardioSessionEditorDialog'
import { CardioSessionForm, type CardioLegacySubmit } from '@/components/coach/workspace/CardioSessionForm'
import { forgetLegacyCardioEditor, prefersLegacyCardioEditor } from '@/components/coach/cardio-editor/CardioSessionEditor'
import { cardioTemplateInput, cardioTemplateStructure } from './cardio-template'

// Crear o editar una plantilla de cardio con el mismo editor que las sesiones
// (diseño §7): por pasos, en `training_templates.structure`. El editor anterior
// queda como respaldo. La descripción y las etiquetas de una plantilla que ya
// existe se conservan.

interface CardioTemplateDialogProps {
    /** Botón que abre el editor (sin él, el diálogo se abre con `open`). */
    trigger?: ReactNode
    template?: TrainingTemplate  // If provided → edit mode
    /** Modo controlado (por ejemplo, desde el menú de una fila). */
    open?: boolean
    onOpenChange?: (open: boolean) => void
}

export function CardioTemplateDialog({ trigger, template, open: controlledOpen, onOpenChange }: CardioTemplateDialogProps) {
    const [ownOpen, setOwnOpen] = useState(false)
    const open = controlledOpen ?? ownOpen
    const [legacy, setLegacy] = useState(false)
    const setOpen = (value: boolean) => {
        if (controlledOpen === undefined) setOwnOpen(value)
        onOpenChange?.(value)
    }
    // Abierto desde fuera: se respeta «Usar el editor anterior»
    useEffect(() => {
        if (controlledOpen) setLegacy(prefersLegacyCardioEditor())
    }, [controlledOpen])
    const router = useRouter()
    const { toast } = useToast()
    const isEdit = Boolean(template)
    const initial = template ? cardioTemplateInput(template) : null

    const start = () => {
        setLegacy(prefersLegacyCardioEditor())
        setOpen(true)
    }

    const save = async (name: string, draft: CardioPlanDraft) => {
        // Se prepara igual que una sesión; un error se enseña dentro del editor
        const structure = cardioTemplateStructure(draft, template?.structure)
        const result = template
            ? await updateTemplate(template.id, { name, structure })
            : await createTemplate({ name, description: undefined, tags: [], type: 'cardio', structure })
        if (!result.success) throw new Error(result.error || 'No se pudo guardar la plantilla.')
        toast({
            title: isEdit ? 'Plantilla actualizada' : 'Plantilla creada',
            description: `«${name}» se ha guardado correctamente.`,
        })
        setOpen(false)
        router.refresh()
    }

    const onEditorSave = (payload: CardioEditorPayload) => save(payload.name, payload.draft)
    const onLegacySave = (data: CardioLegacySubmit) => save(data.name, data.draft)

    // Al disparador (un botón) se le añade el clic
    const opener = !trigger ? null : isValidElement(trigger)
        ? cloneElement(trigger as ReactElement<{ onClick?: (event: MouseEvent) => void }>, {
            onClick: (event: MouseEvent) => {
                (trigger as ReactElement<{ onClick?: (event: MouseEvent) => void }>).props.onClick?.(event)
                start()
            },
        })
        : <button type="button" onClick={start}>{trigger}</button>

    return (
        <>
            {opener}
            <CardioSessionEditorDialog
                open={open && !legacy}
                variant="template"
                initial={initial}
                context={null}
                onSave={onEditorSave}
                onClose={() => setOpen(false)}
                onUseLegacyEditor={() => setLegacy(true)}
            />
            <Dialog open={open && legacy} onOpenChange={value => { if (!value) setOpen(false) }}>
                <DialogContent className="sm:max-w-[650px] max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>{isEdit ? 'Editar plantilla de cardio' : 'Nueva plantilla de cardio'}</DialogTitle>
                        <DialogDescription>El nombre de la sesión es el nombre de la plantilla.</DialogDescription>
                    </DialogHeader>
                    {open && legacy && (
                        <CardioSessionForm
                            initial={initial}
                            onSubmit={onLegacySave}
                            onCancel={() => setOpen(false)}
                            onUseNewEditor={() => { forgetLegacyCardioEditor(); setLegacy(false) }}
                        />
                    )}
                </DialogContent>
            </Dialog>
        </>
    )
}
