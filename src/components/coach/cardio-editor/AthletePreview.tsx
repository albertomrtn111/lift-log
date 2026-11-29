'use client'

import { useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Eye, X } from 'lucide-react'
import { CardioPlanView } from '@/components/cardio/CardioPlanView'
import type { CardioSessionView } from '@/types/cardio-plan'
import { cn } from '@/lib/utils'

// «Así lo verá cuando guardes»: el componente de la ficha del atleta
// (CardioPlanView) con la fila que se va a guardar, a 375 px como un móvil.
// El interruptor claro/oscuro solo cambia `data-theme` del componente.

type Theme = 'light' | 'dark'

function pageTheme(): Theme {
    return typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

function ThemeSwitch({ theme, onChange }: { theme: Theme; onChange: (theme: Theme) => void }) {
    return (
        <div className="inline-flex rounded-lg border border-border bg-secondary/50 p-0.5" role="group" aria-label="Tema de la vista previa">
            {([['light', 'Claro'], ['dark', 'Oscuro']] as const).map(([key, label]) => (
                <button
                    key={key}
                    type="button"
                    aria-pressed={theme === key}
                    onClick={() => onChange(key)}
                    className={cn('min-h-8 rounded-md px-2.5 text-[12px] font-medium', theme === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground')}
                >
                    {label}
                </button>
            ))}
        </div>
    )
}

/** Marco de móvil de 375 px con la cabecera de la ficha y la vista del atleta. */
export function PhoneFrame({ view, theme }: { view: CardioSessionView; theme: Theme }) {
    return (
        <div
            data-preview-frame
            data-theme={theme}
            className={cn('w-[375px] max-w-full rounded-[28px] px-4 pb-5 pt-4 ring-1 ring-inset', theme === 'dark' ? 'bg-[#0a0f1c] text-[#e7ecf4] ring-[#263047]' : 'bg-[#f6f6f3] text-[#0c0f17] ring-[#e5e4de]')}
        >
            <p className="mb-3 truncate text-[17px] font-semibold tracking-[-0.015em]">{view.title}</p>
            {isEmptyView(view) ? (
                <p className={cn('rounded-2xl border border-dashed px-4 py-5 text-center text-[13px] leading-relaxed', theme === 'dark' ? 'border-[#263047] text-[#8b95a8]' : 'border-[#dcdbd4] text-[#6b7180]')}>
                    Añade pasos o escribe el entrenamiento y aquí verás la sesión tal como le llegará.
                </p>
            ) : (
                <CardioPlanView view={view} theme={theme} showTitle={false} />
            )}
        </div>
    )
}

/** Sesión sin pasos ni texto todavía: la ficha solo tendría la cabecera. */
function isEmptyView(view: CardioSessionView): boolean {
    return !view.sections.length && !view.freeText && !view.message
}

export function AthletePreviewPanel({ view }: { view: CardioSessionView }) {
    const [theme, setTheme] = useState<Theme>(pageTheme)
    return (
        <div className="space-y-4" data-athlete-preview>
            <div className="flex items-center justify-between gap-3">
                <div>
                    <p className="text-[15px] font-semibold leading-5 tracking-[-0.01em] text-foreground">Así lo verá cuando guardes</p>
                    <p className="text-[12px] leading-4 text-muted-foreground">La ficha del atleta en su móvil</p>
                </div>
                <ThemeSwitch theme={theme} onChange={setTheme} />
            </div>
            <PhoneFrame view={view} theme={theme} />
        </div>
    )
}

/** Móvil: botón que abre la vista previa a pantalla completa. */
export function AthletePreviewButton({ view }: { view: CardioSessionView }) {
    const [open, setOpen] = useState(false)
    const [theme, setTheme] = useState<Theme>(pageTheme)
    return (
        <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
            <DialogPrimitive.Trigger className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-background text-sm font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Eye className="h-4 w-4" aria-hidden />
                Así lo verá cuando guardes
            </DialogPrimitive.Trigger>
            <DialogPrimitive.Portal>
                <DialogPrimitive.Content
                    aria-describedby={undefined}
                    className="fixed inset-0 z-[60] flex flex-col bg-background text-foreground data-[state=open]:animate-in data-[state=open]:fade-in-0"
                >
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)]">
                        <DialogPrimitive.Title className="text-base font-semibold">Así lo verá el atleta</DialogPrimitive.Title>
                        <div className="flex items-center gap-1">
                            <ThemeSwitch theme={theme} onChange={setTheme} />
                            <DialogPrimitive.Close className="inline-flex h-11 w-11 lg:h-10 lg:w-10 items-center justify-center rounded-full hover:bg-secondary" aria-label="Cerrar la vista previa">
                                <X className="h-4 w-4" aria-hidden />
                            </DialogPrimitive.Close>
                        </div>
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto">
                        <div
                            data-athlete-preview
                            className={cn('min-h-full px-4 pb-8 pt-4', theme === 'dark' ? 'bg-[#0a0f1c] text-[#e7ecf4]' : 'bg-[#f6f6f3] text-[#0c0f17]')}
                        >
                            <p className="mb-3 text-[17px] font-semibold tracking-[-0.015em]">{view.title}</p>
                            <CardioPlanView view={view} theme={theme} showTitle={false} />
                        </div>
                    </div>
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    )
}
