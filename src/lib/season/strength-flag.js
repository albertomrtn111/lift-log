// Interruptor de la temporada con fuerza (NXT-190 a NXT-193).
//
// Encendido en el despliegue final de las cuatro fases, junto con NXT-196
// (planificar por semanas), con el visto bueno de Alberto. Sus migraciones están
// aplicadas desde el 2026-11-29 (20261129120000_season_strength_targets,
// 20261129150000_season_muscle_targets, 20261129200000_strength_week_adjustments
// y 20261129230000_season_key_lifts).
//
// Para volver atrás sin deshacer nada en la base de datos: ponerlo a false y
// desplegar la web y el MCP. La web y el MCP vuelven a lo de antes de la fase 1
// (Planificación enseña solo «Carga de la semana»); los datos guardados se quedan.
//
// Lo usan src/app/(coach)/coach/workspace/season-actions.ts, los componentes de
// plan/season y PlanningTab, y supabase/functions/nexttrain-mcp/season.ts.

export const SEASON_STRENGTH_ENABLED = true
