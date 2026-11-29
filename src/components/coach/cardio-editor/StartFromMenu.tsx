'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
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
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { editorPresets, type CardioEditorTemplate } from './editor-state'
import { useEditorEnv } from './editor-ui'

// «Empezar desde…»: esqueletos del deporte y plantillas propias. Si ya hay
// pasos que el entrenador ha tocado, avisa antes de sustituirlos.

type Pending = { type: 'loadPreset'; key: string; label: string } | { type: 'loadTemplate'; template: CardioEditorTemplate; label: string }

export function StartFromMenu({ sport, templates, mustConfirm }: {
    sport: string
    templates: CardioEditorTemplate[]
    mustConfirm: boolean
}) {
    const { dispatch } = useEditorEnv()
    const [pending, setPending] = useState<Pending | null>(null)
    const presets = editorPresets(sport)
    if (!presets.length && !templates.length) return null

    const choose = (next: Pending) => {
        if (mustConfirm) setPending(next)
        else apply(next)
    }
    const apply = (next: Pending) => {
        if (next.type === 'loadPreset') dispatch({ type: 'loadPreset', key: next.key })
        else dispatch({ type: 'loadTemplate', template: next.template })
        setPending(null)
    }

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border bg-background px-3 text-[13px] font-medium hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    Empezar desde…
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="max-h-[60dvh] w-72 overflow-y-auto">
                    {presets.length > 0 && <DropdownMenuLabel>Esqueletos</DropdownMenuLabel>}
                    {presets.map(preset => (
                        <DropdownMenuItem key={preset.key} onSelect={() => choose({ type: 'loadPreset', key: preset.key, label: preset.label })}>
                            {preset.label}
                        </DropdownMenuItem>
                    ))}
                    {templates.length > 0 && (
                        <>
                            {presets.length > 0 && <DropdownMenuSeparator />}
                            <DropdownMenuLabel>Tus plantillas</DropdownMenuLabel>
                            {templates.map(template => (
                                <DropdownMenuItem key={template.id} onSelect={() => choose({ type: 'loadTemplate', template, label: template.name })}>
                                    {template.name}
                                </DropdownMenuItem>
                            ))}
                        </>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
            <AlertDialog open={pending !== null} onOpenChange={open => { if (!open) setPending(null) }}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>¿Empezar desde «{pending?.label}»?</AlertDialogTitle>
                        <AlertDialogDescription>Se sustituirán los pasos que tienes ahora. Las indicaciones y las notas se quedan.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={() => pending && apply(pending)}>Sustituir</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
