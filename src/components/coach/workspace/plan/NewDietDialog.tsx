'use client'

import { useState } from 'react'
import { ArrowRight, Hand, Scale, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

type DietMode = 'macros' | 'free'

const MODES: Array<{ value: DietMode; label: string; icon: typeof Scale; title: string; detail: string }> = [
    {
        value: 'macros',
        label: 'Con macros',
        icon: Scale,
        title: 'Alimentos del catálogo, con gramos',
        detail: 'Cada opción suma kcal, proteína, hidratos y grasa. El atleta ve los macros y los registra.',
    },
    {
        value: 'free',
        label: 'Sin macros',
        icon: Hand,
        title: 'Texto libre, sin pesar',
        detail: 'Escribes la cantidad como quieras: «2 filetes», «un puñado», «al gusto». El atleta no ve kcal ni macros.',
    },
]

interface NewDietDialogProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    onCreateWithMacros: () => void
    onCreateWithoutMacros: () => void
    onImportCsv: () => void
}

/** Primer paso de una dieta nueva: con o sin macros. Cada modo tiene su propio editor. */
export function NewDietDialog({ open, onOpenChange, onCreateWithMacros, onCreateWithoutMacros, onImportCsv }: NewDietDialogProps) {
    const [mode, setMode] = useState<DietMode>('macros')
    const current = MODES.find(item => item.value === mode) ?? MODES[0]
    const Icon = current.icon

    const start = (action: () => void) => {
        onOpenChange(false)
        action()
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>Nueva dieta por opciones</DialogTitle>
                    <DialogDescription>Elige cómo la quieres hacer.</DialogDescription>
                </DialogHeader>

                <div role="radiogroup" aria-label="Tipo de dieta" className="grid grid-cols-2 gap-1 rounded-full bg-muted p-1">
                    {MODES.map(item => (
                        <button
                            key={item.value}
                            type="button"
                            role="radio"
                            aria-checked={mode === item.value}
                            onClick={() => setMode(item.value)}
                            className={cn(
                                'h-10 rounded-full text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                mode === item.value ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                            )}
                        >
                            {item.label}
                        </button>
                    ))}
                </div>

                <div className="flex min-h-[7.5rem] gap-3 rounded-2xl border border-border/70 p-4">
                    <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
                    <div>
                        <p className="text-sm font-semibold">{current.title}</p>
                        <p className="mt-1 text-sm leading-snug text-muted-foreground">{current.detail}</p>
                    </div>
                </div>

                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    {mode === 'macros' && (
                        <Button variant="outline" onClick={() => start(onImportCsv)}>
                            <Upload className="h-4 w-4" />
                            Importar CSV
                        </Button>
                    )}
                    <Button onClick={() => start(mode === 'macros' ? onCreateWithMacros : onCreateWithoutMacros)}>
                        {mode === 'macros' ? 'Crear con macros' : 'Crear sin macros'}
                        <ArrowRight className="h-4 w-4" />
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    )
}
