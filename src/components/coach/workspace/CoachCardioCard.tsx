import type { ReactNode } from 'react'
import { CheckCircle2 } from 'lucide-react'
import type { CardioSessionView } from '@/types/cardio-plan'
import { cardioIcon, sportToneClass } from '@/components/cardio/cardio-icons'
import { cn } from '@/lib/utils'

/**
 * Tarjeta de cardio del calendario del coach (diseño §1.1): color del deporte,
 * icono del tipo y los mismos `metricsText` y `mainSetText` que ve el atleta.
 */
export function CoachCardioCardBody({ view, completed, menu }: { view: CardioSessionView; completed?: boolean; menu?: ReactNode }) {
    const Icon = cardioIcon(view.category.icon)
    return (
        <div className={cn('relative overflow-hidden rounded-xl border border-border/70 bg-card text-card-foreground shadow-sm transition-colors hover:border-border', sportToneClass(view.category.tone))} data-coach-cardio-card>
            <span className="nt-sport-fill absolute inset-y-0 left-0 w-1" aria-hidden />
            <div className="p-2.5 pl-3.5 sm:p-3 sm:pl-4" lang="es">
                <div className="mb-1 flex items-center justify-between gap-1">
                    <span className="nt-sport-tile flex h-6 w-6 shrink-0 items-center justify-center rounded-md">
                        <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                        {completed && <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-label="Completada" />}
                        {menu}
                    </div>
                </div>
                {/* La etiqueta va en su propia línea: en la semana de 7 columnas la tarjeta mide
                    menos de 100 px y, junto al icono y el menú, se partía letra a letra. */}
                <p className="mb-0.5 line-clamp-2 hyphens-auto break-words text-[10px] font-semibold uppercase leading-tight tracking-[0.06em] text-muted-foreground" data-card-label>{view.category.label}</p>
                <h4 className="mb-0.5 line-clamp-2 hyphens-auto break-words text-sm font-bold leading-snug text-foreground" data-card-title>{view.title}</h4>
                {view.metricsText && <p className="hyphens-auto break-words text-xs font-medium tabular-nums text-foreground/80" data-card-metrics>{view.metricsText}</p>}
                {view.mainSetText && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground" data-card-main>{view.mainSetText}</p>}
            </div>
        </div>
    )
}
