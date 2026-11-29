import { Moon, type LucideIcon } from 'lucide-react'
import type { CalendarItem } from '@/data/client-schedule'
import { resolveCardioCategory, STRENGTH_CATEGORY } from '@/lib/cardio/taxonomy'
import { cardioIcon, sportToneClass } from '@/components/cardio/cardio-icons'

// Identidad visual de cada sesión del plan: color por deporte e icono por tipo
// de sesión, del catálogo único de cardio (taxonomy.js, diseño §2.3). Los
// colores son tokens de nt-premium.css (`--nt-sport-*`), válidos en claro y oscuro.

export type PlanSport = 'running' | 'bike' | 'swim' | 'hybrid' | 'other' | 'strength'

export interface SessionVisual {
    icon: LucideIcon
    /** Etiqueta de la tarjeta, en minúsculas normales («Series · Carrera»); se pinta en mayúsculas */
    label: string
    sport: PlanSport | null
    /** Barra lateral y puntos sólidos */
    accent: string
    /** Punto de sesión aún sin hacer */
    softDot: string
    /** Fondo + color del icono */
    tile: string
}

const SPORT_KEYS: Record<string, PlanSport> = { run: 'running', bike: 'bike', swim: 'swim', hybrid: 'hybrid', other: 'other' }

function toneClasses(tone: string) {
    const base = sportToneClass(tone)
    return { accent: `${base} nt-sport-fill`, softDot: `${base} nt-sport-soft`, tile: `${base} nt-sport-tile` }
}

const REST_VISUAL: SessionVisual = { icon: Moon, label: 'Descanso', sport: null, ...toneClasses('rest') }
const STRENGTH_VISUAL: SessionVisual = {
    icon: cardioIcon(STRENGTH_CATEGORY.icon), label: STRENGTH_CATEGORY.label, sport: 'strength', ...toneClasses(STRENGTH_CATEGORY.tone),
}

export function getSessionVisual(item: CalendarItem): SessionVisual {
    if (item.kind === 'rest') return REST_VISUAL
    if (item.kind === 'strength') return STRENGTH_VISUAL
    const category = resolveCardioCategory(item.plan_input ?? { activity_type: item.activityType ?? null, training_type: item.trainingType ?? null })
    return {
        icon: cardioIcon(category.icon),
        label: category.label,
        sport: SPORT_KEYS[category.sport] ?? 'other',
        ...toneClasses(category.tone),
    }
}

function sportSummary(label: string, icon: string, tone: string) {
    const { accent, tile } = toneClasses(tone)
    return { label, icon: cardioIcon(icon), accent, tile }
}

export const SPORT_SUMMARY: Record<PlanSport, { label: string; icon: LucideIcon; accent: string; tile: string }> = {
    running: sportSummary('Carrera', 'Footprints', 'run'),
    bike: sportSummary('Bici', 'Bike', 'bike'),
    swim: sportSummary('Natación', 'Waves', 'swim'),
    hybrid: sportSummary('Híbrido', 'Layers', 'hybrid'),
    other: sportSummary('Otros', 'CircleEllipsis', 'other'),
    strength: sportSummary('Fuerza', 'Dumbbell', 'strength'),
}

export type SessionStatus = 'completed' | 'today' | 'missed' | 'upcoming' | 'rest'

export function getSessionStatus(item: CalendarItem, today: string): SessionStatus {
    if (item.kind === 'rest') return 'rest'
    if (item.isCompleted) return 'completed'
    if (item.date === today) return 'today'
    if (item.date < today) return 'missed'
    return 'upcoming'
}

// ------------------------------------------------------------------
// Formato
// ------------------------------------------------------------------

const kmFormatter = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 })

export function formatKm(value: number) {
    return `${kmFormatter.format(value)} km`
}

const meterFormatter = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 })

/** Distancia de una sesión: en natación siempre en metros («1200 m»). */
export function formatSportDistance(km: number, sport: PlanSport | null) {
    return sport === 'swim' ? `${meterFormatter.format(Math.round(km * 1000))} m` : formatKm(km)
}

export function formatMinutes(totalMinutes: number) {
    const rounded = Math.round(totalMinutes)
    if (rounded < 60) return `${rounded} min`
    const hours = Math.floor(rounded / 60)
    const minutes = rounded % 60
    return minutes === 0 ? `${hours} h` : `${hours} h ${minutes.toString().padStart(2, '0')}`
}

export function toLocalDateStr(date: Date) {
    const y = date.getFullYear()
    const m = String(date.getMonth() + 1).padStart(2, '0')
    const d = String(date.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
}

export function parseDateStr(value: string) {
    return new Date(`${value}T12:00:00`)
}
