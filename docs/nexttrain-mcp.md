# NexTrain MCP

Servidor MCP remoto y multiusuario para entrenadores. Se despliega como Supabase Edge Function y usa Supabase Auth como servidor OAuth 2.1.

## URL de producción

`https://kqwstdbdocbynvijnpka.supabase.co/functions/v1/nexttrain-mcp`

Cada entrenador conecta esta URL desde su cliente MCP. El cliente abre el login de NexTrain, muestra `/oauth/consent` y recibe un token de usuario. Todas las consultas se ejecutan con ese token y respetan RLS.

La app explica cómo conectarla en **Ajustes › Asistente de IA** (`/coach/settings?tab=asistente-ia`): dirección con botón de copiar, pasos para Claude, Claude Code, ChatGPT y otros clientes, qué puede hacer la IA, ejemplos de peticiones y la lista de asistentes autorizados, que el coach puede desconectar (`auth.oauth.listGrants` / `revokeGrant` con su propia sesión). Desconectar es inmediato: `revokeGrant` cierra las sesiones del cliente e invalida sus refresh tokens, y la función comprueba en cada petición que la sesión del token sigue abierta. La dirección se calcula a partir de `NEXT_PUBLIC_SUPABASE_URL` (`src/lib/mcp-url.ts`). Los menús de los clientes se comprobaron en su documentación el 01-11-2026; si cambian, se actualizan en `src/components/coach/settings/McpSettingsPanel.tsx`.

## Herramientas

- `who_am_i`: lista los espacios de la cuenta, con su rol y lo que puede hacer en cada uno. Si hay varios, las demás herramientas piden `coach_id`.
- `list_workspace_library`: ejercicios de la biblioteca del espacio, con nombre corto, bloque y valores por defecto.
- `add_to_library`: añade un ejercicio del catálogo común a la biblioteca del espacio.
- `list_clients`: lista clientes y señales de seguimiento, paginado con `offset`, `has_more` y `next_offset`.
- `get_client_overview`: resume la ficha básica (`profile`), check-ins, tendencias, alertas, eventos, programas y profesionales asignados.
- `get_athlete_profile`: ficha completa del atleta: contacto, datos base, umbrales con zonas, perfil IA y cuestionario de alta.
- `get_coach_profile`: cómo trabaja el entrenador del espacio: metodología, reglas maestras, criterios de revisión y tono.
- `get_athlete_goal`: consulta el objetivo actual, su plazo y los días restantes.
- `set_athlete_goal`: crea o actualiza el objetivo actual con categoría y periodo.
- `list_client_schedule`: consulta fuerza, cardio y eventos en un rango de fechas. La fuerza sale en su fecha programada real, con estado de completada y marca de reprogramada.
- `get_body_history`: pesajes diarios, media semanal calculada, medias declaradas y medidas corporales de check-ins.
- `get_strength_results`: series confirmadas y valores editados sin confirmar, cargas, repeticiones, RIR/RPE, notas, identificadores comparables y sesiones completadas. Por defecto agrupa las series por sesión y ejercicio (`format: "flat"` mantiene una fila por serie).
- `get_checkins`: formularios enviados completos, etiquetas de preguntas y respuesta de la revisión. `type` filtra por check-in periódico (`checkin`) o cuestionario de alta (`onboarding`).
- `get_cardio_results`: ejecución detallada, frecuencia cardiaca, RPE, desnivel, vueltas y actividades de Strava no enlazadas. Cada actividad trae `discipline` (`running`, `bicicleta`, `natacion` o `hibrido`); en bicicleta la intensidad es `speed_kmh` y `pace` es `null`.
- `get_current_nutrition`: macros vigentes, configuración de entreno/descanso como objeto y dieta completa con comidas, opciones, alimentos, cantidades, alternativas, totales y desviaciones.
- `get_diet_plan`: detalle completo de una dieta por ID, también archivada o borrador; devuelve `updated_at` para editar.
- `get_nutrition_calendar`: qué toca cada día entre dos fechas (máx. 62): objetivo, etiqueta y dieta, y si sale de un día planificado (`planned`) o del plan base (`base`).
- `plan_nutrition_days`: planifica días concretos sobre el plan base, con `days` (cada día su objetivo) o `generate` (de `start` a `end`, desde el plan base o un objetivo, con progresión `weekly` o `within_week` en kcal o en gramos por macro con `step_g`/`start_g`; `within_week` cuenta desde el primer día del bloque). `dry_run` calcula sin guardar; no toca días pasados; si pisa días ya planificados pide `replace_conflicts`.
- `clear_nutrition_days`: devuelve esas fechas al plan base.
- `get_nutrition_history`: historial paginado de cada cambio de nutrición. `timeline` mezcla macros, dietas y bloques del calendario con fechas, duración, motivo del cambio (`change_note`) y peso al empezar y al terminar; `macro_plans` y `diet_plans` dan el detalle.
- `search_foods`: catálogo de alimentos accesibles, macros por ración y peso por unidad.
- `preview_diet_plan`: calcula y ajusta una dieta por opciones sin guardarla.
- `create_macro_plan` / `update_macro_plan`: fija o edita los objetivos nutricionales (kcal y macros), simples o diferentes en entreno y descanso, con fecha de inicio y notas. Al crear uno, el anterior se cierra el día previo y queda en el historial; `change_note` guarda el motivo del cambio.
- `create_diet_plan` / `update_diet_plan`: crea o edita dietas por opciones, con ajuste a objetivos y conservación de identificadores. Al activar una nueva, la anterior se archiva; `change_note` guarda el motivo.
- `get_recovery_history`: sueño y pasos diarios junto con señales subjetivas de los check-ins.
- `list_client_events`: carreras, pruebas y objetivos, pasados o futuros. Los completados traen su resultado (`result_time`, `result_pace_per_km`, `result_position`, `result_notes`).
- `get_program_history`: lista de bloques con progreso temporal y de sesiones; con `program_id`, ejercicios, resultados y contexto de cambios de bloque.
- `schedule_cardio_session`: añade una sesión de cardio por pasos (o con un esqueleto, como una simulación Hyrox) o en texto libre, y devuelve lo que verá el atleta.
- `preview_cardio_session`: prepara la sesión sin guardar: vista del atleta, totales, avisos y plan editable.
- `get_cardio_session`: lee una sesión con su plan editable (pasos con sus ids), la vista del atleta y la versión para actualizarla.
- `update_cardio_session`: edita una sesión existente, mantiene su ID, conserva lo guardado de los pasos que siguen y no modifica los resultados reales.
- `list_exercise_catalog`: busca en el catálogo común de ejercicios de fuerza por nombre, grupo, bloque, material, nombre alternativo o nombre del espacio.
- `create_strength_program`: crea un programa de fuerza completo en una sola transacción, solo con ejercicios de la biblioteca; por defecto queda en borrador.
- `update_strength_program`: cambia nombre, semanas, fecha de inicio o estado (activar, archivar, volver a borrador) de un programa de fuerza.
- `update_strength_program_days`: reemplaza los días y ejercicios de un programa conservando los identificadores y los resultados.
- `get_strength_program_week` / `plan_strength_week`: una semana concreta del programa de fuerza (NXT-196). Lee la semana como la ve el atleta (plantilla y lo de esa semana) y la cambia sin tocar la plantilla: descarga de toda la semana (`deload`, con `is_deload` para el aviso «Semana de descarga»), nota de la semana y de cada día para el atleta, y series, reps, RIR y nota de ejercicios concretos solo esa semana. `dry_run` con el antes y el después. Ver «Planificar por semanas».
- `skip_strength_day_week` / `restore_strength_day_week`: quita un día del programa de fuerza solo en una semana (por `week` o por cualquier `date` de esa semana) y lo deshace. Ver «Días quitados por el coach».
- `save_review_draft`: guarda en borrador el resumen interno y el mensaje para el cliente de la revisión de un check-in.
- `create_coach_task`: añade una tarea de seguimiento.
- `list_coach_tasks` / `update_coach_task`: lista las tareas (por defecto, pendientes), las edita, aplaza, completa o reabre.
- `create_client_event` / `update_client_event`: crea y edita carreras, pruebas y otros eventos del cliente. Con `status: "completed"` aceptan el resultado: `result_time` («3:28:15»), `result_position` y `result_notes`. Volver a `planned` o `cancelled` borra el resultado (0.31.0, NXT-198).
- `get_coach_inbox`: check-ins por revisar, actividades de Strava sin enlazar y tareas pendientes de todos los clientes en una sola llamada.
- `get_season_plan`: temporada del cliente con fases, tipo de semana y, por semana y disciplina, objetivo, programado y realizado.
- `create_season_plan`: crea una temporada completa (volumen base, progresión por semana y fases) en una sola transacción; admite `dry_run`.
- `update_season_plan`: cambia nombre, notas, evento objetivo, estado, disciplinas, duración o fases.
- `update_season_weeks`: cambia objetivos, tipo y notas de varias semanas a la vez.
- `get_week_progress`: cómo va una semana del cliente (programado, hecho y objetivo de la temporada por disciplina, con los avisos de Planificación).

Prompts: `revision_semanal`, `preparar_bloque_siguiente`, `planificar_temporada` y `bandeja_del_dia`.

## Seguridad

- OAuth 2.1 con PKCE y consentimiento explícito.
- Una instancia MCP nueva por petición, compatible con Edge Functions sin estado.
- Ninguna herramienta usa la clave administrativa de Supabase.
- RLS delimita los datos al entrenador autenticado.
- Las escrituras comprueban la membresía y la pertenencia del cliente antes de insertar.
- El objetivo actual se consulta y actualiza bajo el token del coach; RLS limita cada fila a su espacio.
- Las herramientas declaran si son de solo lectura, idempotentes o modifican datos.
- Cada nueva consulta comprueba membresía activa y pertenencia del cliente antes de leer, además de usar RLS.
- Solo se aceptan tokens de usuario (`role = authenticated`) cuya sesión siga abierta: cada petición lo comprueba con `mcp_session_active()`. Al desconectar un asistente en Ajustes, Supabase cierra su sesión y el MCP lo rechaza en ese momento, sin esperar a que caduque el token.
- Registro de uso en `mcp_tool_calls`: herramienta, cuenta, asistente (cliente OAuth), espacio, cliente, registro tocado y resultado, también de los intentos rechazados. Solo identificadores, nunca los datos. Se escribe con `mcp_log_call()`, que toma la cuenta y el asistente del token. Cada cuenta ve su uso; dueño y administradores, el de su espacio. Se guarda 13 meses.

## Reglas para herramientas y MCP nuevos

- Solo token de usuario: nunca la clave de servicio ni `supabaseAdmin`.
- Toda herramienta pasa por `createToolRunner` (espacio, cliente y registro).
- Nada de SQL libre, listar tablas ni consultas genéricas.
- Las funciones `SECURITY DEFINER` comprueban `auth.uid()`, la membresía con su rol y que el cliente sea del espacio.
- Antes de desplegar, pruebas de acceso cruzado con otro espacio, un coach sin asignar, recepción y un atleta.
- A un asistente externo solo se le da la URL de este MCP: nunca claves de Supabase, tokens personales ni la cadena de conexión.

## Fidelidad de los datos

- La media semanal calculada usa solo pesajes diarios disponibles. La media que declaró el atleta en un check-in se devuelve aparte.
- La fecha exacta de una serie solo está disponible si se guardó `performed_at`; en los demás casos se devuelve `recorded_at` y la fecha prevista o programada. Una sesión reprogramada se enlaza por programa, día y semana solo si hay una coincidencia única.
- `execution_status` distingue `confirmed` (serie marcada completada), `logged` (registro explícito con fecha de realización o confirmación) y `recorded_unverified` (valor editado sin confirmar). Las series prescritas que no se editaron no aparecen en `results`. Una sesión marcada completa no confirma automáticamente sus series. `data_quality` cuenta por separado series confirmadas, valores no confirmados y sesiones completas sin series confirmadas.
- `exercise_id` identifica el ejercicio dentro del programa. `comparison_exercise_id` usa el identificador del catálogo cuando existe para comparar programas; si falta, solo es estable dentro del programa (`comparison_scope`).
- El progreso de programas separa semana natural actual, semanas naturales completas, semanas con una sesión marcada completa y semanas con series confirmadas (estas últimas solo en el detalle del bloque; `null` en la lista). `estimated_end_date` se calcula a partir del inicio y duración si no se guardó `effective_to`; `end_date_source` indica el origen.
- `get_program_history` acepta `as_of_date` para evaluar el progreso en una fecha concreta; si se omite, usa el día actual en la zona horaria del espacio de trabajo.
- Las sesiones previstas por la plantilla actual son una estimación; las sesiones pasadas sin confirmación no se presentan como omisiones verificadas. No existe estado de «omitida» ni semanas de descarga estructuradas: esos campos son `null`. Los cambios de bloque se infieren por el inicio del siguiente programa y los bloques de descarga solo se sugieren por su nombre.
- La recuperación diaria disponible contiene sueño, pasos y notas. Energía, estrés, hambre, rendimiento y molestias proceden de check-ins.
- Los eventos no tienen distancia estructurada; solo se extrae si aparece una cantidad explícita en su texto.
- Las consultas históricas admiten rangos acotados y paginación donde la respuesta puede ser larga.

## Contrato de cardio del MCP (0.28.0)

Desde la 0.28.0 el MCP guarda las sesiones de cardio **por pasos** (plan v2, `docs/cardio-builder/diseno.md` §3 y §8). La preparación, la lectura y la vista son las de la web: `src/lib/cardio/plan-write.js`, `plan-model.js`, `plan-presets.js`, `plan-context.ts` y `session-view.js`, importados por ruta relativa. Lo que el MCP enseña en `athlete_view` es exactamente lo que verá el atleta.

### Entrada

- **Modo.** `planning_mode: "quick"` es texto libre: `description` es el entrenamiento y `target_distance_km` / `target_duration_min` son los de la sesión; no admite pasos, bloques ni `target_pace`, y `planned_structure` queda `null`. Si llegan `sections`, `preset` o `blocks`, el modo es `structured` aunque no se diga.
- **Deporte y tipo.** `sport` (`run`, `bike`, `swim`, `hybrid`, `other`) y `session_type` (lista en la descripción de la herramienta). Se siguen aceptando `activity_type` y `training_type`, leídos con la taxonomía: «Hyrox», «umbral», «tirada larga» o «intervals» ya no acaban en `other`.
- **Indicaciones.** En el plan por pasos, `description` son las indicaciones para el atleta: se le muestran encima de los pasos y no deben repetirlos. No se rellena nunca con los pasos ni con las descripciones de los bloques unidas.
- **`sections`** (recomendado): bloques `warmup` (como mucho uno, el primero), `main` (uno o varios) y `cooldown` (como mucho uno, el último), con pasos y repeticiones en metros y segundos. El esquema es estricto y no recursivo: un bloque lleva pasos o repeticiones; una repetición, pasos o una repetición más (dos niveles como mucho); en EMOM y AMRAP solo pasos. `pace.min/max` y `time.min/max` admiten «m:ss».
  - Pasos: `active`, `recovery`, `rest` (parado, sin distancia), `station` (ejercicio con `exercise`, `load` y `height_m`; sus metros no suman a los km) y `other`.
  - Repeticiones: `rounds` (por defecto, con `interval_s` como «salida cada»), `emom` (`times` rondas cada `interval_s`; `interval_scope` `step` alterna un paso por ventana y `round` hace todos en la misma), `amrap` (`time_cap_s`) y `for_time`. En rondas, `skip_last_recovery` es `true` por defecto: cuatro repeticiones tienen tres recuperaciones.
- **`preset`**: `{ key, division?, category?, half? }` carga un esqueleto de `plan-presets.js` con las mismas cantidades y cargas que la web. Por ejemplo `{ key: "hyrox_simulation", division: "open", category: "women" }`. Mixto solo existe en Dobles. Las estaciones se enlazan con el catálogo común por nombre o alias (solo lectura); si no están, quedan por nombre con `catalog_id: null`.
- **`blocks`** (contrato antiguo): se sigue aceptando con sus mismas reglas (`distance_per_rep_m`, `recovery_seconds` por pausa, `recovery_type`, `recovery_after_last_rep`), se convierte a pasos y se guarda en v2. La `description` de cada bloque ya no es obligatoria ni se copia la etiqueta en ella.
- **Totales.** En el plan por pasos, `target_distance_km` (o `target_distance_m`) y `target_duration_min`, o `declared`, son el **total previsto**: solo cuentan si el cálculo de esa magnitud no es exacto. Si contradicen un total exacto (más de 2 m o 6 s), el guardado se rechaza con la diferencia; si se alejan más de un 15 % de un estimado, sale un aviso. No enviar a la vez metros y kilómetros.

### Qué se guarda

- `structure` y `planned_structure` con `mode: "structured"`, `version: 2`, `sport`, `sessionType`, `trainingType` (compatibilidad), `description`, `notes`, `declared` si lo hay, `sections` con ids estables, `estimate`, `context` y `blocks` (sombra v1 para lectores antiguos; no se lee si hay `version: 2`).
- `context`: zonas de pulso, ritmo y potencia del atleta y su ritmo suave, sacadas de `athlete_thresholds` con `buildCardioPlanContext`. Solo los tramos suaves (calentamiento, vuelta a la calma, recuperaciones, zona 1-2) se estiman con ese ritmo, y se ven con «≈». Un trabajo sin dato no se estima.
- `target_distance_km` y `target_duration_min`, cada uno por separado: el total exacto; si no, el previsto; si no, el estimado; y si el cálculo está incompleto, `null`. Una suma parcial nunca se guarda como total. `target_pace` queda `null`: el ritmo objetivo de una sesión antigua se lee como nota del bloque principal («Ritmo objetivo 6:00 /km») y así pasa a los pasos.
- `activity_type` y `training_type` salen de la taxonomía (`cardioStorageFields`).

### Edición

Leer primero `get_cardio_session(client_id, session_id)`. Devuelve `editable_plan` (solo claves de la entrada: `planning_mode`, `sport`, `session_type`, `description` ya sin resúmenes automáticos, `pool_length_m`, `declared` y `sections` con sus ids), `stored_version` (1 si la sesión guarda bloques antiguos o texto libre, 2 si guarda pasos) y `expected_updated_at`.

- `update_cardio_session` con `sections` sustituye todos los pasos. Los pasos y repeticiones que conservan su id mantienen lo guardado que el esquema no conoce (de la web o de versiones futuras); los que llegan sin id son nuevos y los que faltan se quitan. Las claves desconocidas de la sesión (`aiPlan`) se conservan siempre.
- `get` → `update(editable_plan)` sin cambios deja el mismo JSON guardado. Una sesión antigua pasa a v2 con la misma vista para el atleta.
- Cambiar solo el nombre, la fecha, las indicaciones o las notas conserva el plan tal cual, sin volver a prepararlo.
- Para pasar a texto libre: `planning_mode: "quick"` y `description`; se vacía `planned_structure`.
- Un cambio simultáneo rechaza el guardado. Los resultados reales, la finalización y los datos de Strava no se tocan.

### Salidas

- Las cuatro herramientas devuelven `athlete_view` (líneas de `cardioViewToLines`), `totals` (`metrics_text`, `main_set_text`, estado de cada total, `estimate` y los `target_*` que cuentan, nunca una suma parcial), `editable_plan` y `stored_version`. Las de vista previa, crear y editar añaden `warnings` (avisos suaves: distancias que no son múltiplo de la piscina, objetivos en texto sin cifras (salvo los suaves, como «trote suave»), totales que no se conocen, indicaciones que repiten los pasos, cargas de Hyrox).
- `preview_cardio_session` no guarda nada y devuelve `suggested_name` con un preset.
- `list_client_schedule`, `get_cardio_results` y `get_client_overview` leen con `CARDIO_PLAN_COLUMNS` y ya no devuelven `planned_structure` en crudo: traen `plan_summary` (bloque principal y totales, como en el calendario), `category` y, salvo el resumen del cliente, `plan` (como `editable_plan`). Sus `target_*` son los que cuentan, nunca una suma parcial. `get_cardio_results` cambia `planned_intervals` por `plan` y `plan_summary`.

### Orden de despliegue y vuelta atrás a 0.27.0

La 0.27.0 lee bien las sesiones v2 por la sombra, pero al editar el plan de una de ellas (`update_cardio_session` con `blocks` o con `planning_mode`) la rehace desde cero con la sombra y la guarda otra vez como v1, sin avisar. Se pierden `version`, `sections`, `context`, el largo de piscina y la «salida cada» de natación, los detalles de las estaciones, el EMOM, las repeticiones anidadas y `aiPlan`. Cambiar solo el nombre, la fecha o las notas no toca el plan.

- **Al desplegar:** el MCP 0.28.0 va justo después de la web, en la misma sesión y sin dejar pasar tiempo entre los dos. Desde que la web nueva está en producción, el entrenador ya crea sesiones v2, y la 0.27.0 las rebajaría a v1 si la IA editara su plan.
- **Si se vuelve a 0.27.0:** mientras dure, no se edita con la IA el plan de ninguna sesión por pasos (las creadas con el editor nuevo o con la 0.28.0). Si hace falta cambiarlas, se hace en la web. Volver la web atrás no arregla nada: las sesiones v2 ya guardadas siguen siéndolo.

`scripts/legacy/mcp-cardio-plan-0.27.js` es una copia de la versión antigua para comprobarlo en las pruebas.

Pruebas: `node --test scripts/cardio-*.test.mjs scripts/mcp-*.test.mjs` (incluye `cardio-plan-write`, `cardio-plan-presets` y `mcp-cardio-plan`), `npx -y deno@2.1.4 test --node-modules-dir=none --allow-env --allow-read supabase/functions/nexttrain-mcp/` y `npx -y deno@2.1.4 check --node-modules-dir=none supabase/functions/nexttrain-mcp/index.ts`. No requiere migraciones. Se despliega justo después de la web que ya lee el plan v2 (ver «Orden de despliegue» arriba).

## Nutrición (MCP 0.5.0)

### Lectura

`get_current_nutrition` mantiene `macro_target` y `active_diet_plan`, pero ahora incluye toda la estructura normalizada de la dieta. Si no existe estructura normalizada, lee el JSON legado y conserva las cantidades textuales originales. `macro_target.day_type_config` se convierte de texto JSON a `{ training, rest }`. Una configuración corrupta se señala en `warnings`.

Cada opción devuelve `totals`, `totals_complete` y `comparison` respecto al objetivo de la comida. Cada alimento indica `macro_source`: `food_catalog` cuando se calcula a partir de gramos y catálogo, `stored_snapshot` cuando solo hay macros guardados, o `unavailable` si no se puede calcular. No se inventan valores para texto libre. La energía del catálogo puede diferir de 4P+4HC+9G por fibra y redondeos.

Se elige **una opción por comida**. Las alternativas dentro de una opción no se suman al alimento principal. `days.<tipo>.selectable_totals_range` expresa los mínimos y máximos posibles por macro al elegir opciones; no es el total de comer todas las opciones ni garantiza que todos los extremos se consigan con la misma selección. `totals_complete=false` advierte de componentes no contabilizados.

`on_date` comprueba vigencia de macros y dieta. `app_active_diet_plan` muestra por separado la dieta que la app considera activa por estado, por si sus fechas no cubren la consulta. Para consultar una dieta histórica usa su ID con `get_diet_plan`. `day_type` opcional selecciona el objetivo de entreno o descanso, sin inferirlo por actividad.

### Macros

Los campos de objetivo son `protein_g`, `carbs_g`, `fat_g` y `kcal` opcional; las kcal omitidas se calculan como 4P+4HC+9G. Se rechaza una diferencia superior al mayor de 50 kcal o el 5%. Ejemplo de creación:

```json
{
  "client_id": "UUID_DEL_CLIENTE",
  "name": "Bloque de recomposición",
  "effective_from": "2026-10-12",
  "day_type_config": {
    "training": { "protein_g": 160, "carbs_g": 300, "fat_g": 60 },
    "rest": { "protein_g": 160, "carbs_g": 200, "fat_g": 60 }
  }
}
```

Para un plan simple se usa `target` en lugar de `day_type_config`. Crear un plan cierra los planes anteriores que se solapen el día previo al nuevo inicio, conservando el histórico. Un plan con la misma fecha de inicio o un plan futuro solapado debe editarse o cambiarse de fecha. La edición usa `plan_id` y conserva los campos omitidos; para editar un plan con tipos de día se envían ambos tipos en `day_type_config`. Los cambios concurrentes se comprueban antes de guardar.

### Dietas por opciones

1. Buscar IDs de alimentos con `search_foods`.
2. Construir `meals`: cada comida lleva `name`, `day_type` (`default`, `training`, `rest` o día semanal), `target` opcional y una o varias `options`.
3. Cada opción lleva `name` e `items`. Para un alimento calculable se indica `food_id` y `quantity_g`, o cantidad en unidades con peso conocido. `locked=true` impide ajustar su cantidad. Los textos libres usan `name` y notas y quedan sin macros calculables.
4. Enviar `daily_targets` por tipo de día permite repartir sus macros entre comidas, respetando las proporciones propuestas. `adjust_to_targets=true` (por defecto) ajusta cantidades con el mismo motor de la app. `strict_targets=true` rechaza opciones fuera de tolerancia, sin objetivo o con macros incompletos; por defecto devuelve advertencias para permitir dietas con notas o alimentos libres.
5. Usar `preview_diet_plan` para revisar cantidades y desviaciones; luego `create_diet_plan` guarda en `draft` por defecto. `status="active"` archiva la dieta activa anterior dentro de la misma transacción. Una dieta con inicio futuro debe ser borrador.

Ejemplo de estructura, sustituyendo IDs por resultados reales del catálogo:

```json
{
  "client_id": "UUID_DEL_CLIENTE",
  "name": "Dieta con opciones",
  "effective_from": "2026-10-12",
  "status": "draft",
  "daily_targets": {
    "training": { "protein_g": 160, "carbs_g": 300, "fat_g": 60 },
    "rest": { "protein_g": 160, "carbs_g": 200, "fat_g": 60 }
  },
  "meals": [
    {
      "name": "Comida", "day_type": "training",
      "options": [
        { "name": "Arroz con pollo", "items": [
          { "food_id": "UUID_ARROZ", "quantity_g": 100 },
          { "food_id": "UUID_POLLO", "quantity_g": 150 },
          { "food_id": "UUID_ACEITE", "quantity_g": 10 }
        ] },
        { "name": "Pasta con pollo", "items": [
          { "food_id": "UUID_PASTA", "quantity_g": 110 },
          { "food_id": "UUID_POLLO", "quantity_g": 150 },
          { "food_id": "UUID_ACEITE", "quantity_g": 10 }
        ] }
      ]
    },
    {
      "name": "Comida", "day_type": "rest",
      "options": [
        { "name": "Arroz con pollo", "items": [
          { "food_id": "UUID_ARROZ", "quantity_g": 80 },
          { "food_id": "UUID_POLLO", "quantity_g": 150 },
          { "food_id": "UUID_ACEITE", "quantity_g": 10 }
        ] }
      ]
    }
  ]
}
```

El ejemplo muestra el contrato; para repartir un día completo hay que añadir todas sus comidas. El ajuste tiene límites de cantidades y no garantiza que cualquier combinación de alimentos alcance cualquier objetivo: se informa de la desviación real.

Las alternativas de un alimento comparten `alternative_group` y exactamente una tiene `is_alternative=false`. Las demás usan `is_alternative=true` y `equivalence_basis` opcional (`kcal`, `protein`, `carbs`, `fat`). El motor calcula gramos equivalentes; no presupone igualdad de todos los macros.

Para editar, leer `get_diet_plan` y enviar `plan_id` y `expected_updated_at` exacto. Los campos de cabecera omitidos se conservan. Si se envía `meals`, reemplaza la estructura completa: conservar los IDs existentes de comida, opción y alimento; los nuevos no llevan ID. También se conservan IDs por posición si se omiten. Reordenar comidas/opciones exige sus IDs. No se pueden eliminar comidas u opciones con registros del atleta; crear un plan nuevo conserva ese historial. Una edición obsoleta se rechaza antes de tocar los datos.

La dieta por opciones y el plan de macros son registros independientes: `daily_targets` ajusta las comidas, pero no crea ni modifica `macro_plans`. Para cambiar ambos se utilizan sus respectivas herramientas.

### Guardado y acceso

La función `save_nexttrain_nutrition_plan` guarda cabecera y estructura en una transacción, con `SECURITY INVOKER`, RLS y comprobación explícita de membresía owner/coach y pertenencia del cliente. `anon` no tiene permiso de ejecución. Un error revierte también cualquier archivo/cierre de planes anteriores. Las macros de alimentos se vuelven a calcular desde el catálogo en la base de datos.

Verificación: `node --test scripts/mcp-nutrition.test.mjs scripts/diet-macros.test.mjs`, `deno check supabase/functions/nexttrain-mcp/index.ts`, `deno test supabase/functions/nexttrain-mcp/nutrition.test.ts`. La prueba SQL `supabase/tests/mcp_nutrition_atomic_save.sql` utiliza un cliente temporal con rol `authenticated` y termina con `ROLLBACK` explícito.

## Fuerza y cartera (MCP 0.6.1)

- `create_strength_program` llama a `create_nexttrain_strength_program`, que crea programa, días y ejercicios en una transacción con `SECURITY INVOKER`, RLS y comprobación de membresía y cliente. Cualquier error revierte todo; ya no se intenta borrar a posteriori. También crea las columnas por defecto de la app (`training_columns`). Con `status="active"` archiva antes el programa activo anterior del cliente, igual que la app y como exige el índice `unique_active_program_per_client`, y devuelve `archived_program_ids`; un programa activo no puede empezar en el futuro.
- `list_clients` obtiene el último check-in enviado de cada cliente con `nexttrain_latest_checkins` (`DISTINCT ON`), en lugar de un límite global que podía marcar como `sin_checkin` a clientes con check-ins antiguos. Si la consulta falla, la herramienta devuelve error en vez de omitir los check-ins.
- La migración añade el índice `idx_checkins_coach_client_submitted_at` para esa consulta.
- Todas las fechas de entrada se validan como fechas reales (`2026-02-31` se rechaza).

Despliegue: aplicar la migración `20261015140000_mcp_strength_program_atomic_save.sql` antes de desplegar la función. Verificación: `supabase/tests/mcp_strength_program_atomic_save.sql` (8 verificaciones; termina con `ROLLBACK`).

## Respuestas compactas y código común (MCP 0.7.0)

- Todas las herramientas devuelven el JSON en una sola línea, sin sangría, para gastar menos tokens. El contenido y los nombres de campo no cambian.
- `list_clients` acepta `offset` (por defecto 0) y devuelve `has_more` y `next_offset`, como el resto de listas. El orden es `full_name` y después `id`, para que las páginas no se solapen con nombres repetidos. Los últimos check-ins se consultan solo para los clientes de la página.
- `shared.ts` reúne lo que antes estaba copiado en `index.ts`, `history.ts`, `nutrition.ts` y `cardio.ts`: validación de fechas, `day`/`addDays`, `rows`, `allRows`, `inBatches`, `jsonResult`, `toolError`, `audit`, `resolveCoach`, `requireClient` y las anotaciones de lectura y escritura.
- `createToolRunner` es el envoltorio común de las herramientas con espacio de entrenador: resuelve el `coach_id`, comprueba el cliente si se indica, registra la auditoría (`record_id` o `result_count` cuando aplica) y convierte los errores en `toolError` con el mismo mensaje que antes. Las validaciones previas, como el orden de fechas en `set_athlete_goal` o `list_client_schedule`, siguen respondiendo antes de consultar la base de datos y sin auditoría.
- Los módulos de historial, nutrición y cardio aceptan sustitutos de `resolveCoach`, `requireClient`, `jsonResult`, `toolError` y `audit` para las pruebas; por defecto usan los de `shared.ts`.
- Nutrición mantiene sus mensajes de error y su paginación de 500 filas (hasta 10 500 por consulta).
- Una fecha con formato incorrecto muestra ahora en todas las herramientas el mismo aviso: «Usa el formato YYYY-MM-DD».

Verificación: `node --test scripts/mcp-strength-progress.test.mjs scripts/mcp-nutrition.test.mjs scripts/mcp-cardio-plan.test.mjs`, `deno check supabase/functions/nexttrain-mcp/index.ts`, `deno test supabase/functions/nexttrain-mcp/nutrition.test.ts supabase/functions/nexttrain-mcp/cardio.test.ts`. No requiere migraciones.

## Planificación real y zona horaria (MCP 0.8.0)

### Fuerza en `list_client_schedule`

La fuerza sigue la misma lógica que el calendario de la app (`getWeeklySchedule` en la planificación del coach y `getClientWeeklySchedule` en la del atleta):

- Cada fila de `scheduled_strength_sessions` del cliente aparece en su `scheduled_date`, con su `is_completed`. La app guarda ahí la finalización: al marcar la sesión o al registrar un ejercicio (`markStrengthSessionCompleted` / `autoMarkStrengthDayComplete`). Mover una sesión en el calendario cambia la fecha de esa fila; mover un día de plantilla crea la fila.
- Cuentan también las filas de programas archivados, igual que en la app. `program_status` indica el estado del programa.
- El programa activo (el más reciente con días de la semana asignados) completa los días que no tienen fila: `weeks` semanas (4 si falta) desde el lunes de la semana de `effective_from`, por `default_weekday`. Igual que en la app, no se usa `effective_to` y la primera semana incluye los días anteriores al inicio dentro de esa semana.
- Un día de plantilla se oculta cuando, en la misma semana de lunes a domingo, existe una fila del mismo día del programa. Por eso una sesión reprogramada solo aparece en su fecha nueva. Para aplicar esta regla se leen siempre las semanas completas que cubren el rango, aunque este empiece o acabe a mitad de semana.

Campos nuevos en los elementos `kind: "strength"` (se mantienen `date`, `program_id`, `program_name`, `week`, `day_id`, `day_name` y `exercises`):

- `source`: `scheduled_session` (fila guardada) o `program_template` (día previsto por la plantilla, sin fila).
- `session_id`: ID de la fila, o `null` en los días de plantilla.
- `is_completed`: `true` solo si la fila está marcada como completada. Los días de plantilla siempre son `false`; que no esté marcada no demuestra que se omitiera.
- `rescheduled` y `original_date`: si la fila cae en otra fecha que el mismo día de la plantilla en esa semana, `rescheduled=true` y `original_date` es la fecha de la plantilla. La base de datos no guarda la fecha original: se deduce de la plantilla de la semana, como hace la app al mostrar «Ajustada». Si una sesión se mueve a otra semana, la app y el MCP la comparan con la plantilla de la semana de destino, y en la semana de origen vuelve a aparecer el día de plantilla.
- `extra_session`: `true` si la fila no sustituye a ningún día de la plantilla en esa semana (sesión añadida, duplicada o de otro programa). En la app se muestra como «Manual».
- `program_status`: estado del programa de la fila.
- `week` de una fila se calcula con el programa de esa fila y es `null` fuera de sus semanas. Los ejercicios se ordenan por `order_index`.

Todas las consultas filtran por `coach_id` y `client_id` además de RLS. Los programas de las filas que no son el activo se leen con el mismo filtro.

### «Hoy» en la zona del espacio de trabajo

- `resolveCoach` lee `coaches.timezone` en la misma consulta de la membresía (`coaches(timezone)`), sin consultas extra. Si falta o no es una zona IANA válida, se usa `Europe/Madrid`, como en la app (`src/data/billing.ts`).
- `createToolRunner` calcula una vez por petición `timeZone` y `today` con `todayIn(timeZone)` (`Intl.DateTimeFormat('en-CA', { timeZone })`) y los pasa a cada herramienta.
- Usan ese día: `checkin_atrasado` en `list_clients` y en `get_client_overview`, `days_until_end` y `deadline_status` del objetivo, la ventana de cardio y los próximos eventos del resumen, los rangos por defecto del historial (`get_body_history`, `get_recovery_history`, `list_client_events`, `get_strength_results`, `get_cardio_results`), `as_of_date` por defecto en `get_program_history` y `on_date` por defecto en `get_current_nutrition`.
- `list_clients` y `get_client_overview` devuelven `today` para que se vea qué día se usó.
- No cambian: las fechas que ya son días (`scheduled_date`, `event_date`…), ni las marcas de tiempo `updated_at`. Las fechas de envío de check-ins (`submitted_at`) y sus filtros por rango siguen en UTC.
- Las funciones SQL `create_nexttrain_strength_program` y `save_nexttrain_nutrition_plan` usan también el día del espacio desde la migración `20261016180000` (ver ««Hoy» en SQL»).

### Código y pruebas

- `list_clients` pasa a `clients.ts` y `list_client_schedule` a `schedule.ts`. Aceptan los sustitutos de pruebas de `ToolHelpers`, que ahora incluye `now` opcional para fijar el reloj.
- `buildStrengthSchedule` es la función pura que resuelve la fuerza; `clientAttentionFlags` calcula las señales de cada cliente.

Verificación: `npx -y deno@2.1.4 check --node-modules-dir=none supabase/functions/nexttrain-mcp/index.ts`, `npx -y deno@2.1.4 test --node-modules-dir=none --allow-env --allow-read supabase/functions/nexttrain-mcp/` (incluye `schedule.test.ts` y `timezone.test.ts`) y `node --test scripts/mcp-*.test.mjs`. No requiere migraciones.

## Respuestas estructuradas y resultados agrupados (MCP 0.9.0)

### JSON compacto

Las respuestas ya se devolvían en una sola línea desde la 0.7.0 (`jsonResult` en `shared.ts`); no ha hecho falta cambiarlo.

### `structuredContent` y `outputSchema` (MCP 2025-06-18)

- Cada respuesta correcta incluye `structuredContent` con los mismos datos que el texto JSON. El texto se mantiene, como recomienda la especificación, para los clientes que no leen `structuredContent`. Ambos se generan a partir de la misma serialización, así que coinciden exactamente.
- Todas las herramientas declaran `outputSchema` (`output-schemas.ts`). Se añade en `index.ts` con `withOutputSchemas(new McpServer(...))`, sin tocar cada registro. Un esquema explícito en el registro tiene prioridad.
- El SDK valida `structuredContent` contra el esquema y, si no encaja, convierte la respuesta en error. Por eso los esquemas solo fijan las claves de primer nivel y sus tipos, y los objetos anidados admiten campos extra (`z.looseObject`). Los errores (`isError`) no se validan.
- Contrapartida: un cliente que entregue al modelo tanto el texto como `structuredContent` enviaría los datos dos veces. Los clientes habituales usan uno u otro.

### Resultados de fuerza agrupados

`get_strength_results` y el detalle de `get_program_history` (con `program_id`) aceptan `format`:

- `grouped` (por defecto): `workouts`, con una entrada por sesión (`program_id`, `program_name`, `day_id`, `day_name`, `week_index`, `scheduled_date`, `scheduled_date_source`, `session_id`, `session_completed`). Cada sesión tiene `exercises` (`exercise_id`, `exercise`, `catalog_exercise_id`, `comparison_exercise_id`, `comparison_scope`) y cada ejercicio tiene `sets` con lo propio de la serie (`id`, `source`, `execution_status`, `set_number`, `weight_kg`, `reps`, `rir`, `rpe`, `completed`, `performed_at`, `recorded_at`, `notes`, `note_source`). En las series se omiten los campos nulos y `set_index`. `result_count` cuenta las series de la página.
- `flat`: `results`, una fila por serie con todos los campos, como hasta la 0.8.0.
- **Cambio de formato:** por defecto ya no se devuelve `results`, sino `workouts`. Para el formato anterior hay que enviar `format: "flat"`.
- La paginación (`limit`/`offset`, `result_limit`/`result_offset`) sigue contando series. Una sesión partida entre dos páginas aparece en ambas con sus series de cada página.
- En una página típica de 200 series (10 sesiones × 5 ejercicios × 4 series), el JSON agrupado ocupa un 34 % del plano (prueba en `strength-results.test.ts`).

Verificación: `npx -y deno@2.1.4 check --node-modules-dir=none supabase/functions/nexttrain-mcp/index.ts`, `npx -y deno@2.1.4 test --node-modules-dir=none --allow-env --allow-read supabase/functions/nexttrain-mcp/` y `node --test scripts/mcp-*.test.mjs`. `sdk.test.ts` usa el SDK real (`createMcpHandler`) para comprobar que `tools/list` publica los esquemas y que `tools/call` devuelve `structuredContent`. Las pruebas de cardio, nutrición, planificación, clientes e historial validan sus respuestas contra los esquemas. No requiere migraciones.

## Agenda, eventos, bandeja y prompts (MCP 0.10.0)

### Tareas del entrenador

- `list_coach_tasks`: filtra por `status` (`pending` por defecto, `completed` o `all`), `client_id` y fechas. Paginada con `has_more` y `next_offset`. Devuelve `client_name`, `overdue` (pendiente con fecha anterior a hoy, en la zona del espacio) y `updated_at`.
- `update_coach_task`: edita título, descripción, fecha (también para aplazar), prioridad y cliente (`null` lo desvincula). `status: "completed"` rellena `completed_at`, igual que la app; `status: "pending"` la reabre y lo vacía.
- Mismo mecanismo de concurrencia que cardio y nutrición: hay que enviar `expected_updated_at` (el `updated_at` leído) y la escritura se filtra por ese valor. Si la tarea cambió entretanto, no se guarda nada.
- No se borran tareas desde el MCP.

### Eventos del cliente

- `create_client_event`: mismos valores que la app. `event_type` puede ser `race` (por defecto), `test`, `camp` u `other`; `status`, `planned` (por defecto), `completed` o `cancelled`; `priority`, `a`, `b` (por defecto) o `c`. Los textos vacíos se guardan como `null`.
- `update_client_event`: edición parcial con `expected_updated_at`. `list_client_events` devuelve ahora `updated_at`. Para anular un evento se usa `status: "cancelled"`; el MCP no borra eventos.

### Bandeja del entrenador

`get_coach_inbox` reúne, solo de clientes activos (como el panel de la app):

- `checkins_to_review`: check-ins enviados que siguen en `reviewed` (la app los pasa a `archived` al aprobar), sin revisión aprobada, del más antiguo al más reciente. Incluye señales breves, `review_status`, `ai_status` y `has_draft_message`.
- `unlinked_strava_activities`: actividades no borradas sin `cardio_session_id` ni `matched_planned_session_id` de los últimos `strava_days` días (21 por defecto, como la app). `feedback_status=pending` indica que el atleta aún no las ha revisado.
- `pending_tasks`: tareas pendientes de hoy o vencidas, con `overdue`. Incluye las tareas sin cliente.
- Cada sección devuelve como mucho `limit` elementos (30 por defecto) y `has_more`. Son cuatro consultas en total y una más para los nombres, independientemente del número de clientes.

### Prompts MCP

Guían al modelo sobre qué herramientas usar y en qué orden; no modifican datos por sí mismos y piden confirmación antes de guardar.

- `revision_semanal` (`cliente`, `checkin_id` opcional): check-in, resumen del cliente, peso, recuperación, fuerza, cardio, planificación y nutrición. Termina con un resumen interno y un borrador de mensaje para el cliente.
- `preparar_bloque_siguiente` (`cliente`, `semanas` opcional): historial de programas, resultados agrupados, objetivo, eventos y check-ins recientes. Propone el bloque y lo crea en borrador tras la confirmación.
- `bandeja_del_dia`: `get_coach_inbox` ordenado por prioridad.
- `cliente` admite nombre o ID; si es un nombre, se busca con `list_clients`.

Verificación: `agenda.test.ts` (tareas, eventos, bandeja y prompts) y `sdk.test.ts` (`prompts/list` y `prompts/get` con el SDK real), además del resto de pruebas de Deno y node. No requiere migraciones: las tablas `coach_tasks` y `client_events` ya permiten a los miembros activos del espacio leer y escribir (`sql/create_coach_tasks.sql`, `sql/create_client_events.sql`).

## Revisiones en borrador y estado de los programas (MCP 0.11.0)

Migración `20261016120000_mcp_review_draft_and_program_update.sql`: aplicada en producción el 16/10/2026 (registrada como `20261016140407`).

### `save_review_draft`

- Guarda `summary` (resumen interno) y `message_to_client` (borrador del mensaje) de la revisión de un check-in enviado. Si no existe revisión, la crea en borrador con `ai_status='pending'`, igual que la app al recibir el formulario.
- Solo trabaja con revisiones en `draft`. Aprobar, enviar al cliente, notificar y archivar el check-in siguen siendo exclusivos de la app. Una revisión aprobada se rechaza.
- Concurrencia: no hay `updated_at` fiable en `reviews`, así que hay que enviar `expected_summary` y `expected_message_to_client` con los valores actuales devueltos por `get_checkins` (`null` si no hay revisión). Si alguno no coincide, no se guarda nada.
- Omitir un campo lo conserva; `null` o texto vacío lo vacía. Cada texto admite hasta 10 000 caracteres.
- Permisos: `save_nexttrain_review_draft` es `SECURITY INVOKER` con `search_path` vacío. RLS se aplica con la política `reviews_rw_member` (`is_coach_member`: miembro activo owner/coach). Además comprueba con `auth.uid()` la membresía, que el cliente pertenece al espacio y que el check-in es de ese cliente y está enviado. Solo modifica esas dos columnas. `anon` no tiene permiso de ejecución.

### `update_strength_program`

- Cambia `name`, `weeks`, `effective_from` y `status` (`draft`, `active`, `archived`) con `expected_updated_at`. `get_program_history` devuelve ahora `updated_at` de cada programa.
- Activar archiva antes el programa activo del cliente en la misma transacción, como la creación. Si no se indica fecha, el programa empieza hoy (en la zona del espacio), como `activateTrainingProgramAction`. Un programa activo no puede empezar en el futuro.
- Cambiar la fecha de inicio o las semanas recalcula `effective_to` y borra las sesiones programadas **no completadas** de ese programa, como hace la app al regenerar el calendario (`generateProgramSchedule`). La plantilla las sustituye en el calendario. La respuesta devuelve `removed_scheduled_sessions`. Las sesiones completadas se conservan.
- `update_nexttrain_strength_program` es `SECURITY INVOKER`, con RLS y comprobación de membresía y cliente.
- No edita días ni ejercicios: para eso está `update_strength_program_days`.

### Prompts

`revision_semanal` termina guardando el texto confirmado con `save_review_draft`. `preparar_bloque_siguiente` usa `update_strength_program` para activar o archivar.

Verificación:
- `coach-writes.test.ts`: parámetros, versiones, errores propios y ocultos, y «hoy» en la zona del espacio.
- `supabase/tests/mcp_review_draft_and_program_update.sql`: 9 verificaciones; termina con `ROLLBACK`.
- La prueba SQL pasa en producción (9/9, con las políticas RLS reales; los datos de prueba se descartan con `ROLLBACK`) y en PGlite.

## Edición de días y ejercicios (MCP 0.12.0)

Migración `20261016150000_mcp_strength_program_days_update.sql`: aplicada en producción el 16/10/2026 (registrada como `20261016140504`). Producción tiene la biblioteca de ejercicios, así que la edición la exige (`catalog_enforced: true`).

`update_strength_program_days` llama a `update_nexttrain_strength_program_days` (`SECURITY INVOKER`, RLS y comprobación de membresía y cliente). Reemplaza la estructura completa en una transacción:

- Leer antes `get_program_history` con `program_id`. Devuelve los días con sus ejercicios e IDs y el `updated_at` del programa, que se envía en `expected_updated_at`.
- `days` es la estructura entera, de 1 a 7 días con 1 a 30 ejercicios cada uno. El orden del array define `order_index`.
- Un día o ejercicio **con `id`** se actualiza y conserva su identificador, así que sus series, registros, celdas y sesiones siguen enlazados. Un ejercicio puede cambiar de día enviándolo con su `id` dentro de otro día; sus celdas de prescripción lo acompañan.
- **Sin `id`** se crea.
- Los días y ejercicios que **no se envían se eliminan**, con sus series de prescripción y celdas, como `deleteExerciseAction`.
- En un ejercicio existente, omitir `sets`, `reps`, `rir`, `rest_seconds` o `notes` conserva el valor y `null` lo vacía. Cambiar `name` o `catalog_exercise_id` lo convierte en otro ejercicio.
- Nunca se pierden resultados. No se guarda nada si se quita:
  - un ejercicio con una serie completada, una serie editada con valores o un registro en `training_exercise_logs`;
  - un día con sesiones completadas o con registros que apunten a él.
  - El error dice cuáles son.
- Cambiar el día de la semana de un día existente borra sus sesiones programadas no completadas, que quedaban en el día anterior; la plantilla las sustituye. Quitar un día borra también las suyas. La respuesta devuelve `removed_scheduled_sessions`, `removed_day_count` y `removed_exercise_count`.
- **Biblioteca de ejercicios:** si la base tiene `public.resolve_catalog_exercise` (migración de la rama `feature/mcp-exercise-catalog`), los ejercicios nuevos o con nombre o `catalog_exercise_id` cambiado deben estar en la biblioteca. Se guardan con el nombre, el enlace y el grupo muscular del catálogo, igual que al crear con esa rama, y si alguno falta el error los lista.
- Sin esa función se aceptan nombres libres y `muscle_group` (por defecto `otros`). Los ejercicios que no cambian no se vuelven a resolver, para no bloquear programas anteriores a la biblioteca. `catalog_enforced` indica qué modo se usó.

Verificación:
- `coach-writes.test.ts`: estructura enviada, validaciones y errores.
- `supabase/tests/mcp_strength_program_days_update.sql`: 8 verificaciones, válida con y sin biblioteca; termina con `ROLLBACK`.
- La prueba SQL pasa en producción en modo biblioteca (8/8) y en PGlite en los dos modos.

## «Hoy» en SQL (migración 20261016180000)

Migración `20261016180000_mcp_coach_today_in_sql.sql`: aplicada en producción el 16/10/2026 (registrada como `20261016140526`), después de la de la biblioteca. No hace falta redesplegar la función por ella.

- `public.nexttrain_coach_today(coach_id)` devuelve el día actual en `coaches.timezone`. Sin zona o con una zona desconocida usa `Europe/Madrid`, igual que la app y `todayIn` en el MCP. Es `SECURITY INVOKER`, sin permiso para `anon`.
- `create_nexttrain_strength_program` y `save_nexttrain_nutrition_plan` lo usan en lugar de `current_date` (UTC):
  - para rechazar un programa o una dieta activos con inicio futuro;
  - para la fecha de cierre (`effective_to`) de la dieta activa que se archiva al activar otra.
  - Antes, entre las 00:00 y las 02:00 en España, se rechazaba una fecha de inicio de hoy.
- La migración **parchea la definición instalada** (`pg_get_functiondef` + `replace`), igual que `20261012143804_mcp_nutrition_macro_concurrency_fix.sql`, en lugar de copiar las funciones enteras:
  - Sirve con la versión de `create_nexttrain_strength_program` de esta rama y con la de la biblioteca de ejercicios (`20261016090000`, rama `feature/mcp-exercise-catalog`) si ya está aplicada.
  - Falla sin cambiar nada si el texto esperado no aparece exactamente una vez, y es idempotente.
  - **Si la migración de la biblioteca se aplica después de esta**, vuelve a escribir `current_date` en `create_nexttrain_strength_program`. En ese caso hay que repetir esta migración, que solo parchea lo que falte, o que esa rama use `nexttrain_coach_today`.
- `update_nexttrain_strength_program` ya recibía el día del espacio desde el MCP (`today`), y `update_nexttrain_strength_program_days` y `save_nexttrain_review_draft` no dependen de la fecha.

Verificación: `supabase/tests/mcp_coach_today_in_sql.sql` (6 verificaciones, con y sin biblioteca; termina con `ROLLBACK`). Usa un espacio en `Pacific/Kiritimati` (UTC+14) para crear un programa activo que empieza «hoy» cuando en UTC aún es el día anterior. Se ha ejecutado en PGlite (Postgres 16) con un esquema mínimo, con las migraciones de nutrición, de la #12 y, en un segundo modo, la de la biblioteca. Sin el parche, la prueba falla. En producción pasa 6/6; se ejecutó con UTC en día 16 y Kiritimati en día 17.

## Biblioteca de ejercicios (MCP 0.13.0)

- `create_strength_program` solo admite ejercicios de `exercise_catalog`. `create_nexttrain_strength_program` resuelve cada uno por `catalog_exercise_id`, por nombre exacto (sin distinguir mayúsculas, tildes ni espacios) o por un alias histórico de `exercise_catalog_aliases`, y guarda el nombre, el `catalog_exercise_id` y el grupo muscular del catálogo. Si alguno no existe no se crea nada y el error lista los nombres pendientes.
- El campo `muscle_group` ya no forma parte de la entrada: lo define el ejercicio de la biblioteca.
- `list_exercise_catalog` devuelve `id`, `name`, `primary_group`, `block`, `laterality`, `equipment`, `metrics`, `in_library` y `workspace_name`, con filtros `search`, `block` y `primary_group`.
- La migración añade `exercise_name_key`, `catalog_group_muscle_group` y `resolve_catalog_exercise` (`SECURITY INVOKER`, solo `authenticated`).

- `update_strength_program_days` usa la misma resolución: con la biblioteca instalada, los ejercicios nuevos o cambiados deben estar en ella y su `muscle_group` se ignora.
- `preparar_bloque_siguiente` pide buscar los ejercicios con `list_exercise_catalog` antes de crear el bloque.

Migraciones: `20261015140000_mcp_strength_program_atomic_save.sql` y `20261016090000_mcp_strength_program_exercise_catalog.sql`, aplicadas en producción como `20261015210310` y `20261015210318`. La de «hoy» en SQL (`20261016180000`) se aplicó después y ya parchea la versión con biblioteca. Verificación: `supabase/tests/mcp_strength_program_atomic_save.sql` (11 verificaciones; termina con `ROLLBACK`), que pasa en producción.

## Ajustes requeridos en Supabase

1. Activar Authentication > OAuth Server.
2. Configurar Authorization path como `/oauth/consent`.
3. Activar dynamic client registration.
4. Mantener Site URL en `https://nexttrain.ascenttech.cloud`.
5. Desplegar `nexttrain-mcp` con la verificación JWT del gateway desactivada. La función valida OAuth dentro de `withSupabase({ auth: 'user' })`; esto permite que el descubrimiento OAuth sin sesión responda correctamente.

## Disciplina y velocidad en cardio (0.14.0)

- `get_cardio_results` añade `discipline` a cada actividad usando `src/lib/cardio/discipline.js`, el mismo módulo que la web: busca bici, natación o híbrido en `activity_type`, `training_type` y el tipo de Strava («Ride», «MountainBikeRide», «VirtualRide»…). Antes una salida en bici podía leerse como carrera con un ritmo de «2:34/km».
- En bicicleta devuelve `speed_kmh` (calculada con distancia y tiempo, o con el ritmo de Strava si faltan) y deja `pace` y `pace_seconds_per_km` a `null`, aunque la sesión tuviera guardado un ritmo antiguo.
- Optimización: el enlace sesión–Strava por `provider_activity_id` usa un mapa en vez de una búsqueda lineal, y las vueltas y parciales se resumen solo para la página devuelta.
- Pruebas: `deno test supabase/functions/nexttrain-mcp/cardio-results.test.ts` y `node --test scripts/cardio-discipline.test.mjs`. No requiere migraciones.

## Plan de temporada (MCP 0.15.0)

El MCP lee y escribe la misma temporada que la pestaña Temporada de la app (`season_plans`, `season_weeks`, `season_week_targets`, `season_phases`).

- **Magnitudes:** la fuerza se mide en sesiones; el resto en minutos (`primary_unit` `time`) o km (`distance`). Los objetivos se envían como números en esa magnitud: `{ run: 180, strength: 2 }`. En las ediciones, omitir una disciplina la conserva y `null` borra su objetivo.
- **`get_season_plan`:** por defecto, la temporada activa (o `season_id`, también archivadas y borradores). Programado y realizado se calculan con `src/lib/season/volume.js` y `buildStrengthSchedule`, igual que la web: las importaciones de Strava sin plan no cuentan como programadas, una actividad de Strava enlazada a una sesión hecha no se suma dos veces y las actividades borradas se ignoran. Devuelve totales por disciplina (`target_total`, `target_to_date`, `planned_total`, `done_to_date`), la semana actual y las fases con `from_week`/`to_week`. Sin temporada activa, `season` es `null` y se devuelven el historial y los próximos eventos. `include_volume: false` devuelve solo objetivos.
- **`create_season_plan`:** semanas desde un lunes (si no lo es, el error indica el lunes de esa semana), volumen base para todas, `week_changes` por número de semana o lunes (progresión, descarga, test, competición, notas) y `phases` por rango de semanas. Las fases no pueden solaparse ni salirse de la temporada. Por defecto queda activa; si ya hay una activa falla salvo `replace_active`, que la archiva en la misma transacción. `status: draft` la guarda sin mostrarla en la app.
- **`update_season_plan`:** `expected_updated_at` obligatorio. Quitar una disciplina borra sus objetivos; alargar añade semanas de carga al final; acortar borra las últimas semanas con sus objetivos y exige reenviar `phases` si alguna fase queda fuera. `phases` sustituye todas las fases (`[]` las quita). Activar una temporada con otra activa exige `replace_active`.
- **`update_season_weeks`:** cambios de varias semanas en una sola transacción, con `expected_updated_at`.
- **`dry_run`:** las tres escrituras lo admiten. `create_season_plan` devuelve la temporada completa con la misma forma que `get_season_plan`; `update_season_weeks`, las semanas cambiadas antes y después; `update_season_plan`, los cambios y sus efectos (semanas y objetivos que se borrarían, nueva fecha final).
- **Prompt `planificar_temporada`:** reúne objetivo, eventos y volumen real de las últimas semanas, propone fases y progresión, la enseña con `dry_run` y espera la confirmación.

### Fuerza con series y RIR (MCP 0.29.0, NXT-190; encendida en 0.30.0)

**Interruptor:** todo esto va detrás de `SEASON_STRENGTH_ENABLED` (`src/lib/season/strength-flag.js`), encendido en el despliegue final de las cuatro fases junto con NXT-196 (MCP 0.30.0). Las migraciones de las cuatro fases están aplicadas (2026-11-29). Para volver atrás sin tocar la base de datos: ponerlo a `false` y desplegar la web y el MCP; el MCP vuelve a lo de antes (la fuerza en sesiones, sin `get_week_progress` ni levantamientos clave) y los datos guardados se quedan.

La fuerza se planifica en **sesiones, series y RIR** (propuesta `docs/season-strength/propuesta.md`, fase 1). El cálculo está en `src/lib/season/strength.js`, el mismo módulo que usan Temporada y Planificación:

- **Objetivo:** `season_week_targets.target_sessions`, `target_sets` y `target_rir` (de 0 a 10 en medios). En `targets`, la fuerza admite un número (sesiones, como antes; conserva series y RIR) o `{ sessions, sets, rir }`, donde una clave omitida se conserva y `null` la borra.
- **Programado:** días de fuerza del calendario sin los quitados por el coach. Series = suma de las prescritas (en una superserie cuenta cada ejercicio); RIR = media pesada por series, sin los ejercicios sin RIR.
- **Hecho:** series de `training_exercise_sets` con `performed_at`, en el día local del espacio (el criterio de Analítica). Las de Modo Sala no cuentan por ahora. Una sesión hecha es una marcada o un día del programa con series esa semana, sin contarla dos veces.
- **Avisos** (como mucho dos, por orden): descarga con el programa igual, series fuera del 90-110 %, RIR a más de 0,5 y semana sin programa.
- **Salida:** en `get_season_plan`, `disciplines.strength` sigue teniendo `target`/`planned`/`done` en sesiones y añade `sets`, `rir` y `programs`; cada semana trae `warnings` si los hay y las fases, `strength_focus`. `totals.strength.sets` suma las series.
- **`get_week_progress`** (NXT-175): una semana con programado, hecho y objetivo (si es de la temporada) de cada disciplina; cardio en sesiones, minutos y km.
- **Fases:** `strength_focus` opcional (hipertrofia, fuerza, potencia, pico, mantenimiento o recuperacion).

**Fase 2 (NXT-191), detrás del mismo interruptor:**

- **Series por grupo muscular:** `season_week_muscle_targets` (un número por semana y grupo, solo grupos que cuentan para el volumen). En `update_season_weeks` y `create_season_plan`, `muscle_targets: { "Cuádriceps": 14, "Pecho": null }` por semana y `base_muscle_targets` en la creación para todas las semanas. En la lectura, `strength.muscle_groups` con objetivo, programado, hecho y días de cada grupo; `sin_grupo` y `otros_grupos` (Piernas, Cuerpo completo…) cuentan en el total pero no por grupo. El grupo es el de Analítica: el principal del catálogo o, sin catálogo, el de la clave interna (`src/lib/season/muscle-groups.js`).
- **Bloques:** `strength_focus` en las fases. La web los edita y los rellena con la plantilla de `src/lib/season/block-template.js`; el MCP los escribe con `update_season_plan` y las semanas con `update_season_weeks`.
- Migración `20261129150000_season_muscle_targets.sql` (tabla, `nexttrain_season_apply_muscle_targets` y `nexttrain_season_apply_week_changes` con `muscle_targets`), aplicada el 2026-11-29. Verificación: `supabase/tests/mcp_season_plan.sql` (12 verificaciones).

**Fase 3 (NXT-192), detrás del mismo interruptor:**

- **Ajuste de una semana del programa:** `adjust_strength_week` (series al X % o ±N por ejercicio y RIR +N, con nota; `dry_run` con el antes y el después de cada ejercicio) y `remove_strength_week_adjustment`. Se redondea, nunca baja de 1 serie y en una superserie se aplica igual a cada ejercicio (`src/lib/training/week-adjustments.js`, el mismo que la web). Lo ya registrado no cambia. Solo cuando el entrenador lo pida. Si es la semana en curso o una futura, al atleta le llega el aviso de plan actualizado, como al quitar un día (`notifies_athlete`); la vista previa y las semanas pasadas no avisan.
- **Temporada:** lo programado de una semana ajustada sale ya ajustado y `strength.adjustments` dice qué ajuste lleva.
- **Atleta:** ve en Fuerza las series y el RIR ajustados y, si la temporada marca descarga, el aviso «Semana de descarga». Solo sabe eso de su temporada (`athlete_deload_weeks`) y lee sus ajustes sin la nota, que es del entrenador (`athlete_week_adjustments`; no tiene acceso a la tabla).
- Migración `20261129200000_strength_week_adjustments.sql`, aplicada el 2026-11-29 (remota 20261129191806). Verificación: `supabase/tests/strength_week_adjustments.sql` (6 verificaciones; termina con `ROLLBACK`).

**Fase 4 (NXT-193), detrás del mismo interruptor:**

- **Levantamientos clave:** de 1 a 3 ejercicios de la biblioteca con un e1RM objetivo en una semana (`season_key_lifts`). Lo conseguido es el mejor e1RM con la regla de Analítica (Epley, series de 1 a 12 reps con carga, solo de la app): en la semana objetivo, desde el inicio de la temporada hasta esa semana y, como punto de partida, las 12 semanas antes (`src/lib/season/key-lifts.js`). `get_season_plan.key_lifts` lo devuelve; `update_season_key_lifts` sustituye la lista entera con `dry_run` (función SQL `nexttrain_season_replace_key_lifts`, todo o nada).
- **`review_strength_block`:** revisa un bloque (por defecto, la fase de la semana actual): por semana objetivo, programado, hecho, grupos y avisos; en conjunto, % de series hechas, RIR previsto frente al hecho, grupos, levantamientos clave, e1RM semanal y señales sencillas para proponer el siguiente bloque. No toca nada.
- Los prompts `preparar_bloque_siguiente` y `planificar_temporada` los usan con el interruptor encendido.
- Migración `20261129230000_season_key_lifts.sql`, aplicada el 2026-11-29 (remota 20261129194727). Verificación: `supabase/tests/season_key_lifts.sql` (5 verificaciones; termina con `ROLLBACK`).

Migración `20261129120000_season_strength_targets.sql` (columnas nuevas y `nexttrain_season_apply_targets` y `nexttrain_season_replace_phases` con lo nuevo). Verificación: `supabase/tests/mcp_season_plan.sql` (11 verificaciones; termina con `ROLLBACK`). Desde esta versión el MCP tampoco cuenta como programados los días de fuerza quitados por el coach, igual que la web.

Migración `20261027100000_mcp_season_plan.sql`: `create_nexttrain_season_plan` y `update_nexttrain_season_plan` (`SECURITY INVOKER`, RLS del coach, bloqueo por cliente, concurrencia optimista) y funciones auxiliares. Verificación: `supabase/tests/mcp_season_plan.sql` (10 verificaciones; termina con `ROLLBACK`). Pruebas: `deno test supabase/functions/nexttrain-mcp/season.test.ts`. La web solo edita la temporada activa y no escribe fases; las fases que cree el MCP aparecen junto a cada semana en Temporada y en la carga semanal de Planificación.

## Objetivos nutricionales encontrables y planes abiertos de la app (MCP 0.15.1)

Una IA conectada dijo que no podía «modificar los objetivos nutricionales» de un atleta, aunque `create_macro_plan` y `update_macro_plan` ya existían con entreno y descanso.

- **Descripciones.** Los clientes que cargan herramientas bajo demanda buscan por palabras, y las descripciones solo hablaban de «plan de macros». Ahora `create_macro_plan`, `update_macro_plan` y `get_current_nutrition` mencionan objetivos nutricionales, calorías, proteína, hidratos, grasas, días de entreno y descanso, fecha de inicio y notas. El servidor publica además `instructions` con el mapa de herramientas principales.
- **Planes abiertos de la app.** La app crea planes de macros sin cerrar el anterior, así que muchos clientes tienen dos planes abiertos a la vez (vigente = el de `effective_from` más reciente). `save_nexttrain_nutrition_plan` rechazaba entonces cualquier edición con «Ya hay otro plan de macros en este periodo». `update_macro_plan` cierra ahora los planes anteriores solapados el día previo al inicio (no cambia lo que ve la app) y, si se edita un plan antiguo abierto, lo termina el día antes del siguiente. Devuelve `closed_previous_plan_ids`.
- **Misma fecha.** `create_macro_plan` comprueba antes de guardar si ya hay un plan que empieza ese día o después y devuelve su `plan_id` para usar `update_macro_plan`.

No requiere migraciones. Verificación: `deno test supabase/functions/nexttrain-mcp/nutrition.test.ts`.

## Despliegue

`scripts/deploy-mcp.sh` despliega la función desde `origin/main` sin cambios locales en la función ni en `src/lib`, después de `deno check` y de todos los tests (Deno y Node). Requiere una sesión de la CLI (`npx -y supabase@latest login`) o un token personal `sbp_…` (supabase.com/dashboard/account/tokens) en `SUPABASE_ACCESS_TOKEN` solo para ese comando. Las claves `sb_secret_…` del proyecto no sirven. El script pasa `--yes` porque la CLI exige confirmar los cambios en producción y, lanzada por un agente, no puede preguntar. Mantiene `--no-verify-jwt` porque la función valida el token OAuth por sí misma. Las migraciones se aplican aparte y siempre antes de desplegar la función que las usa.

Deno debe ejecutarse con `--node-modules-dir=none`: sin esa opción detecta el `package.json` de la web y busca las dependencias `npm:` en `node_modules`.

## Días quitados por el coach (strength_day_week_skips)

El coach puede quitar un día de fuerza solo en una semana del programa (por ejemplo, la pierna de la semana 3). Se guarda una fila en `strength_day_week_skips` (programa, día y semana del programa; la semana 1 es la de `effective_from`). El programa, sus series y las demás semanas no cambian. Restaurar borra la fila.

- `skip_strength_day_week`: `client_id`, `program_id`, `day_id` y `week` o `date` (una de las dos). `reason` es opcional y solo lo ve el coach. No deja quitar un día que el atleta ya entrenó esa semana (sesión completada o series confirmadas). Repetirlo devuelve `already_skipped=true`.
- `restore_strength_day_week`: mismos datos. `was_skipped` indica si estaba quitado.
- `list_client_schedule`: los días quitados no salen en `items`; van en `skipped_strength_days` con su fecha, semana, programa y día. Una sesión ya completada no se considera quitada.
- `get_program_history`: cada programa trae `skipped_days` y su `progress` no los cuenta como esperados (`sessions_skipped_by_coach`).
- Las dos herramientas avisan al atleta como cualquier cambio de entrenamiento (`notification_outbox`, tipo `training`).

En la app: el coach los quita y restaura desde Planificación (menú del día, «Quitar solo esta semana») y los ve tachados en el cuadrante de Progreso. El atleta no los ve esa semana en Fuerza, Plan ni en los avisos de «Hoy toca» y del resumen semanal, y la adherencia de fuerza de Analítica no los cuenta como series prescritas.

## Ficha del atleta y perfil del coach (MCP 0.26.0)

`get_athlete_profile` junta lo que el coach ve en la ficha del atleta:

- `contact`: nombre, email y teléfono (`clients`).
- `personal`: sexo, fecha de nacimiento, edad calculada en el día del espacio, altura, peso de referencia, VO2max y `endurance_enabled` (con `false`, el atleta es solo de fuerza). Los datos base (`athlete_baseline`) mandan sobre la ficha general (`clients.birthday`, `sex`, `height_cm`).
- `account`: estado, alta, baja, invitación, cada cuánto hace check-in y el próximo.
- `objectives`, `coach_notes` y `preferences` de `clients`.
- `thresholds`: umbrales de `athlete_thresholds` con las zonas efectivas de FC (carrera y bici), ritmo y potencia. Se calculan con `src/lib/training/zones.ts`, así que salen igual que en la web y respetan las zonas editadas a mano (`source: custom`).
- `ai_profile`: el perfil IA aprobado (resumen, objetivos, salud y restricciones, entrenamiento, nutrición y reglas de trabajo) y el cuestionario que rellena el coach (`coach_questionnaire`). No se devuelve el prompt de sistema generado.
- `onboarding_form`: el último cuestionario de alta enviado, con la etiqueta de cada pregunta, las medidas (`metric_<id>`) con su nombre y unidad, y cuántas fotos se subieron (sin las fotos).
- `missing`: qué datos faltan, para que el asistente no los invente.

`get_client_overview` añade `profile`, un resumen corto (edad, sexo, altura, peso de referencia, VO2max, si es solo fuerza, objetivos, notas, resumen IA y qué falta). Si la ficha no se puede leer, el resumen sale igual con `profile: null`.

Quedan fuera a propósito las lesiones y notas relevantes de Modo Sala (`client_injuries`, `client_notes_relevant`) y los datos de pago. Todo se lee con la sesión del coach, así que se aplican los mismos permisos (RLS) que en la web.

### Perfil del coach

`get_coach_profile` devuelve el «Perfil IA del coach» del espacio (`coach_ai_profiles`), el mismo que usa NextIA dentro de la app:

- Lo generado y aprobado: `summary`, `methodology`, `master_rules` y `communication_style`. Si una columna está vacía se usa el valor de `generated_profile_json`.
- `answers`: las respuestas del coach agrupadas como en el cuestionario (perfil, entrenamiento, nutrición, revisiones, comunicación y notas), sin los campos vacíos.
- `note` avisa si no hay perfil o si aún no está aprobado.
- No se lee ni se devuelve el prompt de sistema generado.

Las instrucciones del servidor piden leerlo antes de planificar, revisar o escribir al atleta. Los prompts `revision_semanal`, `preparar_bloque_siguiente` y `planificar_temporada` empiezan por `get_coach_profile` y `get_athlete_profile`. Lo pueden leer todos los miembros del espacio (RLS `is_coach_member`).

Pruebas: `supabase/functions/nexttrain-mcp/profile.test.ts` y `coach-profile.test.ts`. No requiere migraciones.

## Superseries en los programas de fuerza (MCP 0.27.0)

Migración `20261118082738_strength_supersets`. Los ejercicios seguidos de un mismo día con la misma `superset_key` forman un bloque de 2 o más (superserie, triserie, serie gigante con 4 o circuito con 5 o más; sin tope desde NXT-195, migración `20261129190000_strength_supersets_any_size`). Las reglas viven en `src/lib/training/supersets.js` y las usan igual la web y el MCP (`strength-blocks.ts`).

- **Escribir:** `create_strength_program` y `update_strength_program_days` aceptan `superset` en cada ejercicio, una etiqueta cualquiera (por ejemplo `"C"`). En `update_strength_program_days`, omitirlo conserva la que tenía (`superset_key` en `get_program_history`) y `null` lo saca del bloque.
- **Descanso:** dentro del bloque, `rest_seconds` de cada ejercicio es el paso al siguiente (0 = sin descanso) y el del último, el descanso tras la ronda. Las rondas son el mayor número de series del bloque.
- **Comprobación en SQL** (`nexttrain_check_strength_supersets`, al final de las dos funciones): un ejercicio que se queda solo con su clave pierde la clave; un bloque partido se rechaza con su mensaje y no se guarda nada. No hay número máximo de ejercicios por bloque.
- **Leer:** `get_program_history` con `program_id` devuelve en cada ejercicio `block` (A, B, C1, C2…) y `superset` (`kind`, `label`, `rounds`, `position`, `size`, `with`, `rest_meaning`) o `null`. `list_client_schedule` también. Los resultados (`get_strength_results` y el detalle del programa) llevan `block` y `superset_with`.
- **Orden de los resultados:** dentro de una fecha los ejercicios salen en el orden del programa (antes salían por id).
- Las series del atleta no cambian: siguen siendo por ejercicio. Modo Sala no usa esto.

## Planificar por semanas (NXT-196)

Lo que el atleta ve en una semana del programa sale de, por este orden:

1. la plantilla (`training_exercises`);
2. el ajuste de la semana (`strength_week_adjustments`, la descarga: series al X % o ±N y RIR +N para todos los ejercicios; `is_deload` hace que vea «Semana de descarga»);
3. lo concreto de un ejercicio esa semana (`strength_exercise_week_overrides`: series, reps, RIR y nota), que manda.

Las notas para el atleta de la semana o de un día están en `strength_week_notes`. La nota del ajuste de semana es del entrenador y el atleta no la ve. El cálculo está en `src/lib/training/week-planning.js`, el mismo que la web.

- `get_strength_program_week`: `client_id`, `program_id` y `week` o `date`. Devuelve cada día con su nota y cada ejercicio con `template`, `this_week`, `changed`, `set_by_hand` y `note`; `weeks_with_changes` lista las semanas distintas de la plantilla.
- `plan_strength_week`: lo mismo para escribir. `deload` (`{ sets: { mode, value }, rir_delta, is_deload }` o `"remove"`), `week_note`, `day_notes` y `exercises` (por ejercicio: un campo que no se envía se queda; `null` vuelve a la plantilla; `reset: true` deja el ejercicio como la plantilla). `reset_week: true` devuelve toda la semana a la plantilla antes de aplicar lo demás. Lo comprueba todo antes de escribir y avisa al atleta solo si guarda (no en `dry_run`).
- `adjust_strength_week` y `remove_strength_week_adjustment` funcionan también sin temporada desde NXT-196; `adjust_strength_week` acepta `is_deload`.
- `get_program_history` con `program_id` devuelve `week_changes`: una línea por semana cambiada.
