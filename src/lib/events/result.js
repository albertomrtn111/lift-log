// Resultado de un evento completado (NXT-198): marca en tiempo, puesto y
// comentario. Puro, para node --test. Lo usan la web y el MCP.

/** Igual que la restricción de la tabla: menos de 7 días */
export const MAX_RESULT_SECONDS = 7 * 86400 - 1

/**
 * Lee una marca escrita a mano: «3:28:15», «42:30», «1h 05' 20"», «59:59.4».
 * Con dos bloques se lee como minutos:segundos. Devuelve segundos enteros,
 * null si está vacío o undefined si no se entiende.
 * @param {string | null | undefined} value
 * @returns {number | null | undefined}
 */
export function parseResultTime(value) {
    const text = String(value ?? '').trim()
    if (!text) return null

    // Formato con letras: 1h 05m 20s, 3h28'15", 45min
    const units = text.toLowerCase().replace(/,/g, '.').match(/^(?:(\d+)\s*h)?\s*(?:(\d+)\s*(?:m|min|')\s*)?(?:(\d+(?:\.\d+)?)\s*(?:s|seg|"|''))?$/)
    if (units && (units[1] || units[2] || units[3])) {
        const seconds = Number(units[1] ?? 0) * 3600 + Number(units[2] ?? 0) * 60 + Number(units[3] ?? 0)
        return valid(Math.round(seconds))
    }

    const parts = text.replace(/,/g, '.').split(':').map(part => part.trim())
    if (parts.length < 2 || parts.length > 3) return undefined
    if (parts.some(part => !/^\d+(\.\d+)?$/.test(part))) return undefined
    // Solo el último bloque puede llevar décimas
    if (parts.slice(0, -1).some(part => part.includes('.'))) return undefined

    const numbers = parts.map(Number)
    const [hours, minutes, seconds] = numbers.length === 3 ? numbers : [0, ...numbers]
    if (seconds >= 60) return undefined
    if (numbers.length === 3 && minutes >= 60) return undefined
    return valid(Math.round(hours * 3600 + minutes * 60 + seconds))
}

function valid(seconds) {
    return seconds > 0 && seconds <= MAX_RESULT_SECONDS ? seconds : undefined
}

/**
 * 12495 → «3:28:15»; 2550 → «42:30».
 * @param {number | null | undefined} seconds
 * @returns {string | null}
 */
export function formatResultTime(seconds) {
    if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null
    const total = Math.round(seconds)
    const hours = Math.floor(total / 3600)
    const minutes = Math.floor((total % 3600) / 60)
    const rest = total % 60
    const pad = (n) => String(n).padStart(2, '0')
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`
}

/**
 * Ritmo por kilómetro («4:56 /km») si se conoce la distancia.
 * @param {number | null | undefined} seconds
 * @param {number | null | undefined} distanceKm
 * @returns {string | null}
 */
export function formatResultPace(seconds, distanceKm) {
    if (!seconds || !distanceKm || distanceKm <= 0) return null
    const pace = formatResultTime(seconds / distanceKm)
    return pace ? `${pace} /km` : null
}

/**
 * Distancia escrita de forma explícita en el nombre, la meta o las notas
 * («10K», «21,1 km», «5000 m»). Maratón y media sin número también cuentan.
 * @param {{ title?: string | null, target?: string | null, notes?: string | null }} event
 * @returns {number | null}
 */
export function eventDistanceKm(event) {
    const text = `${event.title ?? ''} ${event.target ?? ''} ${event.notes ?? ''}`
    const match = text.match(/\b(\d+(?:[.,]\d+)?)\s*(km|k|kil[oó]metros|m)\b/i)
    if (match) {
        const value = Number(match[1].replace(',', '.'))
        return match[2].toLowerCase() === 'm' ? Math.round(value) / 1000 : value
    }
    if (/\bmedia\s+marat[oó]n\b|\bhalf\s+marathon\b/i.test(text)) return 21.0975
    if (/\bmarat[oó]n\b|\bmarathon\b/i.test(text)) return 42.195
    return null
}

/**
 * Lo que leen la IA y el MCP: el evento con la marca legible («3:28:15») y el
 * ritmo por kilómetro si es una carrera con la distancia escrita.
 * @template {{ event_type?: string, result_time_seconds?: number | null, title?: string | null, target?: string | null, notes?: string | null }} T
 * @param {T} event
 */
export function eventWithResult(event) {
    return {
        ...event,
        result_time: formatResultTime(event.result_time_seconds),
        result_pace_per_km: event.event_type === 'race'
            ? formatResultPace(event.result_time_seconds, eventDistanceKm(event))
            : null,
    }
}
