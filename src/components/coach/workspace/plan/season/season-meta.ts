import { Bike, Dumbbell, Route as RouteIcon, Waves, Zap } from 'lucide-react'
import type { ElementType } from 'react'
import { measureFor } from '@/lib/season/volume'
import { STRENGTH_MEASURES } from '@/lib/season/strength'
import { SEASON_STRENGTH_ENABLED } from '@/lib/season/strength-flag'
import type { SeasonDiscipline, SeasonMeasure, SeasonPhaseType, SeasonPlan, SeasonWeekType, StrengthFocus } from '@/types/season'

// Mismos colores que Progreso → Cardio (carrera teal, bici ámbar, natación
// azul, híbrido violeta) y Planificación (fuerza rojo)
export const DISCIPLINE_META: Record<SeasonDiscipline, {
    label: string
    icon: ElementType
    color: string
    chipClass: string
}> = {
    run: { label: 'Carrera', icon: RouteIcon, color: '#14b8a6', chipClass: 'bg-teal-500/10 text-teal-700 dark:text-teal-400' },
    bike: { label: 'Bici', icon: Bike, color: '#f59e0b', chipClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-400' },
    swim: { label: 'Natación', icon: Waves, color: '#3b82f6', chipClass: 'bg-blue-500/10 text-blue-700 dark:text-blue-400' },
    strength: { label: 'Fuerza', icon: Dumbbell, color: '#ef4444', chipClass: 'bg-red-500/10 text-red-600 dark:text-red-400' },
    other: { label: 'Otros', icon: Zap, color: '#8b5cf6', chipClass: 'bg-violet-500/10 text-violet-700 dark:text-violet-400' },
}

export const WEEK_TYPE_META: Record<SeasonWeekType, { label: string; badgeClass: string }> = {
    carga: { label: 'Carga', badgeClass: 'bg-muted text-muted-foreground' },
    descarga: { label: 'Descarga', badgeClass: 'bg-sky-500/10 text-sky-700 dark:text-sky-400' },
    test: { label: 'Test', badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-400' },
    competicion: { label: 'Competición', badgeClass: 'bg-rose-500/10 text-rose-700 dark:text-rose-400' },
    transicion: { label: 'Transición', badgeClass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' },
}

export const WEEK_TYPES = Object.keys(WEEK_TYPE_META) as SeasonWeekType[]

export const dayLabel = (value: string) =>
    new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' }).format(new Date(`${value}T12:00:00`))

/** Clases de texto según la desviación (deviationStatus) */
export const DEVIATION_TEXT: Record<string, string> = {
    none: 'text-muted-foreground',
    empty: 'text-rose-600 dark:text-rose-400',
    low: 'text-amber-600 dark:text-amber-400',
    ok: 'text-emerald-600 dark:text-emerald-400',
    high: 'text-violet-600 dark:text-violet-400',
}

export const MEASURE_LABEL: Record<SeasonMeasure, string> = {
    minutes: 'Horas',
    km: 'Km',
    sessions: 'Sesiones',
    sets: 'Series',
    rir: 'RIR',
}

export const PHASE_TYPE_LABEL: Record<SeasonPhaseType, string> = {
    base: 'Base',
    construccion: 'Construcción',
    especifico: 'Específico',
    taper: 'Taper',
    competicion: 'Competición',
    transicion: 'Transición',
}

export const PHASE_TYPES = Object.keys(PHASE_TYPE_LABEL) as SeasonPhaseType[]

/** Orientación de cada enfoque (§2.3): solo para rellenar la plantilla; el entrenador la cambia */
export const STRENGTH_FOCUS_HINT: Record<StrengthFocus, { hint: string; startRir: number; endRir: number; step: number }> = {
    hipertrofia: { hint: 'Volumen alto, 6-12 reps, RIR 1-3', startRir: 3, endRir: 1, step: 2 },
    fuerza: { hint: 'Volumen medio, 3-6 reps, RIR 1-3', startRir: 3, endRir: 1, step: 2 },
    potencia: { hint: 'Volumen bajo, pocas reps a máxima velocidad, RIR 3 o más', startRir: 4, endRir: 3, step: 0 },
    pico: { hint: 'Volumen muy bajo e intensidad alta antes de una competición o un test', startRir: 2, endRir: 1, step: -4 },
    mantenimiento: { hint: 'Volumen mínimo para no perder fuerza mientras manda otra disciplina', startRir: 3, endRir: 3, step: 0 },
    recuperacion: { hint: 'Transición o vuelta tras lesión', startRir: 4, endRir: 3, step: 0 },
}

export const STRENGTH_FOCUS_LABEL: Record<StrengthFocus, string> = {
    hipertrofia: 'Hipertrofia',
    fuerza: 'Fuerza',
    potencia: 'Potencia',
    pico: 'Pico',
    mantenimiento: 'Mantenimiento',
    recuperacion: 'Recuperación',
}

export interface SeasonColumn {
    discipline: SeasonDiscipline
    measure: SeasonMeasure
    /** Fase 2: columna de series de un grupo muscular (vista «Por grupo») */
    muscleGroup?: string
    /** Primera columna de su disciplina */
    first: boolean
    /** La disciplina tiene varias columnas (fuerza: sesiones, series y RIR) */
    grouped: boolean
}

/**
 * Columnas de objetivo de la temporada: una por disciplina y tres para la
 * fuerza (con el interruptor encendido). Con `groups` (vista «Por grupo»), la
 * fuerza enseña sus series totales y una columna por grupo muscular.
 */
export function seasonColumns(season: Pick<SeasonPlan, 'disciplines' | 'primaryUnit'>, options: { groups?: string[] } = {}): SeasonColumn[] {
    return season.disciplines.flatMap((discipline): SeasonColumn[] => {
        if (discipline === 'strength' && SEASON_STRENGTH_ENABLED && options.groups) {
            const columns: Array<Pick<SeasonColumn, 'measure' | 'muscleGroup'>> = [
                { measure: 'sets' },
                ...options.groups.map((group) => ({ measure: 'sets' as SeasonMeasure, muscleGroup: group })),
            ]
            return columns.map((column, index) => ({ discipline, ...column, first: index === 0, grouped: columns.length > 1 }))
        }
        const measures: SeasonMeasure[] = discipline === 'strength' && SEASON_STRENGTH_ENABLED
            ? [...STRENGTH_MEASURES]
            : [measureFor(discipline, season.primaryUnit) as SeasonMeasure]
        return measures.map((measure, index) => ({ discipline, measure, first: index === 0, grouped: measures.length > 1 }))
    })
}
