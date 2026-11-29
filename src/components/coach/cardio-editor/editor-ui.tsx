'use client'

import { createContext, useCallback, useContext, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import type { CardioPlanContext } from '@/types/cardio-plan'
import { cn } from '@/lib/utils'
import type { StationCatalog } from './stations'

// Piezas comunes del editor de cardio: contexto estable para las filas
// memorizadas, pastillas, etiquetas, campos de texto que no se pisan al
// escribir y colores de intensidad (los mismos que la vista del atleta).

export type EditorAction = { type: string } & Record<string, unknown>

export interface EditorEnv {
    dispatch: (action: EditorAction) => void
    sport: string
    soft: boolean
    context: CardioPlanContext | null
    desktop: boolean
    /** Abre un paso: en escritorio se despliega en su sitio y en móvil, en la hoja. */
    openStep: (id: string | null) => void
    /** Id del DOM de un paso o repetición (para llevar el foco a un error). */
    domId: (nodeId: string) => string
    /** Catálogo de ejercicios (solo lectura) para las estaciones; vacío mientras carga. */
    catalog: StationCatalog
    catalogLoading: boolean
}

export const EditorEnvContext = createContext<EditorEnv | null>(null)

export function useEditorEnv(): EditorEnv {
    const env = useContext(EditorEnvContext)
    if (!env) throw new Error('useEditorEnv fuera del editor de cardio')
    return env
}

const DESKTOP_QUERY = '(min-width: 1024px)'

function subscribeDesktop(callback: () => void) {
    if (typeof window === 'undefined' || !window.matchMedia) return () => {}
    const query = window.matchMedia(DESKTOP_QUERY)
    query.addEventListener('change', callback)
    return () => query.removeEventListener('change', callback)
}

/** Escritorio (dos columnas, filas que se abren en su sitio) o móvil (hojas). */
export function useDesktop(): boolean {
    return useSyncExternalStore(
        subscribeDesktop,
        () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(DESKTOP_QUERY).matches : false),
        () => false,
    )
}

/**
 * Texto de un campo con formato («4:24», «1,5»). Mientras se escribe no se
 * pisa con el valor formateado; solo se sustituye si el valor cambia desde
 * fuera (otro control, deshacer…) o al salir del campo.
 */
export function useFieldText<T>(value: T, format: (value: T) => string, parse: (text: string) => T) {
    const [text, setText] = useState(() => format(value))
    const [seen, setSeen] = useState(value)
    if (!Object.is(seen, value)) {
        setSeen(value)
        if (!Object.is(parse(text), value)) setText(format(value))
    }
    const onBlur = useCallback(() => setText(format(value)), [format, value])
    return { text, setText, onBlur }
}

// En el móvil, todo lo que se toca mide al menos 44 px de alto (en el
// ordenador, con ratón, se queda en 36-40 px).

/**
 * Atributos de los campos de tiempo y ritmo (mm:ss). Teclado de texto y no
 * numérico: el numérico del iPhone no tiene «:» ni «,».
 */
export const clockInputProps = {
    inputMode: 'text',
    autoComplete: 'off',
    autoCorrect: 'off',
    autoCapitalize: 'off',
    spellCheck: false,
    enterKeyHint: 'done',
} as const

/** Pastilla de un grupo de opciones (aria-pressed). */
export function Chip({ selected, onClick, children, className, disabled, ariaLabel }: {
    selected: boolean
    onClick: () => void
    children: ReactNode
    className?: string
    disabled?: boolean
    ariaLabel?: string
}) {
    return (
        <button
            type="button"
            aria-pressed={selected}
            aria-label={ariaLabel}
            disabled={disabled}
            onClick={onClick}
            className={cn(
                'inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-full border px-3.5 text-[13px] font-medium transition-colors lg:min-h-8',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:opacity-50',
                selected
                    ? 'border-transparent bg-[hsl(var(--primary-fill,var(--primary)))] text-white shadow-sm'
                    : 'border-border/80 bg-background text-foreground/80 hover:border-border hover:bg-secondary hover:text-foreground',
                className,
            )}
        >
            {children}
        </button>
    )
}

/** Etiqueta de un campo: corta, en gris y sin mayúsculas, para que el formulario respire. */
export function SmallLabel({ children, htmlFor, className, id }: { children: ReactNode; htmlFor?: string; className?: string; id?: string }) {
    const Tag = htmlFor ? 'label' : 'p'
    return (
        <Tag
            id={id}
            htmlFor={htmlFor}
            className={cn('block text-[12.5px] font-semibold text-muted-foreground', className)}
        >
            {children}
        </Tag>
    )
}

/** Grupo del editor (Sesión, Estructura, Para el atleta): tarjeta con su título. */
export function EditorPanel({ title, action, children, className, ...rest }: {
    title?: string
    action?: ReactNode
    children: ReactNode
    className?: string
} & Record<`data-${string}`, string | boolean | undefined>) {
    return (
        <section className={cn('rounded-2xl border border-border/70 bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] lg:p-5', className)} {...rest}>
            {(title || action) && (
                <div className="mb-4 flex min-h-8 items-center justify-between gap-3">
                    {title && <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">{title}</h3>}
                    {action}
                </div>
            )}
            {children}
        </section>
    )
}

/** Botón de añadir en forma de pastilla (Paso, Repetición, Estación…). */
export function AddPill({ children, onClick, ariaLabel }: { children: ReactNode; onClick: () => void; ariaLabel?: string }) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-label={ariaLabel}
            className={cn(
                'inline-flex min-h-11 items-center gap-1.5 rounded-full border border-dashed border-border px-3 text-[13px] font-medium text-foreground/75 transition-colors lg:min-h-8',
                'hover:border-[hsl(var(--primary-fill,var(--primary))/0.6)] hover:bg-[hsl(var(--primary-fill,var(--primary))/0.06)] hover:text-foreground',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            )}
        >
            <Plus className="h-3.5 w-3.5 text-[hsl(var(--primary-fill,var(--primary)))]" aria-hidden />
            {children}
        </button>
    )
}

export const inputClass = 'h-11 lg:h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm tabular-nums outline-none transition-colors placeholder:text-muted-foreground/70 hover:border-foreground/20 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 aria-[invalid=true]:border-destructive'
export const selectClass = 'h-11 lg:h-10 min-w-0 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30'
export const textareaClass = 'min-h-[84px] w-full rounded-lg border border-input bg-background px-3 py-2 text-sm leading-relaxed outline-none placeholder:text-muted-foreground/70 hover:border-foreground/20 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30'
export const linkButtonClass = 'inline-flex min-h-11 lg:min-h-8 items-center gap-1 rounded-md px-1 text-[13px] font-semibold text-[hsl(var(--primary-fill,var(--primary)))] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:no-underline dark:text-primary'

// Colores de intensidad: los de `.nt-cv` (nt-premium.css) en claro y oscuro.
const LEVEL_BG: Record<number, string> = {
    0: 'bg-transparent',
    1: 'bg-[#38bdf8]',
    2: 'bg-[#10b981] dark:bg-[#34d399]',
    3: 'bg-[#eab308] dark:bg-[#facc15]',
    4: 'bg-[#f97316] dark:bg-[#fb923c]',
    5: 'bg-[#ef4444] dark:bg-[#f87171]',
}
const RECOVERY_BG: Record<number, string> = {
    0: 'bg-[#a1a7b3]/60 dark:bg-[#5f6a80]/60',
    1: 'bg-[#38bdf8]/55',
    2: 'bg-[#10b981]/55 dark:bg-[#34d399]/55',
    3: 'bg-[#eab308]/55 dark:bg-[#facc15]/55',
    4: 'bg-[#f97316]/55 dark:bg-[#fb923c]/55',
    5: 'bg-[#ef4444]/55 dark:bg-[#f87171]/55',
}

/** Clase de color de un paso (barra lateral de la fila y tramo de la barra). */
export function intensityClass(level: number, tone: string): string {
    switch (tone) {
        case 'work': return 'bg-[#0058d8] dark:bg-[#3d8cff]'
        case 'rest': return 'border border-dashed border-[#a1a7b3] bg-transparent dark:border-[#5f6a80]'
        case 'station': return 'bg-[#7c3aed] dark:bg-[#a78bfa]'
        case 'recovery': return RECOVERY_BG[level] ?? RECOVERY_BG[1]
        default: return LEVEL_BG[level] ?? LEVEL_BG[3]
    }
}

const BAR_HEIGHT: Record<number, string> = { 0: 'h-[22%]', 1: 'h-[34%]', 2: 'h-[48%]', 3: 'h-[63%]', 4: 'h-[80%]', 5: 'h-full' }

/** Barra de intensidad del editor (los mismos tramos que ve el atleta). */
export function EditorIntensityBar({ chart }: { chart: Array<{ weight: number; level: number; tone: string }> }) {
    if (!chart.length) return null
    return (
        <div className="flex h-12 items-end gap-[3px] rounded-xl bg-secondary/50 px-2.5 pb-2 pt-2.5 dark:bg-secondary/40" aria-hidden data-editor-chart>
            {chart.map((segment, index) => (
                <span
                    key={index}
                    className={cn('min-w-[3px] basis-0 rounded-[3px]', BAR_HEIGHT[segment.level] ?? 'h-1/2', intensityClass(segment.level, segment.tone))}
                    style={{ flexGrow: Math.max(1, segment.weight) }}
                />
            ))}
        </div>
    )
}

/** Mensajes de error de un paso, junto a él. */
export function FieldErrors({ id, messages }: { id: string; messages?: string[] }) {
    if (!messages?.length) return null
    return (
        <div id={id} className="space-y-0.5">
            {messages.map((message, index) => (
                <p key={index} className="text-[13px] font-medium text-destructive">{message}</p>
            ))}
        </div>
    )
}
