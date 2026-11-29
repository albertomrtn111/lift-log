'use client'

import { useMemo } from 'react'
import type { CalendarItem } from '@/data/client-schedule'
import { Check, ChevronRight, Clock, Gauge, HeartPulse, Route } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  formatMinutes,
  formatSportDistance,
  getSessionStatus,
  getSessionVisual,
} from './plan-visuals'
import { formatSpeed, speedKmh } from '@/lib/cardio/discipline'
import { buildCardioSessionView } from '@/lib/cardio/session-view'

interface PlanningDayCardProps {
  item: CalendarItem
  today: string
  onClick: () => void
}

function Metric({ icon: Icon, children }: { icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      <Icon className="h-3.5 w-3.5 shrink-0 opacity-70" />
      {children}
    </span>
  )
}

export function PlanningDayCard({ item, today, onClick }: PlanningDayCardProps) {
  const visual = getSessionVisual(item)
  const status = getSessionStatus(item, today)
  const Icon = visual.icon
  const isCompleted = status === 'completed'
  const isCardio = item.kind === 'cardio'
  // Lo planificado sale de la misma vista que la ficha (y que el calendario del coach)
  const view = useMemo(() => (isCardio && item.plan_input ? buildCardioSessionView(item.plan_input) : null), [isCardio, item.plan_input])

  // Con la sesión hecha se enseña lo realizado
  const distance = item.actualDistanceKm
  const duration = item.actualDurationMin
  // En bici, lo realizado se enseña como velocidad (23,4 km/h), no como ritmo por km
  const isBike = visual.sport === 'bike'
  const pace = isBike ? (formatSpeed(speedKmh(distance, duration)) ?? item.actualAvgPace) : item.actualAvgPace
  const showActual = isCardio && isCompleted && Boolean(distance || duration || pace || item.avgHeartRate)
  const plannedLine = isCardio ? (view?.metricsText ?? view?.mainSetText ?? item.subtitle) : item.subtitle

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'group relative flex w-full items-center gap-3 overflow-hidden rounded-2xl border bg-card p-3.5 pl-4 text-left shadow-sm transition-all',
        'hover:border-border hover:shadow-md active:scale-[0.99]',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        status === 'today' ? 'border-primary/40 ring-1 ring-primary/15' : 'border-border/70',
        status === 'missed' && 'opacity-80'
      )}
    >
      <span className={cn('absolute inset-y-0 left-0 w-1', visual.accent, status === 'missed' && 'opacity-40')} aria-hidden />

      <div className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', visual.tile)}>
        <Icon className="h-5 w-5" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {visual.label}
          </span>
          {status === 'missed' && (
            <span className="shrink-0 rounded-full bg-muted px-1.5 py-px text-[10px] font-medium text-muted-foreground">
              No realizada
            </span>
          )}
        </div>

        <h4 className="mt-0.5 truncate text-[15px] font-semibold leading-snug text-foreground">
          {view?.title ?? item.title}
        </h4>

        {showActual ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {distance ? <Metric icon={Route}>{formatSportDistance(distance, visual.sport)}</Metric> : null}
            {duration ? <Metric icon={Clock}>{formatMinutes(duration)}</Metric> : null}
            {pace ? <Metric icon={Gauge}>{pace}</Metric> : null}
            {item.avgHeartRate ? <Metric icon={HeartPulse}>{item.avgHeartRate} ppm</Metric> : null}
          </div>
        ) : plannedLine ? (
          <p className="mt-1 line-clamp-2 text-xs tabular-nums text-muted-foreground">{plannedLine}</p>
        ) : null}
      </div>

      {isCompleted ? (
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground shadow-sm" aria-label="Completada">
          <Check className="h-4 w-4" strokeWidth={3} />
        </div>
      ) : (
        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5" />
      )}
    </button>
  )
}
