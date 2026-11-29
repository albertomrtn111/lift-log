import type { MuscleGroup } from '@/lib/training/muscle-groups'

// Training data types for the client portal

export interface TrainingProgram {
  id: string;
  name: string;
  totalWeeks: number;
  effectiveFrom: string;
  effectiveTo?: string;
  /** Días que el coach quitó en una semana concreta (no se muestran esa semana) */
  skippedDays?: { dayId: string; week: number }[];
  /** Ajuste del coach en una semana (series y RIR de todos los ejercicios); isDeload = «Semana de descarga» (NXT-192, NXT-196) */
  weekAdjustments?: { week: number; setsMode: 'same' | 'percent' | 'delta'; setsValue: number | null; rirDelta: number; isDeload?: boolean }[];
  /** Notas del coach para el atleta: de la semana (dayId vacío) o de un día de esa semana (NXT-196) */
  weekNotes?: { week: number; dayId: string | null; note: string }[];
  /** Series, reps, RIR o nota de un ejercicio solo en una semana (NXT-196) */
  weekOverrides?: { exerciseId: string; week: number; sets: number | null; reps: string | null; rir: number | null; note: string | null }[];
  /** Fase 3 de la temporada: semanas del programa que la temporada marca como descarga */
  deloadWeeks?: number[];
}

export interface TrainingDay {
  id: string;
  name: string;
  order: number;
  default_weekday?: number; // 1=Mon, 7=Sun
  defaultWeekday?: number | null;
}

export interface TrainingColumn {
  id: string;
  key?: string; // Add key for frontend logic
  label: string;
  type: 'text' | 'number' | 'time' | 'textarea';
  scope: 'exercise' | 'week'; // exercise = same for all weeks, week = per week
  editable: boolean; // true = client can edit, false = coach defined
  order: number;
}

export interface TrainingExercise {
  id: string;
  dayId: string;
  name: string;
  catalogExerciseId?: string | null;
  order: number;
  muscleGroup?: MuscleGroup | null;
  sets?: number;
  reps?: string;
  rir?: string;
  restSeconds?: number;
  notes?: string;
  /** Ejercicios seguidos del día con la misma clave forman una superserie (src/lib/training/supersets.js). */
  supersetKey?: string | null;
}

export interface TrainingCell {
  id: string;
  exerciseId: string;
  columnId: string;
  weekNumber: number;
  value: any; // Allow objects or strings
  /** Escrita sin conexión: aún no la ha confirmado el servidor (NXT-146) */
  pending?: boolean;
}

export interface ExerciseSet {
  id: string;
  exerciseId: string;
  weekNumber: number;
  setIndex: number;
  weightKg: number | null;
  reps: number | null;
  rir: number | null;
  completed: boolean;
  isOverride: boolean;
  notes: string | null;
  /** Campos aún sin confirmar por el servidor (cola sin conexión, NXT-146) */
  pendingFields?: Array<'weightKg' | 'reps' | 'rir'>;
}

export interface TrainingProgramFull {
  program: TrainingProgram;
  days: TrainingDay[];
  columns: TrainingColumn[];
  exercises: TrainingExercise[];
  cells: TrainingCell[];
  sets: ExerciseSet[];
}

export interface CellSaveStatus {
  status: 'idle' | 'saving' | 'saved' | 'error';
  lastSaved?: Date;
}

// Diet types
export interface MacroPlan {
  id: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  stepsGoal?: number;
  cardioGoal?: string;
  effectiveFrom: string;
  effectiveTo?: string;
  /** Día planificado en el calendario del coach (etiqueta o nombre del bloque) */
  plannedLabel?: string | null;
  day_type_config?: {
    training: { kcal: number; protein_g: number; carbs_g: number; fat_g: number };
    rest: { kcal: number; protein_g: number; carbs_g: number; fat_g: number };
  } | null;
}

export interface MealOption {
  id: string;
  name: string;
  foods: string[];
  tips?: string;
  coachNote?: string;
}

export interface MealTime {
  id: string;
  name: string; // Desayuno, Comida, etc.
  options: MealOption[];
}

export interface DietPlan {
  id: string;
  meals: MealTime[];
  effectiveFrom: string;
  effectiveTo?: string;
}

export interface DailyAdherence {
  id: string;
  date: string;
  adherencePercent: number;
  notes?: string;
}

// Daily metrics
export interface DailyMetrics {
  id: string;
  date: string;
  weight?: number;
  steps?: number;
  sleepHours?: number;
  notes?: string;
}

// Profile
export interface ClientProfile {
  id: string;
  name: string;
  email: string;
  coachName: string;
  goal: string;
  avatarUrl?: string;
}
