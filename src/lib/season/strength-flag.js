// Interruptor de la temporada con fuerza (NXT-190 a NXT-193).
//
// Apagado hasta el despliegue final de las cuatro fases (decisión de Alberto del
// 2026-11-29: se fusiona en main, pero no se despliega hasta el final). Con él
// apagado, la web y el MCP hacen lo mismo que antes de la fase 1 y no leen las
// columnas nuevas, así que main puede salir a producción sin la migración.
//
// Para encenderlo, en el despliegue final y con permiso de Alberto (se despliega
// junto con NXT-196, planificar por semanas):
//   1. Las migraciones de las cuatro fases ya están aplicadas desde el 2026-11-29
//      (20261129120000_season_strength_targets, 20261129150000_season_muscle_targets,
//      20261129200000_strength_week_adjustments y 20261129230000_season_key_lifts).
//   2. Poner esto a true en un PR (y borrar SeasonWeekLoad.tsx), desplegar la web
//      y después el MCP. Lista completa en las notas de la temporada con fuerza.
//
// Lo usan src/app/(coach)/coach/workspace/season-actions.ts, los componentes de
// plan/season y PlanningTab, y supabase/functions/nexttrain-mcp/season.ts.

export const SEASON_STRENGTH_ENABLED = false
