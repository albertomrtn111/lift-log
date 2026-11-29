// Interruptor de la temporada con fuerza (NXT-190 a NXT-193).
//
// Apagado hasta el despliegue final de las cuatro fases (decisión de Alberto del
// 2026-11-29: se fusiona en main, pero no se despliega hasta el final). Con él
// apagado, la web y el MCP hacen lo mismo que antes de la fase 1 y no leen las
// columnas nuevas, así que main puede salir a producción sin la migración.
//
// Para encenderlo, en el despliegue final y con permiso de Alberto:
//   1. Aplicar las migraciones de la fase 4 que falten. Las de las fases 1 a 3
//      (20261129120000_season_strength_targets.sql,
//      20261129150000_season_muscle_targets.sql y
//      20261129200000_strength_week_adjustments.sql) ya están aplicadas desde el
//      2026-11-29.
//   2. Poner esto a true en un PR, desplegar la web y después el MCP.
//
// Lo usan src/app/(coach)/coach/workspace/season-actions.ts, los componentes de
// plan/season y PlanningTab, y supabase/functions/nexttrain-mcp/season.ts.

export const SEASON_STRENGTH_ENABLED = false
