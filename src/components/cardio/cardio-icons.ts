import {
    Bike,
    CircleEllipsis,
    Dumbbell,
    Footprints,
    Gauge,
    Layers,
    Moon,
    Mountain,
    PersonStanding,
    Route,
    Shuffle,
    TrendingUp,
    Trophy,
    Waves,
    Zap,
    type LucideIcon,
} from 'lucide-react'

// Iconos de las categorías de cardio. `taxonomy.js` (JS puro, también lo usa el
// MCP) guarda solo el nombre del icono de lucide; aquí se traduce a componente.
// Diseño §2.3: el icono sale del tipo de sesión y el color, del deporte.

const CARDIO_ICONS: Record<string, LucideIcon> = {
    Bike,
    CircleEllipsis,
    Dumbbell,
    Footprints,
    Gauge,
    Layers,
    Moon,
    Mountain,
    PersonStanding,
    Route,
    Shuffle,
    TrendingUp,
    Trophy,
    Waves,
    Zap,
}

/** Componente de lucide para un nombre de `taxonomy.js` («Zap», «Layers»…). */
export function cardioIcon(name: string | null | undefined): LucideIcon {
    return (name && CARDIO_ICONS[name]) || CircleEllipsis
}

/** Clase de color de un deporte: fija `--nt-tone` al token `--nt-sport-{tone}`. */
export function sportToneClass(tone: string | null | undefined): string {
    switch (tone) {
        case 'run': return 'nt-sport-run'
        case 'bike': return 'nt-sport-bike'
        case 'swim': return 'nt-sport-swim'
        case 'hybrid': return 'nt-sport-hybrid'
        case 'strength': return 'nt-sport-strength'
        case 'rest': return 'nt-sport-rest'
        default: return 'nt-sport-other'
    }
}
