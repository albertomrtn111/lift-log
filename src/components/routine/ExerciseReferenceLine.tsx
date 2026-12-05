import { History, Trophy } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ExerciseReference, ReferenceMark } from '@/lib/training/exercise-reference';

const kgFormat = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });

/** «80 kg × 8»; sin peso, «12 reps». */
function formatMark(mark: ReferenceMark) {
  return mark.kg > 0 ? `${kgFormat.format(mark.kg)} kg × ${mark.reps}` : `${mark.reps} reps`;
}

/** «12 oct»; de otro año, «12 oct 2025». */
function formatDay(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
    .format(date)
    .replace('.', '');
}

/**
 * Lo que movió la última vez en este ejercicio (de este programa o de uno anterior) y
 * su récord si es mejor. Sin historial no se pinta nada.
 */
export function ExerciseReferenceLine({ reference, className }: { reference?: ExerciseReference | null; className?: string }) {
  if (!reference) return null;
  const { last, record } = reference;
  return (
    <span className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground', className)}>
      <span className="inline-flex items-center gap-1">
        <History className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>
          Última vez: <span className="font-semibold tabular-nums text-foreground/85">{formatMark(last)}</span>
          {formatDay(last.date) && <> · {formatDay(last.date)}</>}
        </span>
      </span>
      {record && (
        <span className="inline-flex items-center gap-1">
          <Trophy className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden />
          <span>
            Récord: <span className="font-semibold tabular-nums text-foreground/85">{formatMark(record)}</span>
          </span>
        </span>
      )}
    </span>
  );
}
