import { Button } from '@/components/ui/button'

/**
 * Aviso al cerrar un editor de dieta con cambios sin guardar. Va dentro del
 * editor y no en otra ventana encima: con dos ventanas cerrándose a la vez la
 * página se quedaba sin responder a los clics.
 */
export function DiscardChangesBar({ onKeepEditing, onDiscard }: { onKeepEditing: () => void; onDiscard: () => void }) {
    return (
        <div
            role="alertdialog"
            aria-labelledby="diet-discard-title"
            aria-describedby="diet-discard-text"
            className="sticky -bottom-4 -mx-4 -mb-4 flex flex-col gap-3 border-t border-destructive/40 bg-background px-4 py-4 dark:bg-card sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:flex-row sm:items-center sm:justify-between sm:px-6"
        >
            <div className="min-w-0">
                <p id="diet-discard-title" className="text-sm font-semibold">¿Descartar los cambios?</p>
                <p id="diet-discard-text" className="text-xs text-muted-foreground">
                    Hay cambios sin guardar en la dieta. Si cierras ahora se pierden, y la próxima vez se abrirá la dieta guardada.
                </p>
            </div>
            <div className="flex shrink-0 gap-2">
                <Button variant="outline" autoFocus onClick={onKeepEditing}>
                    Seguir editando
                </Button>
                <Button variant="destructive" onClick={onDiscard}>
                    Descartar cambios
                </Button>
            </div>
        </div>
    )
}
