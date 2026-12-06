import { History, Trophy } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ExerciseReferenceView } from '@/lib/training/exercise-reference';

/**
 * Lo que movió la última vez en este ejercicio (de este programa o de uno anterior) y,
 * debajo, su récord si es mejor. Sin historial no se pinta nada.
 *
 * - footer: pie de la tarjeta, a todo el ancho y separado por una línea fina. Así el
 *   nombre sigue junto a lo que toca hoy y las cifras caben en una línea en móviles
 *   de 360 px.
 * - inline: debajo del ejercicio de una superserie.
 * - row: las dos cosas en una fila, en la tabla del ordenador (junto al bloque base,
 *   donde se escriben los kilos: la columna del nombre es demasiado estrecha).
 *
 * Son spans: va dentro del botón que abre la tarjeta.
 */
export function ExerciseReferenceLine({
  reference,
  variant = 'inline',
  className,
}: {
  reference?: ExerciseReferenceView | null;
  variant?: 'footer' | 'inline' | 'row';
  className?: string;
}) {
  if (!reference) return null;
  return (
    <span
      className={cn(
        'text-[12.5px] leading-[18px] text-muted-foreground',
        variant === 'row' ? 'flex flex-wrap items-center gap-x-4 gap-y-1' : 'block space-y-1',
        variant === 'footer' && 'border-t border-border/50 px-4 py-2.5',
        variant === 'inline' && 'mt-2',
        className
      )}
    >
      <span className="flex flex-wrap items-center gap-x-1">
        <History className="mr-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>Última vez</span>
        <span className="font-semibold tabular-nums text-foreground">{reference.last}</span>
        {reference.lastDay && <span className="text-muted-foreground/80">· {reference.lastDay}</span>}
      </span>
      {reference.record && (
        <span className="flex flex-wrap items-center gap-x-1">
          <Trophy className="mr-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden />
          <span>Récord</span>
          <span className="font-semibold tabular-nums text-foreground">{reference.record}</span>
        </span>
      )}
    </span>
  );
}
