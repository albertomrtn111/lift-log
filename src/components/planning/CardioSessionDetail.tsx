'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import type { CalendarItem } from '@/data/client-schedule'
import { formatNumberForInput, roundToDecimals } from '@/lib/format/number'
import { Activity, Save, Check, Heart } from 'lucide-react'
import { cn } from '@/lib/utils'
import { buildCardioSessionView } from '@/lib/cardio/session-view'
import { CardioPlanView } from '@/components/cardio/CardioPlanView'
import { toast } from 'sonner'

/** Lo que el atleta registra de una sesión de cardio. La distancia va siempre en km. */
export interface CardioLogInput {
  actualDistanceKm?: number
  actualDurationMin?: number
  actualAvgPace?: string
  rpe?: number
  feedbackNotes?: string
  avgHeartRate?: number
  maxHeartRate?: number
}

interface CardioSessionDetailProps {
  item: CalendarItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSave: (itemId: string, data: CardioLogInput) => Promise<void> // Lanza si no se guardó: la ficha se queda abierta con los datos
}

type LogSport = 'run' | 'bike' | 'swim' | 'hybrid' | 'other'

// «Tu registro» según el deporte (diseño §1.2): natación en metros; híbrido con
// tiempo total y los km de carrera como dato opcional, sin ritmo; bici con
// velocidad o potencia; otros sin ritmo.
const LOG_FIELDS: Record<LogSport, {
  distanceLabel: string
  distancePlaceholder: string
  meters: boolean
  timeFirst: boolean
  pace: string | null
  autoPace: boolean
}> = {
  run: { distanceLabel: 'Distancia (km)', distancePlaceholder: '8,5', meters: false, timeFirst: false, pace: 'Ritmo medio (min/km)', autoPace: true },
  swim: { distanceLabel: 'Distancia (m)', distancePlaceholder: '1500', meters: true, timeFirst: false, pace: 'Ritmo medio (/100 m)', autoPace: true },
  bike: { distanceLabel: 'Distancia (km)', distancePlaceholder: '40', meters: false, timeFirst: false, pace: 'Velocidad o potencia media (opcional)', autoPace: false },
  hybrid: { distanceLabel: 'Km de carrera (opcional)', distancePlaceholder: '8', meters: false, timeFirst: true, pace: null, autoPace: false },
  other: { distanceLabel: 'Distancia (km, opcional)', distancePlaceholder: '5', meters: false, timeFirst: true, pace: null, autoPace: false },
}

function distanceInputValue(km: number | undefined, meters: boolean) {
  if (km == null) return ''
  return meters ? formatNumberForInput(km * 1000, 0) : formatNumberForInput(km)
}

export function CardioSessionDetail({
  item,
  open,
  onOpenChange,
  onSave
}: CardioSessionDetailProps) {
  // Lo planificado sale de la vista común: es lo mismo que ve el coach en su vista previa
  const view = useMemo(() => {
    if (!item || item.kind !== 'cardio') return null
    return buildCardioSessionView(item.plan_input ?? { name: item.title, activity_type: item.activityType ?? null, training_type: item.trainingType ?? null })
  }, [item])
  const sport: LogSport = (view?.category.sport as LogSport | undefined) ?? 'run'
  const fields = LOG_FIELDS[sport] ?? LOG_FIELDS.run

  // Pre-load values
  const [distance, setDistance] = useState(distanceInputValue(item?.actualDistanceKm, fields.meters))
  const [duration, setDuration] = useState(formatNumberForInput(item?.actualDurationMin))
  const [pace, setPace] = useState(item?.actualAvgPace ?? '')
  const [rpe, setRpe] = useState<number | null>(item?.rpe ?? null)
  const [notes, setNotes] = useState(item?.feedbackNotes ?? '')
  const [avgHR, setAvgHR] = useState(item?.avgHeartRate?.toString() ?? '')
  const [maxHR, setMaxHR] = useState(item?.maxHeartRate?.toString() ?? '')
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle')

  // Ritmo calculado al escribir distancia y tiempo (m:ss por km o por 100 m)
  useEffect(() => {
    if (distance && duration && !pace && fields.autoPace) {
      const d = parseFloat(distance.replace(',', '.'))
      const t = parseFloat(duration.replace(',', '.'))
      if (d > 0 && t > 0) {
        const paceDec = t / (fields.meters ? d / 100 : d)
        const pMin = Math.floor(paceDec)
        const pSec = Math.round((paceDec - pMin) * 60)
        if (pSec === 60) setPace(`${pMin + 1}:00`)
        else setPace(`${pMin}:${pSec < 10 ? `0${pSec}` : pSec}`)
      }
    }
  }, [distance, duration, pace, fields.autoPace, fields.meters])

  // Reset form when item changes
  useEffect(() => {
    if (item && open) {
      setDistance(distanceInputValue(item.actualDistanceKm, fields.meters))
      setDuration(formatNumberForInput(item.actualDurationMin))
      setPace(item.actualAvgPace ?? '')
      setRpe(item.rpe ?? null)
      setNotes(item.feedbackNotes ?? '')
      setAvgHR(item.avgHeartRate?.toString() ?? '')
      setMaxHR(item.maxHeartRate?.toString() ?? '')
    }
  }, [item, open, fields.meters])

  if (!item) return null

  const isRest = item.kind === 'rest'

  const handleSave = async () => {
    setSaveStatus('saving')
    const distanceValue = distance ? roundToDecimals(distance.replace(',', '.'), fields.meters ? 0 : 2) : undefined
    try {
      await onSave(item.id, {
        actualDistanceKm: distanceValue === undefined ? undefined : fields.meters ? roundToDecimals(distanceValue / 1000, 3) : distanceValue,
        actualDurationMin: duration ? roundToDecimals(duration.replace(',', '.')) : undefined,
        actualAvgPace: fields.pace ? pace || undefined : undefined,
        rpe: rpe ?? undefined,
        feedbackNotes: notes || undefined,
        avgHeartRate: avgHR ? parseInt(avgHR) : undefined,
        maxHeartRate: maxHR ? parseInt(maxHR) : undefined,
      })
      setSaveStatus('saved')
      setTimeout(() => {
        setSaveStatus('idle')
        onOpenChange(false)
      }, 1000)
    } catch {
      setSaveStatus('idle')
      toast.error('No se pudo guardar el registro. Inténtalo de nuevo.')
    }
  }

  const distanceField = (
    <div className="space-y-2">
      <Label htmlFor="cardio-log-distance" className="text-xs">{fields.distanceLabel}</Label>
      <Input
        id="cardio-log-distance"
        className="min-w-0"
        type="number"
        inputMode="decimal"
        step={fields.meters ? '1' : '0.01'}
        min="0"
        max={fields.meters ? '20000' : '400'}
        placeholder={fields.distancePlaceholder}
        value={distance}
        onChange={(e) => setDistance(e.target.value)}
      />
    </div>
  )
  const durationField = (
    <div className="space-y-2">
      <Label htmlFor="cardio-log-duration" className="text-xs">{sport === 'hybrid' ? 'Tiempo total (min)' : 'Tiempo (min)'}</Label>
      <Input
        id="cardio-log-duration"
        className="min-w-0"
        type="number"
        inputMode="decimal"
        step="0.01"
        min="0"
        max="999"
        placeholder="45"
        value={duration}
        onChange={(e) => setDuration(e.target.value)}
      />
    </div>
  )

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {/* Sin autofoco: Radix enfocaría el primer campo del registro y en el móvil abriría el teclado al ver la sesión */}
      <SheetContent
        className="flex h-dvh w-full flex-col overflow-hidden p-0 sm:max-w-lg"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <SheetHeader className="shrink-0 border-b px-5 pb-4 pl-5 pr-16 pt-[calc(env(safe-area-inset-top,0px)+1rem)] text-left">
          <SheetTitle className="truncate text-xl">{view?.title ?? item.title}</SheetTitle>
        </SheetHeader>

        <div className="flex-1 space-y-6 overflow-y-auto px-4 py-5 pb-28 sm:px-6">
          {view ? (
            <CardioPlanView view={view} showTitle={false} />
          ) : item.subtitle ? (
            <p className="text-sm text-muted-foreground">{item.subtitle}</p>
          ) : null}

          {/* Client log (editable) - only for cardio sessions */}
          {item.kind === 'cardio' && !isRest && (
            <Card className="p-4 space-y-4">
              <h3 className="font-semibold flex items-center gap-2 text-sm">
                <Activity className="h-4 w-4 text-success" />
                Tu registro
              </h3>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {fields.timeFirst ? <>{durationField}{distanceField}</> : <>{distanceField}{durationField}</>}
              </div>

              {fields.pace && (
                <div className="space-y-2">
                  <Label htmlFor="cardio-log-pace" className="text-xs">{fields.pace}</Label>
                  <Input
                    id="cardio-log-pace"
                    placeholder={sport === 'bike' ? '28 km/h' : sport === 'swim' ? '1:55' : '5:30'}
                    value={pace}
                    onChange={(e) => setPace(e.target.value)}
                  />
                </div>
              )}

              {/* ── Heart Rate divider strip ── */}
              <div className="relative -mx-4 px-4 py-3 bg-rose-50/60 dark:bg-rose-950/20 border-y border-rose-100 dark:border-rose-900/30">
                  <div className="flex items-center gap-1.5 mb-2.5">
                      <Heart className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400 fill-rose-500 dark:fill-rose-400" />
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                          Pulsaciones
                      </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                          <Label className="text-xs">Media (ppm)</Label>
                          <Input
                              type="number"
                              min="40"
                              max="220"
                              step="1"
                              placeholder="145"
                              value={avgHR}
                              onChange={(e) => setAvgHR(e.target.value)}
                          />
                      </div>
                      <div className="space-y-1.5">
                          <Label className="text-xs">Máxima (ppm)</Label>
                          <Input
                              type="number"
                              min="40"
                              max="220"
                              step="1"
                              placeholder="178"
                              value={maxHR}
                              onChange={(e) => setMaxHR(e.target.value)}
                          />
                      </div>
                  </div>
              </div>

              <div className="space-y-2">
                <Label className="text-xs">RPE (1-10)</Label>
                <div className="grid grid-cols-5 gap-1.5">
                  {Array.from({ length: 10 }, (_, i) => i + 1).map((value) => (
                    <Button
                      key={value}
                      variant={rpe === value ? 'default' : 'outline'}
                      size="sm"
                      className={cn(
                        "h-10 p-0",
                        rpe === value && value <= 4 && "bg-success hover:bg-success/90",
                        rpe === value && value >= 5 && value <= 7 && "bg-warning hover:bg-warning/90",
                        rpe === value && value >= 8 && "bg-destructive hover:bg-destructive/90"
                      )}
                      onClick={() => setRpe(value)}
                    >
                      {value}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-xs">Notas</Label>
                <Textarea
                  placeholder="¿Cómo te has sentido?"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="min-h-[60px] resize-none"
                />
              </div>
            </Card>
          )}
        </div>
        {item.kind === 'cardio' && !isRest && (
          <SheetFooter className="shrink-0 border-t bg-background px-4 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)] pt-3 sm:px-6">
            <div className="flex w-full flex-col gap-2 sm:flex-row">
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="h-11 flex-1"
                disabled={saveStatus === 'saving'}
              >
                Cancelar
              </Button>
              <Button
                onClick={handleSave}
                className="h-11 flex-1"
                disabled={saveStatus === 'saving'}
              >
                {saveStatus === 'saving' ? (
                  <>Guardando...</>
                ) : saveStatus === 'saved' ? (
                  <><Check className="h-4 w-4 mr-2" /> Guardado</>
                ) : (
                  <><Save className="h-4 w-4 mr-2" /> Guardar sesión</>
                )}
              </Button>
            </div>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  )
}
