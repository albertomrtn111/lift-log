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
                    <span className="nt-sport-tile flex h-6 w-6 shrink-0 items-center justify-center rounded-md" title={view.category.label}>
                        <Icon className="h-3.5 w-3.5" aria-hidden />
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                        {completed && <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-label="Completada" />}
                        {menu}
                    </div>
                </div>
                {/* El tipo se ve por el icono y el color; el nombre es el que puso el entrenador.
                    La etiqueta queda para lectores de pantalla y al pasar el ratón por el icono. */}
                <span className="sr-only" data-card-label>{view.category.label}</span>
                <h4 className="mb-0.5 line-clamp-2 hyphens-auto break-words text-sm font-bold leading-snug text-foreground" data-card-title>{view.title}</h4>
                {view.metricsText && <p className="hyphens-auto break-words text-xs font-medium tabular-nums text-foreground/80" data-card-metrics>{view.metricsText}</p>}
                {view.mainSetText && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground" data-card-main>{view.mainSetText}</p>}
            </div>
        </div>
    )
}
