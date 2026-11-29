// Plan de temporada (objetivo de volumen por semana y disciplina).
// Tablas: season_plans, season_phases, season_weeks, season_week_targets.

export type SeasonDiscipline = 'run' | 'bike' | 'swim' | 'strength' | 'other'
export type SeasonUnit = 'time' | 'distance'
export type SeasonMeasure = 'minutes' | 'km' | 'sessions' | 'sets' | 'rir'
/** Medidas de la fuerza: sesiones, series y RIR */
export type StrengthMeasure = 'sessions' | 'sets' | 'rir'
export type StrengthFocus = 'hipertrofia' | 'fuerza' | 'potencia' | 'pico' | 'mantenimiento' | 'recuperacion'
export type SeasonPhaseType = 'base' | 'construccion' | 'especifico' | 'taper' | 'competicion' | 'transicion'

/** Bloque (fase) de la temporada, con sus semanas (1 = la primera) */
export interface SeasonPhase {
    id: string
    name: string
    phaseType: SeasonPhaseType
    startDate: string
    endDate: string
    fromWeek: number
    toWeek: number
    focus: string | null
    strengthFocus: StrengthFocus | null
}

/** Series de un grupo muscular en la semana (fase 2): programado, hecho y días con el grupo programado */
export interface SeasonGroupVolume {
    planned: number
    done: number
    days: number
    doneDays: number
}
export type SeasonWeekType = 'carga' | 'descarga' | 'test' | 'competicion' | 'transicion'
export type SeasonWeekTiming = 'past' | 'current' | 'future'

export interface SeasonVolumeAmount {
    minutes: number
    km: number
    sessions: number
    /** Solo fuerza: series (prescritas o registradas) */
    sets?: number
    /** Solo fuerza: RIR medio (prescrito pesado por series o registrado) */
    rir?: number | null
}

export interface SeasonWeekTarget {
    target_minutes: number | null
    target_km: number | null
    target_sessions: number | null
    target_sets: number | null
    target_rir: number | null
}

export interface SeasonWeekDiscipline {
    target: SeasonWeekTarget | null
    planned: SeasonVolumeAmount
    done: SeasonVolumeAmount
    /** Sesiones marcadas como hechas sin duración ni distancia */
    doneMissingData: number
    /** Solo fuerza: series hechas con la fecha estimada (antes del 24-10-2026) */
    doneEstimated?: number
    /** Solo fuerza: programas que cubren la semana */
    programNames?: string[]
    /** Solo fuerza (fase 2): series por grupo, con «Sin grupo» y «Otros grupos» aparte */
    groups?: Record<string, SeasonGroupVolume>
    /** Solo fuerza (fase 3): ajustes del programa esa semana, ya aplicados a lo programado */
    adjustments?: string[]
}

export interface SeasonWarning {
    kind: 'deload' | 'sets' | 'rir' | 'no_program'
    message: string
}

export interface SeasonWeek {
    id: string
    weekStart: string
    weekNumber: number
    weekType: SeasonWeekType
    notes: string | null
    timing: SeasonWeekTiming
    phaseName: string | null
    /** Enfoque de fuerza de la fase */
    phaseStrengthFocus: StrengthFocus | null
    disciplines: Record<SeasonDiscipline, SeasonWeekDiscipline>
    /** Series objetivo por grupo muscular (fase 2) */
    muscleTargets: Record<string, number>
    /** Avisos de Planificación (como mucho dos) */
    warnings: SeasonWarning[]
    /** Fase 3: semana de descarga con fuerza programada, así que el atleta verá «Semana de descarga» */
    athleteSeesDeload: boolean
}

export interface SeasonPlan {
    id: string
    name: string
    startDate: string
    endDate: string
    primaryUnit: SeasonUnit
    disciplines: SeasonDiscipline[]
    status: 'draft' | 'active' | 'archived'
    notes: string | null
    targetEvent: { id: string; title: string; eventDate: string } | null
}

export interface SeasonOverview {
    season: SeasonPlan
    weeks: SeasonWeek[]
    today: string
    /** El espacio usa Modo Sala: sus series no cuentan en la temporada */
    studioSetsExcluded: boolean
    /** Bloques de la temporada (fase 2) */
    phases: SeasonPhase[]
    /** Grupos musculares que admiten objetivo, en su orden */
    muscleGroups: string[]
}

export interface SeasonEventOption {
    id: string
    title: string
    eventDate: string
    eventType: string
}

/** Semanas de la temporada que enseña Planificación (una en la vista de semana; las del mes en la de mes) */
export interface SeasonPlanningWeeks {
    season: SeasonPlan
    totalWeeks: number
    weeks: SeasonWeek[]
    today: string
    studioSetsExcluded: boolean
    muscleGroups: string[]
}
