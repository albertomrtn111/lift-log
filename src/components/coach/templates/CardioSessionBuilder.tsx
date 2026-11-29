'use client'

import { useMemo } from 'react'
import { Pencil } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { CardioPlanView } from '@/components/cardio/CardioPlanView'
import { buildCardioSessionView } from '@/lib/cardio/session-view'
import type { TrainingTemplate } from '@/types/templates'
import { CardioTemplateDialog } from './CardioTemplateDialog'
import { cardioTemplateInput } from './cardio-template'

// Página de una plantilla de cardio: lo que verá el atleta cuando se aplique
// (la misma vista que su ficha) y el botón para editarla con el editor por pasos.

interface CardioSessionBuilderProps {
    template: TrainingTemplate
}

export function CardioSessionBuilder({ template }: CardioSessionBuilderProps) {
    const view = useMemo(() => buildCardioSessionView(cardioTemplateInput(template)), [template])

    return (
        <div className="mx-auto max-w-2xl space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="text-2xl font-bold tracking-tight">Sesión de la plantilla</h2>
                    <p className="text-sm text-muted-foreground">Así la verá el atleta cuando la apliques en su calendario.</p>
                </div>
                <CardioTemplateDialog
                    template={template}
                    trigger={<Button className="gap-1.5"><Pencil className="h-4 w-4" />Editar plantilla</Button>}
                />
            </div>
            <CardioPlanView view={view} />
        </div>
    )
}
