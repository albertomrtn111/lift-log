import type { MuscleGroup } from '@/lib/training/muscle-groups'
import type { CardioPlanContext, CardioPlanEstimate, CardioSection, CardioSport } from '@/types/cardio-plan'

// Training Templates Types
// Based on public.training_templates table

export interface TrainingTemplate {
    id: string
    coach_id: string
    name: string
    description: string | null
    tags: string[] | null
    type: 'strength' | 'cardio' // Added type field
    structure: TemplateStructure
    is_public: boolean
    created_at: string
    updated_at: string
}

// Structure of a training template (days for strength, blocks for cardio)
export type TemplateStructure = StrengthStructure | CardioStructure

export interface StrengthStructure {
    days: TemplateDay[]
    weeks?: number // Defaulting to 4 usually
}

export interface CardioStructure {
    mode?: 'free_text' | 'structured'
    trainingType?: 'rodaje' | 'series' | 'tempo' | 'hybrid' | 'progressive' | 'fartlek' | string
    description?: string  // Texto libre: el entrenamiento. Por pasos: indicaciones para el atleta
    blocks?: CardioBlock[]  // v1; en v2 es la sombra generada para lectores antiguos y no se lee
    notes?: string

    // Plan por pasos v2 (diseño §3.2). Se reconoce por mode 'structured' + version 2 + sections.
    version?: 2
    sport?: CardioSport
    sessionType?: string | null
    pool_length_m?: 25 | 50
    declared?: { distance_m?: number | null; duration_s?: number | null }
    sections?: CardioSection[]
    estimate?: CardioPlanEstimate
    context?: CardioPlanContext
}

export type CardioBlockType = 'warmup' | 'continuous' | 'intervals' | 'cooldown' | 'station'

export interface CardioBlock {
    id: string
    type: CardioBlockType
    label?: string
    notes?: string
    description?: string

    // Para 'continuous' (Rodaje, Calentamiento)
    duration?: number // minutos
    distance?: number // km
    intensity?: string // Deprecated in favor of targetPace/targetHR
    targetPace?: string // Ej: "4:15/km", "Suave"
    targetHR?: string   // Ej: "140-150 ppm", "Z2", "< 160"
    targetRpe?: string

    // Para 'intervals' (Series: 3x1000m)
    sets?: number // Número de repeticiones
    workDistance?: number // km
    workDuration?: number // minutos
    workIntensity?: string // Deprecated
    workTargetPace?: string
    workTargetHR?: string
    workTargetRpe?: string
    restDuration?: number // minutos
    restDistance?: number // km (recuperación activa)
    restType?: 'active' | 'passive'
    restTargetPace?: string // Ritmo propio de la recuperación, nunca el de trabajo
    restAfterLastRep?: boolean

    // Deprecated fields kept for type safety during migration if needed, but intended to be removed/unused
    objective_value?: never
    objective_unit?: never
}

export interface TemplateDay {
    id: string
    name: string
    order: number
    exercises: TemplateExercise[]
}

// Keeping TemplateColumn for backward compatibility if needed
export interface TemplateColumn {
    id: string
    name: string
    order: number
    type?: string
}

export interface TemplateExercise {
    id: string
    exercise_name: string
    catalog_exercise_id?: string | null
    order: number
    muscle_group?: MuscleGroup | null
    sets: number
    reps: string
    rir?: string
    rest_seconds: number
    notes: string | null
    /** Ejercicios seguidos del mismo día con la misma clave forman una superserie (src/lib/training/supersets.js). */
    superset_key?: string | null
}

// Form input types
export interface CreateTemplateInput {
    name: string
    description?: string
    tags?: string[]
    type: 'strength' | 'cardio'
    structure?: TemplateStructure // Allow passing structure at creation time
}

export interface UpdateTemplateInput {
    name?: string
    description?: string
    tags?: string[]
    type?: 'strength' | 'cardio'
    structure?: TemplateStructure
}
