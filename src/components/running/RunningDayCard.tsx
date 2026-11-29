import type { CalendarItem } from '@/data/client-schedule'
import { Card } from '@/components/ui/card'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import { Check, ChevronRight, Minus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { getSessionVisual } from '@/components/planning/plan-visuals'

interface RunningDayCardProps {
  item: CalendarItem
  onClick: () => void
}

export function RunningDayCard({ item, onClick }: RunningDayCardProps) {
  // Color por deporte e icono por tipo, del catálogo único (diseño §2.3)
  const visual = getSessionVisual(item)
  const Icon = visual.icon
  const isRest = item.kind === 'rest'

  return (
    <Card
      className={cn(
        "p-3 cursor-pointer card-hover transition-all",
        item.isCompleted && "border-success/30 bg-success/5"
      )}
      onClick={onClick}
    >
      <div className="flex items-center gap-3">
        {/* Date */}
        <div className="text-center w-12">
          <span className="text-xs text-muted-foreground uppercase block">
            {format(new Date(item.date + 'T12:00:00'), 'EEE', { locale: es })}
          </span>
          <span className="text-lg font-bold">
            {format(new Date(item.date + 'T12:00:00'), 'd')}
          </span>
        </div>

        {/* Icon */}
        <div className={cn(
          "w-10 h-10 rounded-xl flex items-center justify-center shrink-0",
          visual.tile
        )}>
          <Icon className="h-5 w-5" />
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          <h4 className="font-medium text-sm truncate">{item.title}</h4>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {!isRest && item.subtitle && (
              <span className="line-clamp-2">{item.subtitle}</span>
            )}
            {isRest && <span>Descanso</span>}
          </div>
        </div>

        {/* Status */}
        <div className="flex items-center gap-1">
          {item.isCompleted ? (
            <div className="w-6 h-6 rounded-full bg-success/20 flex items-center justify-center">
              <Check className="h-4 w-4 text-success" />
            </div>
          ) : isRest ? (
            <div className="w-6 h-6 rounded-full bg-muted flex items-center justify-center">
              <Minus className="h-4 w-4 text-muted-foreground" />
            </div>
          ) : (
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          )}
        </div>
      </div>
    </Card>
  )
}
