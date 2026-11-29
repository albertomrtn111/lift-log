// Contexto de umbrales que se guarda con cada sesión de cardio por pasos
// (`structure.context`). Es la única fuente de las cifras de zona y del ritmo
// suave que pinta la vista, así que el atleta, el entrenador y el MCP ven el
// mismo número. Diseño §3.2 y §4.1.
//
// Lo usan el servidor de la web y el MCP (Deno), con los mismos límites de zona
// que la ficha del atleta (src/lib/training/zones.ts).

// La extensión .ts hace falta en Deno; el tsconfig de la web no la admite, pero
// la importación se resuelve igual (con sus tipos) y webpack la acepta.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- Deno no admite @ts-expect-error aquí: allí la línea no da error.
// @ts-ignore TS5097
import { resolveHrBounds, resolvePaceBounds, resolvePowerBounds, type CustomZones, type HrZoneMethod } from '../training/zones.ts'

/** Fila de `athlete_thresholds` (las columnas que hacen falta). */
export interface CardioThresholdsRow {
  max_hr?: number | string | null
  resting_hr?: number | string | null
  run_lthr?: number | string | null
  run_threshold_pace_sec?: number | string | null
  bike_lthr?: number | string | null
  bike_ftp_watts?: number | string | null
  hr_zone_method?: string | null
  custom_zones?: unknown
}

/** Lo mismo que `CardioPlanContext` de plan-targets.js. */
export interface CardioPlanContextValue {
  zones?: { hr?: number[]; pace?: number[]; power?: number[] }
  easy_pace_s_per_km?: number
  ftp_w?: number
  captured_at: string
}

/** Columnas de `athlete_thresholds` que lee `buildCardioPlanContext`. */
export const CARDIO_THRESHOLD_COLUMNS = 'max_hr, resting_hr, run_lthr, run_threshold_pace_sec, bike_lthr, bike_ftp_watts, hr_zone_method, custom_zones'

function positive(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

/**
 * Contexto de la sesión a partir de los umbrales del atleta, o null si no hay
 * ninguna zona. Según el deporte:
 * - carrera, híbrido y otro: zonas de pulso y de ritmo de carrera, y el ritmo
 *   suave (punto medio de la zona 2 de ritmo);
 * - bici: zonas de pulso de bici y de potencia, y el FTP; nunca ritmo suave;
 * - natación: solo las zonas de pulso (el ritmo de carrera no sirve en el agua).
 */
export function buildCardioPlanContext(
  thresholds: CardioThresholdsRow | null | undefined,
  { sport = 'run', today }: { sport?: string; today: string },
): CardioPlanContextValue | null {
  if (!thresholds) return null
  const method = (thresholds.hr_zone_method ?? 'friel_lthr') as HrZoneMethod
  const custom = (thresholds.custom_zones && typeof thresholds.custom_zones === 'object' ? thresholds.custom_zones : null) as CustomZones | null
  const common = { method, maxHr: positive(thresholds.max_hr), restingHr: positive(thresholds.resting_hr), custom }
  const bike = sport === 'bike'
  const zones: NonNullable<CardioPlanContextValue['zones']> = {}

  const hr = resolveHrBounds({ ...common, sport: bike ? 'bike' : 'run', lthr: positive(bike ? thresholds.bike_lthr : thresholds.run_lthr) })
  if (hr) zones.hr = [...hr.bounds]

  const context: CardioPlanContextValue = { captured_at: today }
  if (bike) {
    const ftp = positive(thresholds.bike_ftp_watts)
    const power = resolvePowerBounds({ ftp, custom })
    if (power) zones.power = [...power.bounds]
    if (ftp) context.ftp_w = ftp
  } else if (sport !== 'swim') {
    const pace = resolvePaceBounds({ thresholdPaceSec: positive(thresholds.run_threshold_pace_sec), custom })
    if (pace) {
      zones.pace = [...pace.bounds]
      context.easy_pace_s_per_km = Math.round((pace.bounds[0] + pace.bounds[1]) / 2)
    }
  }
  if (!Object.keys(zones).length && context.ftp_w === undefined) return null
  if (Object.keys(zones).length) context.zones = zones
  return context
}
