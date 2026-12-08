'use client'

import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ProgressRing } from '@/components/ui/progress-ring'

export interface DayMacros {
    kcal: number
    protein: number
    carbs: number
    fat: number
}

interface DayMacrosPanelProps {
    /** Lo registrado en el día */
    consumed: DayMacros
    /** Objetivo del día; sin objetivo se enseña solo lo registrado */
    target: DayMacros | null
    eyebrow?: string
    /** Línea bajo las calorías (p. ej. «3 alimentos registrados») */
    status?: React.ReactNode
    loading?: boolean
    /** Fila opcional al pie, bajo los macros */
    footer?: React.ReactNode
    /** Esquina de arriba a la derecha (p. ej. el tipo de día) */
    badge?: React.ReactNode
    className?: string
}

/**
 * Resumen del día en el panel de tinta: anillo de calorías y barras de
 * proteína, hidratos y grasa. Lo comparten «Macros» y «Comidas».
 * `dark` da los colores oscuros por dentro en los dos temas.
 */
export function DayMacrosPanel({ consumed, target, eyebrow = 'Calorías', status, loading, footer, badge, className }: DayMacrosPanelProps) {
    const kcalTarget = target?.kcal ?? 0
    const kcalRatio = kcalTarget > 0 ? consumed.kcal / kcalTarget : 0
    const kcalLeft = Math.round(kcalTarget - consumed.kcal)
    const over = kcalTarget > 0 && kcalLeft < 0

    return (
        <section className={cn('dark nt-stage nt-rise rounded-[24px] p-5 text-foreground', className)}>
            <div className="flex items-center gap-4">
                <ProgressRing value={kcalRatio} size={96} stroke={8} className={cn('[&_circle:first-child]:stroke-white/10', over && '[&_circle:last-child]:stroke-destructive')}>
                    <span className="flex flex-col items-center leading-none">
                        <span className={cn('nt-number text-[22px] text-white', over && 'text-destructive')}>
                            {(kcalTarget > 0 ? Math.abs(kcalLeft) : Math.round(consumed.kcal)).toLocaleString('es-ES')}
                        </span>
                        <span className="nt-eyebrow mt-1 text-[9.5px] text-white/50">
                            {kcalTarget > 0 ? (over ? 'de más' : 'restantes') : 'kcal'}
                        </span>
                    </span>
                </ProgressRing>
                <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                        <p className="nt-eyebrow text-white/50">{eyebrow}</p>
                        {badge}
                    </div>
                    <p className="nt-title mt-1 text-[21px] leading-tight text-white">
                        <span className="nt-number">{Math.round(consumed.kcal).toLocaleString('es-ES')}</span>
                        {kcalTarget > 0 && (
                            <span className="text-[14px] font-normal text-white/55"> / {Math.round(kcalTarget).toLocaleString('es-ES')} kcal</span>
                        )}
                        {kcalTarget <= 0 && <span className="text-[14px] font-normal text-white/55"> kcal</span>}
                    </p>
                    {(loading || status) && (
                        <p className="mt-0.5 text-[13px] text-white/55">
                            {loading ? (
                                <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> Cargando…</span>
                            ) : status}
                        </p>
                    )}
                </div>
            </div>

            <div className="mt-5 grid grid-cols-3 gap-3 border-t border-white/10 pt-4">
                <MacroColumn label="Proteína" consumed={consumed.protein} target={target?.protein ?? 0} colorText="text-rose-600 dark:text-rose-400" colorBar="bg-rose-500" />
                <MacroColumn label="Hidratos" consumed={consumed.carbs} target={target?.carbs ?? 0} colorText="text-amber-600 dark:text-amber-400" colorBar="bg-amber-500" />
                <MacroColumn label="Grasa" consumed={consumed.fat} target={target?.fat ?? 0} colorText="text-sky-600 dark:text-sky-400" colorBar="bg-sky-500" />
            </div>

            {footer && <div className="mt-4 border-t border-white/10 pt-4">{footer}</div>}
        </section>
    )
}

function MacroColumn({
    label,
    consumed,
    target,
    colorText,
    colorBar,
}: {
    label: string
    consumed: number
    target: number
    colorText: string
    colorBar: string
}) {
    const safeTarget = target > 0 ? target : 0
    const pct = safeTarget > 0 ? Math.min(100, (consumed / safeTarget) * 100) : 0
    const left = Math.round(safeTarget - consumed)
    const over = safeTarget > 0 && left < 0
    return (
        <div className="min-w-0">
            <p className={cn('text-[11px] font-semibold', colorText)}>{label}</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums">
                {Math.round(consumed)}
                <span className="text-xs font-normal text-muted-foreground">{safeTarget > 0 ? `/${Math.round(safeTarget)} g` : ' g'}</span>
            </p>
            {safeTarget > 0 && (
                <>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                        <div className={cn('h-full rounded-full transition-[width] duration-500', over ? 'bg-destructive' : colorBar)} style={{ width: `${pct}%` }} />
                    </div>
                    <p className={cn('mt-1 text-[11px] tabular-nums', over ? 'text-destructive' : 'text-muted-foreground')}>
                        {over ? `+${Math.abs(left)} g` : `quedan ${left} g`}
                    </p>
                </>
            )}
        </div>
    )
}
