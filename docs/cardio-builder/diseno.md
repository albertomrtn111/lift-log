# Constructor de sesiones de cardio: diseño

Fecha: 2026-11-28 · Rama: `feature/cardio-builder` · Base: `origin/main` b3f7882 (Next 15.5, React 19 y MCP 0.27.0 de superseries) · Estado: propuesta revisada para aprobar.

Parte de tres auditorías (editor, fidelidad y categorías), de una crítica de este mismo diseño y de lo comprobado en el código y con consultas de solo lectura a producción. Las cifras de producción son agregados, sin datos personales.

## 0. Resumen

Lo que pide Alberto y cómo se resuelve:

| Queja | Causa | Solución |
|---|---|---|
| La configuración tipo Garmin es muy mejorable | Lista plana de bloques con objetivos en texto libre, de 7 a 11 campos abiertos por bloque, series de un solo paso, tiempos en minutos con decimales y un recuadro de resumen que se rompe en líneas de 2 o 3 palabras | Editor por **pasos** dentro de **bloques** (Calentamiento, Parte principal y Vuelta a la calma), con repeticiones que se pueden meter una dentro de otra, objetivos con rango (ritmo, pulso, zona, potencia, esfuerzo), tiempos en mm:ss y una fila compacta por paso que se abre al tocarla |
| Lo que ve el entrenador no es lo que le llega al atleta, y el atleta se puede asustar | Hay 7 formas distintas de convertir una sesión en texto. La ficha del atleta se salta el pulso, el tiempo de recuperación y su ritmo, y pega la nota del bloque detrás de las cifras. La indicación general no la ve nadie. Guardar desde la web la sustituye por el resumen automático | Un **único modelo de vista** y un **único componente** de pintado, con estilos propios, compartidos por la vista previa del editor («Así lo verá cuando guardes»), las tarjetas del calendario del entrenador y del atleta y la ficha del atleta. Los dos lados construyen la vista con la misma fila. El mismo modelo da el texto para el MCP y para los avisos. La indicación del entrenador no se sobrescribe nunca y el atleta la ve arriba |
| Hay que darle una vuelta a cómo aparecen las categorías, quizá por bloques | Nueve opciones planas que mezclan deporte y tipo de sesión, y unos 13 mapas de etiquetas, iconos y colores que no coinciden. Híbrido y Otro le salen al atleta como «Rodaje» | Dos niveles, **deporte** y **tipo de sesión**, salidos de un solo catálogo. La sesión se divide en bloques. Color por deporte e icono por tipo |
| No hay forma buena de rellenar un Hyrox | La web no deja crear estaciones y el modelo no admite ejercicio, repeticiones, calorías, carga ni rondas | Paso **Estación** con ejercicio, cantidad (repeticiones, metros, calorías o tiempo), carga y altura. Repeticiones en formato rondas, EMOM, AMRAP o por tiempo. Plantillas de un toque: simulación completa, media simulación, carrera + estaciones, EMOM y AMRAP. Las mismas plantillas, con las mismas cargas, en la web y en el MCP |

No hace falta ninguna migración de base de datos. Todo cabe en `cardio_sessions.structure` y `planned_structure` (jsonb), en las columnas que ya existen y en `training_templates.structure`.

### Qué cambia en esta revisión

- **Transición sin daños.** En la primera tanda se corrige el editor antiguo: deja de sustituir la indicación por el resumen y abre en solo lectura las sesiones del formato nuevo. El texto del resumen antiguo queda congelado para que se pueda seguir reconociendo (§6).
- **Totales.** Un total parcial ya no se guarda como total (`target_*` vacío). El entrenador puede escribir un **total previsto** opcional (§4.3).
- **Estimaciones.** Solo los pasos suaves se estiman con el ritmo suave del atleta. Un trabajo sin dato no se estima ni se pinta como duro (§4.1 y §2.3).
- **Misma fila en los dos lados.** Las columnas y la limpieza de la fila están en una sola función, `cardioPlanInput`. Las zonas y estimaciones salen solo de lo guardado en la fila (§5.1).
- **Estilos propios del componente de vista.** No dependen del armazón del atleta. El interruptor claro/oscuro funciona con tokens propios (§5.2).
- **Cifras corregidas.** Son 52 indicaciones reales (24 futuras) y 6 resúmenes automáticos (1 futuro, corto). Desaparece la antigua decisión 7 (§3.5 y §12).
- **Paquetes rehechos.** Siguen siendo 5, sin archivos compartidos y alineados con las tandas. La lectura y la escritura del modelo van en paquetes separados. El editor y la integración del entrenador tienen dos entregas cada uno (§9).
- **MCP 0.28.0.** Fusión por id que conserva los campos desconocidos. `editable_plan` solo lleva claves del esquema y el MCP también ofrece los esqueletos (§8).
- **EMOM, natación y texto libre.** Se precisa cómo funcionan (§1.1 y §3.2).

---

## 1. Qué cambia para el entrenador y para el atleta

### 1.1 Entrenador: crear o editar una sesión

**Contenedor.** En móvil, el editor ocupa toda la pantalla y tiene fijos abajo los totales y el botón Guardar. En escritorio es un diálogo ancho (unos 1040 px) con dos columnas: el editor a la izquierda y, a la derecha, la vista previa del atleta fija a tamaño de móvil real (375 px). Se acaba el diálogo de 600 px con scroll interno. El mismo contenedor se usa para Añadir, Editar y las plantillas.

**Paso de entrada.** «Añadir sesión» → Fuerza / Cardio. Híbrido deja de ser una tarjeta aparte con el icono de Fuerza y pasa a ser un deporte dentro de Cardio. Si no hay plantillas de cardio, desaparece el paso «Usar plantilla / Crear desde cero». Las plantillas propias y los esqueletos se eligen dentro del editor, en «Empezar desde…». En móvil el primer paso va en 1 o 2 columnas, no en 3 tarjetas de 100 px.

#### Selector de deporte y tipo de sesión

Móvil (375 px):

```
┌───────────────────────────────────────┐
│ ←  Nueva sesión · jueves 4 dic     ✕ │
├───────────────────────────────────────┤
│ DEPORTE                               │
│ ┌──────────┐┌──────────┐┌──────────┐  │
│ │[zapatilla]││ [bici]  ││ [olas]   │  │
│ │ Carrera  ││ Bici     ││ Natación │  │
│ └──────────┘└──────────┘└──────────┘  │
│ ┌────────────────┐┌──────────┐        │
│ │ [capas]        ││ [···]    │        │
│ │ Híbrido / Hyrox││ Otro     │        │
│ └────────────────┘└──────────┘        │
│                                       │
│ TIPO DE SESIÓN                        │
│ (Rodaje) (Tirada larga) (●Series)     │
│ (Tempo / umbral) (Fartlek)            │
│ (Progresivo) (Cuestas)                │
│ (Correr y caminar) (Competición)      │
│                                       │
│ Nombre                                │
│ [ Series 6 × 1 km               ]     │
│ Se rellena solo; puedes cambiarlo.    │
│                                       │
│ ¿Cómo la escribes?                    │
│ [ Por pasos (tipo Garmin) | Texto ]   │
└───────────────────────────────────────┘
```

En natación aparece además «Piscina (●25 m) (50 m)» debajo del tipo.

Escritorio: la misma información en una fila. Deporte con tarjetas de icono y tipo con pastillas de ancho natural, sin recortar el texto:

```
DEPORTE  [Carrera●] [Bici] [Natación] [Híbrido / Hyrox] [Otro]
TIPO     (Rodaje) (Tirada larga) (Series●) (Tempo / umbral) (Fartlek) (Progresivo) (Cuestas) (Correr y caminar) (Competición)
Nombre [ Series 6 × 1 km                    ]      ¿Cómo la escribes?  [ Por pasos (tipo Garmin) | Texto libre ]
```

Reglas:
- **Esqueleto.** Si el plan está vacío, al elegir un tipo se carga su esqueleto (§2.5). Si el esqueleto cargado **no se ha tocado**, cambiar de tipo lo sustituye por el del tipo nuevo. Si el entrenador ya ha cambiado algo, solo cambia la etiqueta. «Empezar desde…» permite cargar otro esqueleto, avisando antes de sustituir.
- **Nombre.** Se rellena solo («Series 6 × 1 km», «Rodaje 45 min», «Simulación Hyrox») hasta que el entrenador lo toca. En «Otro» el nombre es obligatorio (pádel, elíptica…).
- **Sesiones antiguas.** Al editarlas se muestra su deporte y su tipo aunque no estén en la lista (por ejemplo, «Series medias» se ve como Series).
- **Modos.** Se llaman «Por pasos (tipo Garmin)» y «Texto libre». Se quitan «Configuración rápida» y «Configuración estructurada». Al crear sale el último modo que usó ese entrenador, guardado en su navegador; la primera vez, «Por pasos». Al editar sale el modo de la sesión.
- **Cambiar de modo.**
  - De Por pasos a Texto: el texto se rellena con la vista de los pasos (`cardioViewToText`). Antes sale el aviso «Los pasos pasarán a ser texto. Puedes volver atrás mientras no guardes». Los pasos se guardan en memoria hasta que se guarda la sesión.
  - De Texto a Por pasos: se recuperan los pasos que hubiera en memoria o, si no hay, el esqueleto del tipo. El texto anterior queda plegado encima de los pasos, como referencia («Texto que tenías»), y no se guarda.
  - Al guardar en un modo, lo del otro modo se descarta.

#### Editor de pasos

Móvil. Una fila por paso, con la barra de color de su intensidad. Al tocar la fila se abre la hoja de edición del paso:

```
┌───────────────────────────────────────┐
│ ▁▁▁▂▂▇▇▁▇▇▁▇▇▂▂▂  (barra de intensidad)│
│                                       │
│ CALENTAMIENTO                  18 min │
│ ┃ 18 min · pulso por debajo de 145  › │
│   + Añadir paso                       │
│                                       │
│ PARTE PRINCIPAL                       │
│ ┌ Repetir 3 veces ──────────────── ⋯┐ │
│ │┃ 3 km a 4:24–4:28/km             ›│ │
│ │┃ pulso 162–166 (techo 168)        │ │
│ │┆ Recupera 300 m en 2 min         ›│ │
│ │┆ trote suave                      │ │
│ │  Sin recuperación tras la última  │ │
│ │  + Paso dentro                    │ │
│ └───────────────────────────────────┘ │
│   + Añadir paso   + Repetición        │
│   + Otro bloque                       │
│                                       │
│ VUELTA A LA CALMA              10 min │
│ ┃ 10 min · pulso por debajo de 140  › │
│                                       │
│ Indicaciones para el atleta           │
│ [ Sesión clave de la semana. Manda  ] │
│ [ el pulso: si la 1.ª pasa de 166…  ] │
│ + Añadir nota                         │
│                                       │
│ [ Así lo verá cuando guardes ]        │
├───────────────────────────────────────┤
│ ≈ 13 km (previsto) · ≈ 1 h 10 min     │
│ Total previsto ›          [ Guardar ] │
└───────────────────────────────────────┘
```

Hoja de edición de un paso (móvil), con «Listo» siempre visible encima del teclado:

```
┌───────────────────────────────────────┐
│ Paso de la repetición             ✕  │
│ Tipo   (●Correr) (Recuperar)          │
│        (Descanso parado) (Otro)       │
│ ¿Cuánto?  (●Distancia) (Tiempo) (Libre)│
│           [ 3 ]  (m | ●km)            │
│ Objetivo  [ Ritmo        ▾ ]          │
│           de [4:24] a [4:28] /km      │
│ + Otro objetivo                       │
│   [ Pulso ▾ ] de [162] a [166] ppm    │
│   Nota del objetivo [ techo 168 ]     │
│ Nota del paso (opcional)              │
│ [                                  ]  │
│ [Duplicar] [Meter en repetición]      │
│ [Eliminar]                [ Listo ]   │
└───────────────────────────────────────┘
```

Escritorio (dos columnas). La fila se abre en el sitio, sin hoja:

```
┌──────────────────────────────────────────────── Editar sesión · Umbral 3 × 3 km ───────────────── ✕ ┐
│ DEPORTE [Carrera●] [Bici] [Natación] [Híbrido / Hyrox] [Otro]  │  ASÍ LO VERÁ CUANDO GUARDES       │
│ TIPO (Rodaje) (Series●) (Tempo / umbral) …                     │ ┌───────── 375 px ────────────┐  │
│ Nombre [Umbral 3 × 3 km]   [Por pasos | Texto libre]           │ │ SERIES · CARRERA            │  │
│ ▁▁▁▂▂▇▇▁▇▇▁▇▇▂▂▂                                               │ │ Umbral 3 × 3 km             │  │
│ CALENTAMIENTO                                          18 min  │ │ ≈ 13 km · ≈ 1 h 10 min      │  │
│ ┃ 18 min · pulso por debajo de 145                    [⋯]      │ │ «Sesión clave de la semana… │  │
│ PARTE PRINCIPAL                                                │ │ 1 CALENTAMIENTO      18 min │  │
│ ┌ Repetir [3] veces  [✓] sin recuperación tras la última ┐     │ │ …                           │  │
│ │┃ Correr  [Distancia ▾][3][km]  Ritmo [4:24]–[4:28]/km  │     │ └─────────────────────────────┘  │
│ │┃         Pulso [162]–[166]  nota [techo 168]           │     │  [Claro | Oscuro]                │
│ │┆ Recuperar [Distancia ▾][300][m] en [2:00] trote suave │     │                                   │
│ └ + Paso dentro ─────────────────────────────────────────┘     │                                   │
│ + Añadir paso  + Repetición  + Otro bloque                     │                                   │
│ VUELTA A LA CALMA …                                            │                                   │
│ Indicaciones para el atleta [ … ]          + Añadir nota       │                                   │
├────────────────────────────────────────────────────────────────┴───────────────────────────────────┤
│ ≈ 13 km (previsto) · ≈ 1 h 10 min · Total previsto · ¿Cómo se calcula?     [Cancelar] [Guardar]   │
└─────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Comportamiento:
- **Acciones de cada paso:** duplicar, meter en repetición, sacar de la repetición, subir y bajar (con botones y con el teclado) y arrastrar. Arrastrar es un extra, no el único camino.
- **Pasos nuevos ya rellenos** según su tipo y deporte: Calentamiento 15 min suave, Correr 1 km, Recuperar 2 min, Descanso 1 min y Estación 10 repeticiones. Así casi nunca hay campos vacíos.
- **Formatos.** Tiempos en `mm:ss` o `h:mm:ss`. Distancias con coma decimal (`inputMode="decimal"`, se acepta «1,5»). Las unidades dependen del deporte (§2.3).
- **Campos según el deporte:**
  - Carrera: ritmo /km, tiempo por repetición («en 1:42»), pulso, zona, esfuerzo y cadencia.
  - Bici: potencia (W o % FTP), zona de potencia, velocidad, cadencia y pulso; nunca ritmo por km.
  - Natación: metros, ritmo /100 m, descanso en segundos, «salida cada» en las repeticiones, estilo, material y ejercicio técnico.
  - Híbrido: estaciones.
  - Otro: tiempo, pulso y esfuerzo.
- **Cifras del atleta.** Con la sesión guardada o por guardar, si el atleta tiene umbrales, al elegir «Zona 4» se ven sus cifras («Zona 4 de pulso · 158–166 ppm»). Las cifras salen del contexto que se guardará con la sesión (§5.1).
- **Total previsto** (opcional): un enlace en la barra de totales abre dos campos, «Distancia prevista» y «Tiempo previsto». Solo se ofrece cuando el total calculado no es exacto. Sirve para decir «unos 13 km» cuando hay pasos por tiempo. Se ve con «≈» y, en el editor, con «(previsto)» (§4.3).
- **Sin recuadro de resumen.** El recuadro «Resumen estructurado» desaparece. Lo sustituyen la vista previa (§5) y la línea de totales.
- **Errores** junto al paso que los causa, con el campo marcado, y el foco se lleva allí. `aria-live` va solo en la línea corta de totales.
- **Avisos de las indicaciones.** Si las indicaciones parecen repetir los pasos (nombran el calentamiento y la vuelta a la calma, o pasan de unos 250 caracteres con cifras), sale una nota gris: «El atleta ya ve los pasos debajo. Aquí basta con lo que no cabe en ellos». No bloquea.
- **Conflictos al guardar.** El editor recuerda cuándo se abrió la sesión. Si la sesión ha cambiado entre medias (por ejemplo, la ha tocado la IA), no se guarda y sale el mensaje: «La sesión ha cambiado mientras la editabas. Ciérrala y vuelve a abrirla».

#### Vista previa «Así lo verá cuando guardes»

Es literalmente el componente que ve el atleta (`CardioPlanView`, §5), alimentado con la fila que se va a guardar: el plan preparado con la misma función que al guardar y con el mismo contexto de umbrales. En escritorio está siempre visible y tiene un interruptor claro/oscuro, que funciona porque el componente tiene tokens propios. En móvil se abre con «Así lo verá cuando guardes» en una hoja a pantalla completa. No hay otro resumen en el editor.

#### Tarjeta del calendario del entrenador

Semana:

```
┌──────────────────────────────┐
│▌[rayo] SERIES · CARRERA   ⋯ │
│  Umbral 3 × 3 km             │
│  ≈ 13 km · ≈ 1 h 10 min      │
│  3 × 3 km a 4:24–4:28/km     │
└──────────────────────────────┘
┌──────────────────────────────┐
│▌[capas] HYROX · SIMULACIÓN ⋯│
│  Simulación Hyrox (Open)     │
│  8 km de carrera + 8 estac.  │
└──────────────────────────────┘
```

La tarjeta usa exactamente `metricsText` y `mainSetText` de la misma vista que ve el atleta. Mes: una pastilla con el icono del tipo (sin emojis) y el color del deporte. Puntos del móvil: color del deporte. Fuerza pasa a naranja en el entrenador, igual que en el atleta. Fuera `backdrop-blur` y los fondos translúcidos. Las sesiones de Strava salen con su deporte (una bici es Bici, no «Rodaje»).

#### Constructor Hyrox

Deporte «Híbrido / Hyrox» → tipo «Simulación Hyrox». El esqueleto pide división y categoría y genera los 16 pasos con las cantidades y cargas estándar, todas editables:

```
┌───────────────────────────────────────┐
│ Simulación Hyrox                      │
│ División (●Open) (Pro) (Dobles)       │
│ Categoría (●Mujer) (Hombre) (Mixto*)  │
│ * Mixto solo en Dobles.               │
│ Cargas según el reglamento 2024/25;   │
│ revísalas si ha cambiado.             │
│                                       │
│ CALENTAMIENTO                         │
│ ┃ 10 min carrera suave + movilidad  › │
│ PARTE PRINCIPAL                       │
│ ┃ 1 km · ritmo de competición       › │
│ ◆ SkiErg · 1000 m                   › │
│ ┃ 1 km                              › │
│ ◆ Empuje de trineo · 50 m · 102 kg  › │
│ ┃ 1 km                              › │
│ ◆ Arrastre de trineo · 50 m · 78 kg › │
│ ┃ 1 km                              › │
│ ◆ Burpees con salto largo · 80 m    › │
│ ┃ 1 km                              › │
│ ◆ Remoergómetro · 1000 m            › │
│ ┃ 1 km                              › │
│ ◆ Paseo del granjero · 200 m ·      › │
│   2 × 16 kg                           │
│ ┃ 1 km                              › │
│ ◆ Zancadas con saco · 100 m · 10 kg › │
│ ┃ 1 km                              › │
│ ◆ Wall balls · 100 rep · 4 kg a 2,7 m›│
│ VUELTA A LA CALMA                     │
│ ┃ 5 min suave                       › │
├───────────────────────────────────────┤
│ 8 km de carrera + 8 estaciones        │
│ Sin tiempo fijo          [ Guardar ]  │
└───────────────────────────────────────┘
```

En Dobles sale además una línea: «En dobles, la carrera la hacéis los dos y el trabajo de cada estación se reparte entre la pareja». Las cantidades se mantienen (son las de la pareja).

Hoja de una estación:

```
┌───────────────────────────────────────┐
│ Estación                          ✕  │
│ Ejercicio [ Wall balls     ▾ ][buscar]│  ← buscador del catálogo o texto libre
│ ¿Cuánto? (Repeticiones●) (Metros)     │
│          (Calorías) (Tiempo)          │
│          [ 100 ] repeticiones         │
│ Carga    [ 4 ] kg   × [ 1 ]           │  ← «× 2» para paseo del granjero
│ Altura   [ 2,7 ] m  (solo wall ball)  │
│ Objetivo (opcional) [ Esfuerzo ▾ ] 8  │
│ Nota [ series de 25 sin soltar     ]  │
│                           [ Listo ]   │
└───────────────────────────────────────┘
```

Formatos de repetición en híbrido (en la cabecera de la repetición). En EMOM y AMRAP no se puede meter una repetición dentro.

```
┌ (●Rondas) (EMOM) (AMRAP) (Por tiempo) ─────────────┐
│ EMOM · cada [1:00] · [6] rondas  = 12 min          │
│ (●Un ejercicio por minuto, alternando)             │
│ ( Todos los ejercicios dentro del mismo minuto )   │
│  min 1 ◆ Remoergómetro · 15 cal                    │
│  min 2 ◆ Wall balls · 12 rep · 6 kg a 3 m          │
└────────────────────────────────────────────────────┘
┌ EMOM · cada [1:00] · [12] rondas  = 12 min ─────────┐
│ ( Un ejercicio por minuto ) (●Todos en el minuto)   │
│  cada minuto: ◆ Burpees · 5 rep                     │
│               ◆ Swings con kettlebell · 10 rep      │
└─────────────────────────────────────────────────────┘
┌ AMRAP · máximo de rondas en [20:00] ────────────────┐
│  ◆ Empuje de trineo · 25 m · 102 kg                 │
│  ┃ 400 m                                            │
│  ◆ Burpees · 10 rep                                 │
└─────────────────────────────────────────────────────┘
```

El entrenador escribe las rondas y el editor enseña el total («= 12 min»), así la cuenta siempre sale entera.

Repeticiones en natación: «Repetir [10] veces · salida cada [1:45]» (opcional). Sin «salida cada», el descanso va como paso «Descanso 20 s».

Esqueletos de híbrido: Simulación completa, Media simulación (4 × [1 km + estación]), Carrera + estaciones (repetición de [1 km + estación]), EMOM y AMRAP. Las 53 estaciones de texto que hay hoy en producción se siguen viendo igual, como «Estación · 20 min» con su texto debajo, sin perder nada.

### 1.2 Atleta

**Tarjeta del plan (PlanningDayCard):**

```
┌───────────────────────────────────────┐
│▌[rayo]  SERIES                      › │
│         Umbral 3 × 3 km               │
│         ≈ 13 km · ≈ 1 h 10 min        │
└───────────────────────────────────────┘
┌───────────────────────────────────────┐
│▌[capas] HYROX · SIMULACIÓN          › │
│         Simulación Hyrox              │
│         8 km de carrera + 8 estaciones│
└───────────────────────────────────────┘
```

Arreglos incluidos: Híbrido y Otro dejan de salir como «Rodaje», no se repite «/km /km» y la natación siempre va en metros. Las sesiones híbridas que no son Hyrox (las 17 de potencia y circuito que hay hoy) se ven como «HÍBRIDO», no como «HYROX».

**Ficha de la sesión (CardioSessionDetail):**

```
┌───────────────────────────────────────┐
│ Umbral 3 × 3 km                    ✕ │
├───────────────────────────────────────┤
│ SERIES · CARRERA                      │
│ ≈ 13 km · ≈ 1 h 10 min                │
│ ▁▁▁▂▂▇▇▁▇▇▁▇▇▂▂▂                     │
│                                       │
│ ┌ Indicaciones ─────────────────────┐ │
│ │ Sesión clave de la semana. Manda  │ │
│ │ el pulso: si la 1.ª pasa de 166 a │ │
│ │ 4:28, deja la última en 2 km.     │ │
│ └───────────────────────────────────┘ │
│                                       │
│ 1  CALENTAMIENTO              18 min  │
│ ┃ 18 min · pulso por debajo de 145    │
│   Z1-Z2 + 3-4 rectas                  │
│                                       │
│ 2  PARTE PRINCIPAL                    │
│   3 veces:                            │
│ ┃ 3 km a 4:24–4:28/km                 │
│ ┃ pulso 162–166 (techo 168)           │
│ ┆ Recupera 300 m en 2 min · trote     │
│ ┆ suave                               │
│   Sin recuperación tras la última     │
│   3 x 3 km a umbral                   │
│                                       │
│ 3  VUELTA A LA CALMA          10 min  │
│ ┃ 10 min · pulso por debajo de 140    │
│                                       │
│ NOTAS DEL ENTRENADOR                  │
│ …                                     │
│ ───────────────────────────────────── │
│ Tu registro …                         │
└───────────────────────────────────────┘
```

- **Notas.** Las notas de cada paso van en su propia línea, en gris, y nunca pegadas a las cifras.
- **Indicaciones largas.** Si pasan de unos 250 caracteres, se ven las tres primeras líneas y «Ver todas las indicaciones».
- **«Tu registro» se adapta al deporte:**
  - Natación: en metros.
  - Híbrido: tiempo total, esfuerzo, pulso y notas, con los km de carrera como dato opcional y sin ritmo por km.
  - Bici: velocidad o potencia.
- **Strava.** Al elegir a qué sesión planificada corresponde una actividad (StravaPendingFeedback), cada sesión se describe con `metricsText`.
- **Resumen.** Los «km planificados» de `/summary` dejan de contar totales parciales.

### 1.3 Lo que desaparece

- El recuadro «Resumen estructurado», los chips «contabilizados · parcial», el párrafo técnico sobre recuperaciones y el aviso naranja. En el editor antiguo esto desaparece ya en la tanda A (§6.2).
- Los campos globales Distancia, Duración y Ritmo en el modo por pasos. Pasan a calcularse (§4), con un «Total previsto» opcional. En texto libre siguen Distancia y Duración.
- Que la web sustituya la indicación del entrenador por el resumen automático (desde la tanda A).
- `describeStructuredBlock`, `renderStructuredSummary` (que se inventaba nombres de bloque por posición) y las tres copias de `blocksToText`.
- El paso «Usar plantilla / Crear desde cero» cuando no hay plantillas, y la tarjeta Híbrido con mancuerna.

---

## 2. Categorías

### 2.1 Deporte y tipo de sesión

Primer nivel, **deporte**: cinco opciones. Segundo nivel, **tipo de sesión**: depende del deporte.

| Deporte (`sport`) | Etiqueta en el selector | Etiqueta en tarjetas | Tipos de sesión (`sessionType` → etiqueta) |
|---|---|---|---|
| `run` | Carrera | Carrera | `rodaje` Rodaje · `tirada_larga` Tirada larga · `series` Series · `tempo` Tempo / umbral · `fartlek` Fartlek · `progressive` Progresivo · `cuestas` Cuestas · `run_walk` Correr y caminar · `competicion` Competición |
| `bike` | Bici | Bici | `rodaje` Rodaje / fondo · `series` Series · `tempo` Umbral / tempo · `cuestas` Subidas · `competicion` Competición |
| `swim` | Natación | Natación | `tecnica` Técnica · `series` Series · `continuo` Continuo · `competicion` Competición |
| `hybrid` | Híbrido / Hyrox | Híbrido (o «Hyrox» si el tipo es `simulacion`) | `simulacion` Simulación Hyrox · `carrera_estaciones` Carrera + estaciones · `circuito` Circuito (rondas, EMOM, AMRAP) · `tecnica_estaciones` Técnica de estaciones |
| `other` | Otro | el nombre de la sesión | sin tipo; el nombre es obligatorio (pádel, elíptica, senderismo…) |

En «Correr y caminar», las pausas andando dejan de ser «estaciones» y pasan a ser pasos «Recuperar» con el nombre «Caminar», dentro de una repetición.

### 2.2 Bloques de la sesión

Toda sesión por pasos se divide en bloques, siempre en este orden:

1. **Calentamiento**: como mucho uno y siempre el primero. Opcional.
2. **Parte principal**: uno o varios, que se pueden renombrar («Bloque A · Series» y «Bloque B · Circuito»).
3. **Vuelta a la calma**: como mucho uno y siempre el último. Opcional.

Dentro de cada bloque hay pasos y repeticiones. «Enfriamiento» deja de usarse: el nombre único es «Vuelta a la calma».

### 2.3 Cómo se pinta cada categoría

Colores por deporte, que son tokens nuevos de `nt-premium.css` válidos en claro y en oscuro real. El icono sale del tipo de sesión. La intensidad se ve en las barras de los pasos, no en el color de la tarjeta.

| Deporte | Icono (lucide) | Token de color | Lo que destaca la tarjeta | Unidades en el editor |
|---|---|---|---|---|
| Carrera | según tipo: `Footprints` rodaje, `Route` tirada larga, `Zap` series, `Gauge` tempo, `Shuffle` fartlek, `TrendingUp` progresivo, `Mountain` cuestas, `PersonStanding` correr y caminar, `Trophy` competición | `--nt-sport-run` (verde) | km · tiempo · bloque principal («3 × 3 km a 4:24–4:28/km») | m o km, ritmo /km, ppm, pasos/min |
| Bici | `Bike` | `--nt-sport-bike` (cian) | tiempo · km · bloque principal («5 × 5 min a 230–250 W») | km, W, % FTP, km/h, rpm |
| Natación | `Waves` | `--nt-sport-swim` (azul cielo) | metros · tiempo | m (múltiplos del largo de piscina, aviso suave), /100 m, descanso en s, salida cada |
| Híbrido | `Layers` | `--nt-sport-hybrid` (violeta) | km de carrera + nº de estaciones · tiempo si se conoce | estaciones: rep, m, cal, tiempo, kg, altura; ergómetros con ritmo /500 m |
| Otro | `CircleEllipsis` | `--nt-sport-other` (gris) | tiempo | tiempo, ppm, esfuerzo |
| (Fuerza, referencia) | `Dumbbell` | `--nt-sport-strength` (naranja) | — | — |

**Intensidad de cada paso**, para la barra y el color de la fila. Usa los colores de zona que ya hay en `zones.ts`, en 5 niveles. La zona 6 de potencia («Anaeróbico») cuenta como nivel 5.

- **Zona conocida**: nivel de 1 a 5. Cuenta como conocida una zona escrita, o un pulso, ritmo o potencia que se puedan situar con el contexto guardado del atleta. También un esfuerzo de 1 a 10, dividido entre 2 y redondeado hacia arriba.
- **Texto suave reconocido**, sin zona. Sirven «suave», «trote», «fácil», «cómodo», «regenerativo», «Z1» y «Z2». Va al nivel 2 (al 1 si dice Z1).
- **Sin zona ni texto reconocido**:
  - Pasos del calentamiento y de la vuelta a la calma: nivel 1.
  - Recuperación: nivel 1 en tono claro.
  - Descanso: nivel 0, en gris con trazo discontinuo.
  - Estación: nivel 3, en violeta.
  - Paso activo **dentro de una repetición**: nivel 4, en azul de marca (#0058D8 en claro y #3D8CFF en oscuro).
  - Paso activo **fuera de una repetición**: nivel 2 si la sesión es de un tipo suave (rodaje, tirada larga, correr y caminar, natación continuo o técnica); si no, nivel 3.
- Con esto, las 27 sesiones de rodaje v1 de hoy (bloques continuos con «suave» o «<145» y sin zona, porque solo 5 atletas tienen umbrales) se ven en nivel 1 o 2, nunca como trabajo duro.
- El calentamiento deja de ir en rojo con un rayo.

### 2.4 Cómo se guarda (sin migrar datos)

Se mantienen las columnas y valores de hoy para que los lectores antiguos sigan funcionando, y se añaden dos claves en `structure`:

| Deporte | `activity_type` (columna) | `training_type` y `structure.trainingType` | `structure.sport` (nuevo) | `structure.sessionType` (nuevo) |
|---|---|---|---|---|
| Carrera | `Running` | la clave del tipo (`rodaje`, `series`, `tempo`, `fartlek`, `progressive`, `tirada_larga`, `cuestas`, `run_walk`, `competicion`) | `run` | la misma clave |
| Bici | `Bicicleta` | `bike` | `bike` | p. ej. `series` |
| Natación | `Natación` | `swim` | `swim` | p. ej. `tecnica` |
| Híbrido | `Híbrido` | `hybrid` | `hybrid` | p. ej. `simulacion` |
| Otro | el nombre pedido o `Otro` | `other` | `other` | — |

La escritura la hace una sola función, `cardioStorageFields({ sport, sessionType, customName })`, que usan el editor, las acciones de servidor, los generadores de IA y el MCP.

**Lectura** con `resolveCardioCategory(fila)`. Manda el primer campo que diga algo, en este orden: `structure.sport` (con `structure.sessionType`), después `structure.trainingType`, después la columna `training_type` y por último `activity_type`. `activity_type` es el más débil porque vale `Running` por defecto en la base.

| Guardado hoy | Deporte | Tipo |
|---|---|---|
| `rodaje` | run | rodaje |
| `series`, `intervals`, `hiit`, «Series medias», «Series cortas» | run | series |
| `tempo`, `umbral` | run | tempo |
| `fartlek` | run | fartlek |
| `progressive`, `progresivo(s)` | run | progressive |
| `bike` o `Bicicleta`; Strava `Ride`, `VirtualRide`, `MountainBikeRide` | bike | `sessionType` o sin tipo |
| `swim` o `Natación`; Strava `Swim` | swim | `sessionType` o sin tipo |
| `hybrid`, `Híbrido`, `hyrox`, `mixed` | hybrid | `sessionType` o sin tipo |
| `other` (aunque `activity_type` diga `Running` o `Bicicleta`: en producción hay 3 y 1) | other | sin tipo; la etiqueta es el nombre de la sesión o `activity_type` si no es `Running` |
| Strava `Run`, `TrailRun`, `Walk`, `Hike` con `structure` vacío | run | sin tipo; se ve «Carrera» y no «Rodaje» |
| Nada | run | sin tipo |

Con esto se arreglan, sin tocar datos, las 19 sesiones Híbrido que el atleta ve como «Rodaje» (16 futuras), las de tipo Otro y las bicis de Strava que el entrenador ve como «Rodaje».

`discipline.js` (temporada y analítica) no cambia en este proyecto. Hoy «Otro» y «Gimnasio» cuentan como km de carrera en la temporada y la analítica. Se arregla en una tarea aparte (§13), porque cambia cifras que ve el entrenador.

### 2.5 Un único catálogo

`src/lib/cardio/taxonomy.js` es JS puro y sin alias, así que también lo importa el MCP. Contiene:
- deportes, tipos y etiquetas;
- claves de icono y de color;
- `resolveCardioCategory` y `cardioStorageFields`;
- las unidades y los tipos de objetivo de cada deporte;
- la lista de tipos para la IA.

Sustituye a:
- `SESSION_SECTIONS` del formulario y `normalizeTrainingType`;
- `cardioActivityType` y `resolveCardioDisplayKind`, que quedan como envoltorios;
- `normalizedTrainingType` del MCP y `cardioTypeLabels` de PlanningTab;
- las listas de CardioTemplateDialog, AITemplateDialog, la ruta generate-template, generate-weekly-planning y PlanningAIWeeklyDialog;
- los mapas de CardioProgressView y RunningDayCard.

**Esqueletos** de cada tipo, en `src/lib/cardio/plan-presets.js`. Los usan el editor y el MCP:

| Tipo | Esqueleto |
|---|---|
| Carrera · Rodaje | Parte principal: 45 min en zona 2 de pulso |
| Carrera · Tirada larga | 90 min en zona 2 |
| Carrera · Series | Calentamiento 15 min suave · 6 × (1 km a esfuerzo 8 de 10 + recuperar 2 min trotando) · Vuelta a la calma 10 min suave |
| Carrera · Tempo / umbral | Calentamiento 15 min · 20 min en zona 4 · Vuelta a la calma 10 min |
| Carrera · Fartlek | Calentamiento 10 min · 8 × (1 min fuerte + 1 min suave) · Vuelta a la calma 10 min |
| Carrera · Progresivo | 15 min en zona 2 → 15 min en zona 3 → 10 min en zona 4 |
| Carrera · Cuestas | Calentamiento 15 min · 8 × (200 m en cuesta, esfuerzo 8 + bajar trotando) · Vuelta a la calma 10 min |
| Carrera · Correr y caminar | 8 × (1 min trotando + 2 min caminando) |
| Bici · Series | Calentamiento 15 min · 5 × (5 min fuerte + 3 min suave) · Vuelta a la calma 10 min. El objetivo de «fuerte» depende del atleta: zona 4 de potencia si tiene FTP, si no zona 4 de pulso si tiene umbrales, y si no esfuerzo 7–8 de 10. Hoy ningún atleta tiene FTP |
| Natación · Técnica | 200 m · 8 × (50 m técnica + 20 s de descanso) · 100 m suave |
| Natación · Series | 300 m · 10 × 100 m con salida cada 2:00 · 200 m suave |
| Híbrido · Simulación | ver §3.4, ejemplo 4 (Open, Pro o Dobles × Mujer, Hombre o Mixto) |
| Híbrido · Media simulación | 4 × (1 km + estación); estaciones a elegir |
| Híbrido · Carrera + estaciones | 4 × (1 km a ritmo de competición + 50 wall balls) |
| Híbrido · Circuito | EMOM de 12 min (ejemplo 5) o AMRAP de 20 min |

Los pasos de trabajo de los esqueletos llevan siempre un objetivo, aunque sea un esfuerzo. Así no se quedan «sin dato».

Cargas Hyrox (reglamento 2024/25; comprobar con el vigente antes de publicar):

| Estación | Cantidad | Open M / F | Pro M / F |
|---|---|---|---|
| SkiErg | 1000 m | — | — |
| Empuje de trineo | 50 m | 152 / 102 kg | 202 / 152 kg |
| Arrastre de trineo | 50 m | 103 / 78 kg | 153 / 103 kg |
| Burpees con salto largo | 80 m | — | — |
| Remoergómetro | 1000 m | — | — |
| Paseo del granjero | 200 m | 2 × 24 / 2 × 16 kg | 2 × 32 / 2 × 24 kg |
| Zancadas con saco | 100 m | 20 / 10 kg | 30 / 20 kg |
| Wall balls | 100 rep | 6 kg a 3 m / 4 kg a 2,7 m | 9 kg a 3 m / 6 kg a 2,7 m |

En Dobles se usan los pesos Open de la categoría; en Mixto, los de hombre. Hay que comprobarlo con el reglamento vigente.

El ejercicio se busca en el catálogo común (`ExerciseCatalogPicker` y `useExerciseCatalog`) **por nombre o alias al cargar el esqueleto**; `plan-presets.js` no lleva ids fijos. El catálogo ya tiene SkiErg, Remoergómetro, Empuje y Arrastre de trineo y Paseo del granjero. Wall ball, Burpee con salto largo y Zancadas con saco no están: se escriben como texto, con `catalog_id: null`, hasta que el dueño apruebe añadirlos (§12).

---

## 3. Modelo de datos v2

### 3.1 Principios

- Vive en el mismo jsonb: `cardio_sessions.structure`, con `planned_structure` igual a `structure` como hoy, y `training_templates.structure` para las plantillas.
- Se reconoce por `mode: "structured"` junto a `version: 2` y `sections[]`. El texto libre sigue siendo `mode: "free_text"`.
- Las unidades canónicas son **metros y segundos**. El ritmo va en segundos por `per_m` metros, la potencia en W o % FTP y la velocidad en km/h.
- Los cambios solo añaden cosas. Se conservan las claves que no se conocen (por ejemplo `aiPlan`), con la fusión por id de §3.3, y se lee siempre v1.
- Se escribe además una **sombra v1** (`blocks`), generada a partir de los pasos. Sirve para que un lector antiguo pinte un plan razonable. **No protege la edición con código antiguo** (§6.4). Quien entiende v2 **nunca** lee `blocks` si hay `version: 2`.

### 3.2 Contrato

```jsonc
// Plan v2 (structure y planned_structure)
{
  "mode": "structured",
  "version": 2,
  "sport": "run",                 // run | bike | swim | hybrid | other
  "trainingType": "series",       // compatibilidad (§2.4)
  "sessionType": "series",        // clave del catálogo o null
  "description": "",              // INDICACIONES para el atleta. Puede ir vacía. Nunca el resumen automático
  "notes": "",                    // copia de coach_notes, como hoy
  "pool_length_m": 25,            // solo natación, opcional: 25 | 50
  "declared": { "distance_m": 13000, "duration_s": null },   // opcional: total previsto que escribe el entrenador (§4.3)
  "sections": [ /* Section */ ],
  "estimate": { /* Estimate; lo calcula la preparación al guardar */ },
  "context": { /* Context; opcional, lo escribe el servidor al guardar */ },
  "blocks": [ /* sombra v1 generada; no se edita ni se lee en v2 */ ]
}

// Section
{ "id": "sec-…", "kind": "warmup" | "main" | "cooldown", "title"?: "Bloque A", "notes"?: "…", "items": [ /* Step | Repeat */ ] }

// Step
{
  "id": "st-…",
  "type": "active" | "recovery" | "rest" | "station" | "other",
  //  active: en movimiento (correr, pedalear, nadar)   recovery: recuperar en movimiento
  //  rest: descanso parado (0 m)   station: ejercicio o estación   other: texto con duración opcional
  "label"?: "Rectas",                 // nombre propio; sin él se usa el del tipo
  "duration": {                       // obligatorio; «¿cuánto?»
    "type": "distance" | "time" | "reps" | "calories" | "hr_below" | "open",
    "value"?: 3000                    // m | s | repeticiones | kcal | ppm ; sin value en open
  },
  "targets"?: [ /* Target, de 0 a 3, como mucho uno de cada familia */ ],
  "notes"?: "texto",                  // nota del paso (antes block.description)
  "swim"?: { "stroke"?: "free" | "back" | "breast" | "fly" | "im" | "choice",
             "drill"?: "puños cerrados", "equipment"?: ["pull_buoy", "paddles", "fins", "snorkel", "kickboard"] },
  "exercise"?: { "name": "Wall balls", "catalog_id"?: "uuid" | null },   // station
  "load"?: { "kg": 24, "count"?: 2 },  // station: 2 × 24 kg
  "height_m"?: 3                        // station: wall ball
}

// Target (familias: pace, time, hr, zone, power, speed, cadence, rpe, text)
{ "type": "pace",    "min": 264, "max": 268, "per_m": 1000 }     // s por per_m (1000 carrera, 100 natación, 500 ergómetro); min = el más rápido
{ "type": "time",    "min": 102, "max": 104 }                    // tiempo objetivo del tramo, en s («400 m en 1:42–1:44»)
{ "type": "hr",      "min": 162, "max": 166 }                    // ppm; solo max = «por debajo de»; solo min = «por encima de»
{ "type": "zone",    "metric": "hr" | "pace" | "power", "min": 1, "max": 2 }   // zonas del atleta; Z2 = min 2, max 2; potencia admite 1-6
{ "type": "power",   "min": 230, "max": 250, "unit": "w" | "pct_ftp" }
{ "type": "speed",   "min": 28, "max": 30 }                      // km/h
{ "type": "cadence", "min": 85, "max": 90 }                      // rpm (bici) o pasos/min (carrera)
{ "type": "rpe",     "min": 6, "max": 7 }                        // esfuerzo de 1 a 10
{ "type": "text",    "text": "trote suave" }
// Cualquier objetivo admite además:
//   "note": "techo 168"  → se pinta entre paréntesis tras las cifras
//   "text": "<original>" → el texto escrito; se pinta si faltan las cifras (o en type text)

// Repeat (como mucho 2 niveles: Section > Repeat > Repeat > Step)
{
  "id": "rep-…",
  "type": "repeat",
  "format"?: "rounds" | "emom" | "amrap" | "for_time",   // por defecto rounds
  "times"?: 3,                    // 1-100; obligatorio salvo en amrap. En EMOM son las rondas
  "interval_s"?: 60,              // rounds: «salida cada» (natación u otro); emom: duración de la ventana
  "interval_scope"?: "step" | "round",   // solo emom: step = un paso por ventana, alternando (por defecto); round = todos los pasos en la misma ventana
  "time_cap_s"?: 1200,            // amrap (obligatorio) o for_time (opcional)
  "skip_last_recovery": true,     // en la última vuelta no se hacen los pasos finales de tipo recovery o rest
  "title"?: "Serie A",
  "notes"?: "…",
  "items": [ /* Step | Repeat; en emom y amrap solo Step */ ]
}

// Estimate (derivado; solo lo escribe la preparación al guardar)
{
  "distance_m": 9600 | null,
  "distance_status": "exact" | "estimated" | "partial" | "none",
  "distance_missing_s": 1680,     // segundos de pasos por tiempo de los que no se sabe la distancia
  "duration_s": 4314 | null,
  "duration_status": "exact" | "estimated" | "partial" | "none",
  "duration_missing": { "steps": 0, "stations": 0, "open": 0 },
  "station_count": 0,
  "station_distance_m": 0,        // metros de estaciones (SkiErg, trineo…); NO suman a los km de la sesión
  "run_distance_m": 0,            // solo híbrido: metros de los pasos de carrera con distancia
  "basis": ["step_pace", "athlete_zones", "athlete_easy_pace", "declared"]
}

// Context (opcional; lo pone el servidor al guardar. Es la ÚNICA fuente de cifras de zona y ritmo suave para la vista)
{ "zones"?: { "hr"?: [/* límites */], "pace"?: [/* s/km */], "power"?: [/* W */] },
  "easy_pace_s_per_km"?: 330, "captured_at": "2026-11-28" }
```

### 3.3 Reglas y límites

- **Ids** estables (`sec-`, `st-`, `rep-` y un sufijo aleatorio). Se generan si faltan.
- **Límites:**
  - 6 bloques y 60 nodos (pasos más repeticiones);
  - 2 niveles de repetición y `times` de 1 a 100;
  - 400 pasos una vez desplegadas las repeticiones;
  - notas de hasta 800 caracteres.
- **Validación:**
  - `rest` no lleva distancia.
  - `station` necesita `exercise.name` o `notes`.
  - `emom` necesita `times` e `interval_s`.
  - `amrap` necesita `time_cap_s`.
  - `emom` y `amrap` no admiten repeticiones dentro.
  - `interval_scope` solo vale en `emom`.
- **Correcciones sin error.** Un ritmo con `min` mayor que `max` se ordena solo.
- **Natación.** Si la distancia no es múltiplo del largo de la piscina, sale un aviso suave.
- **Fusión por id** (web y MCP, en `plan-write.js`). Al guardar un plan sobre otro ya guardado:
  - el plan que llega manda en las claves conocidas;
  - si un paso o repetición conserva su id, se mantienen las claves guardadas que no son del esquema;
  - los nodos que desaparecen se quitan y los nuevos se añaden;
  - las claves desconocidas de la sesión (`aiPlan` y otras) se conservan siempre;
  - `estimate`, `context` y `blocks` se recalculan.

### 3.4 Ejemplos

**1. Umbral 3 × 3 km.** Es la sesión real de la captura pasada a v2, sin datos personales. El entrenador había escrito 13 km como distancia, así que pasa a `declared`.

```json
{
  "mode": "structured", "version": 2, "sport": "run", "trainingType": "series", "sessionType": "series",
  "description": "Sesión clave de la semana. Manda el pulso: si la 1.ª pasa de 166 a 4:28, deja la última en 2 km.",
  "declared": { "distance_m": 13000 },
  "sections": [
    { "id": "sec-wu", "kind": "warmup", "items": [
      { "id": "st-1", "type": "active", "duration": { "type": "time", "value": 1080 },
        "targets": [ { "type": "hr", "max": 145, "text": "<145" } ],
        "notes": "Calentamiento Z1-Z2 + 3-4 rectas" } ] },
    { "id": "sec-main", "kind": "main", "items": [
      { "id": "rep-1", "type": "repeat", "times": 3, "skip_last_recovery": true, "notes": "3 x 3 km a umbral",
        "items": [
          { "id": "st-2", "type": "active", "duration": { "type": "distance", "value": 3000 },
            "targets": [
              { "type": "pace", "min": 264, "max": 268, "per_m": 1000, "text": "4:24-4:28/km" },
              { "type": "hr", "min": 162, "max": 166, "note": "techo 168", "text": "162-166 (techo 168)" } ] },
          { "id": "st-3", "type": "recovery", "duration": { "type": "distance", "value": 300 },
            "targets": [ { "type": "time", "min": 120, "max": 120 }, { "type": "text", "text": "trote suave" } ] } ] } ] },
    { "id": "sec-cd", "kind": "cooldown", "items": [
      { "id": "st-4", "type": "active", "duration": { "type": "time", "value": 600 },
        "targets": [ { "type": "hr", "max": 140, "text": "<140" } ] } ] }
  ],
  "estimate": { "distance_m": 9600, "distance_status": "partial", "distance_missing_s": 1680,
    "duration_s": 4314, "duration_status": "estimated", "duration_missing": { "steps": 0, "stations": 0, "open": 0 },
    "station_count": 0, "station_distance_m": 0, "basis": ["step_pace", "declared"] }
}
```

- **Lo que se guarda:** `target_distance_km = 13` (el previsto, porque el calculado es parcial) y `target_duration_min = 71.9` (estimado). Se ve como «≈ 13 km · ≈ 1 h 10 min».
- **Sin `declared`:** `target_distance_km = null` y se ve «9,6 km + 28 min por tiempo · ≈ 1 h 10 min».
- **Con umbrales del atleta:** el calentamiento y la vuelta a la calma (pasos de esos bloques, con techo por debajo de su zona 2) se estiman con su ritmo suave y el calculado sale «≈ 14,7 km». Sigue mandando el previsto. «¿Cómo se calcula?» lo explica: «Con su ritmo suave saldrían unos 14,7 km; se muestra el total que has previsto».

**2. Series 2 × (5 × 400 m)**, con una repetición dentro de otra:

```json
{
  "mode": "structured", "version": 2, "sport": "run", "trainingType": "series", "sessionType": "series", "description": "",
  "sections": [
    { "id": "sec-wu", "kind": "warmup", "items": [
      { "id": "st-1", "type": "active", "duration": { "type": "time", "value": 900 },
        "targets": [ { "type": "zone", "metric": "hr", "min": 1, "max": 2 } ] } ] },
    { "id": "sec-main", "kind": "main", "items": [
      { "id": "rep-1", "type": "repeat", "times": 2, "skip_last_recovery": true, "items": [
        { "id": "rep-2", "type": "repeat", "times": 5, "skip_last_recovery": true, "items": [
          { "id": "st-2", "type": "active", "duration": { "type": "distance", "value": 400 },
            "targets": [ { "type": "time", "min": 84, "max": 86 } ] },
          { "id": "st-3", "type": "rest", "duration": { "type": "time", "value": 60 } } ] },
        { "id": "st-4", "type": "rest", "label": "Entre series", "duration": { "type": "time", "value": 180 } } ] } ] },
    { "id": "sec-cd", "kind": "cooldown", "items": [
      { "id": "st-5", "type": "active", "duration": { "type": "time", "value": 600 } } ] }
  ]
}
```

El atleta lo lee así: «2 series de: 5 veces (400 m en 1:24–1:26 · descanso 1 min), sin descanso tras la última · Entre series: descanso 3 min». Tiempo: 15 min + 2 × (5 × 85 s + 4 × 60 s) + 180 s + 10 min, unos 50 min. Distancia: 4 km de series más el calentamiento y la vuelta a la calma por tiempo. Sin umbrales sale «4 km + 25 min por tiempo»; con umbrales, una estimación con «≈».

**3. Rodaje:**

```json
{
  "mode": "structured", "version": 2, "sport": "run", "trainingType": "rodaje", "sessionType": "rodaje",
  "description": "Suave de verdad: si hablas con frases enteras, vas bien.",
  "sections": [ { "id": "sec-main", "kind": "main", "items": [
    { "id": "st-1", "type": "active", "duration": { "type": "time", "value": 2700 },
      "targets": [ { "type": "zone", "metric": "hr", "min": 2, "max": 2 } ] } ] } ]
}
```

El tiempo es exacto: 45 min. La distancia se estima con el ritmo suave solo si la fila lleva contexto con umbrales («≈ 8,2 km · 45 min»); si no, se ve «45 min».

**4. Simulación Hyrox completa** (Open, mujer). Los `catalog_id` se rellenan al cargar, buscando por nombre o alias.

```json
{
  "mode": "structured", "version": 2, "sport": "hybrid", "trainingType": "hybrid", "sessionType": "simulacion",
  "description": "Simulación completa. Ritmo de carrera constante; en el trineo, pasos cortos.",
  "sections": [
    { "id": "sec-wu", "kind": "warmup", "items": [
      { "id": "st-0", "type": "active", "duration": { "type": "time", "value": 600 },
        "targets": [ { "type": "rpe", "min": 3, "max": 4 } ], "notes": "Carrera suave + movilidad" } ] },
    { "id": "sec-main", "kind": "main", "items": [
      { "id": "st-r1", "type": "active", "duration": { "type": "distance", "value": 1000 }, "targets": [ { "type": "text", "text": "ritmo de competición" } ] },
      { "id": "st-s1", "type": "station", "exercise": { "name": "SkiErg", "catalog_id": null }, "duration": { "type": "distance", "value": 1000 } },
      { "id": "st-r2", "type": "active", "duration": { "type": "distance", "value": 1000 } },
      { "id": "st-s2", "type": "station", "exercise": { "name": "Empuje de trineo", "catalog_id": null }, "duration": { "type": "distance", "value": 50 }, "load": { "kg": 102 } },
      { "id": "st-r3", "type": "active", "duration": { "type": "distance", "value": 1000 } },
      { "id": "st-s3", "type": "station", "exercise": { "name": "Arrastre de trineo", "catalog_id": null }, "duration": { "type": "distance", "value": 50 }, "load": { "kg": 78 } },
      { "id": "st-r4", "type": "active", "duration": { "type": "distance", "value": 1000 } },
      { "id": "st-s4", "type": "station", "exercise": { "name": "Burpees con salto largo", "catalog_id": null }, "duration": { "type": "distance", "value": 80 } },
      { "id": "st-r5", "type": "active", "duration": { "type": "distance", "value": 1000 } },
      { "id": "st-s5", "type": "station", "exercise": { "name": "Remoergómetro", "catalog_id": null }, "duration": { "type": "distance", "value": 1000 } },
      { "id": "st-r6", "type": "active", "duration": { "type": "distance", "value": 1000 } },
      { "id": "st-s6", "type": "station", "exercise": { "name": "Paseo del granjero", "catalog_id": null }, "duration": { "type": "distance", "value": 200 }, "load": { "kg": 16, "count": 2 } },
      { "id": "st-r7", "type": "active", "duration": { "type": "distance", "value": 1000 } },
      { "id": "st-s7", "type": "station", "exercise": { "name": "Zancadas con saco", "catalog_id": null }, "duration": { "type": "distance", "value": 100 }, "load": { "kg": 10 } },
      { "id": "st-r8", "type": "active", "duration": { "type": "distance", "value": 1000 } },
      { "id": "st-s8", "type": "station", "exercise": { "name": "Wall balls", "catalog_id": null }, "duration": { "type": "reps", "value": 100 }, "load": { "kg": 4 }, "height_m": 2.7 } ] },
    { "id": "sec-cd", "kind": "cooldown", "items": [
      { "id": "st-9", "type": "active", "duration": { "type": "time", "value": 300 } } ] }
  ]
}
```

- **Cómo se ve:** «8 km de carrera + 8 estaciones · sin tiempo fijo». `run_distance_m` es 8000. Los 2480 m de estaciones van en `station_distance_m` y no se suman a los km.
- **Totales:** la distancia de la sesión es parcial (falta lo del calentamiento y la vuelta a la calma por tiempo), y el tiempo también, porque las estaciones no tienen tiempo.
- **Lo que se guarda:** `target_distance_km` y `target_duration_min` quedan **vacíos**, salvo que el entrenador escriba un total previsto («≈ 1 h 30 min»). Así Strava, la temporada y los avisos no se creen que es una sesión de 15 minutos.

**5. Estaciones en EMOM** (un ejercicio por minuto, alternando):

```json
{
  "mode": "structured", "version": 2, "sport": "hybrid", "trainingType": "hybrid", "sessionType": "circuito",
  "description": "",
  "sections": [
    { "id": "sec-wu", "kind": "warmup", "items": [
      { "id": "st-1", "type": "station", "exercise": { "name": "Remoergómetro", "catalog_id": null },
        "duration": { "type": "time", "value": 480 }, "targets": [ { "type": "rpe", "min": 3, "max": 3 } ] } ] },
    { "id": "sec-main", "kind": "main", "items": [
      { "id": "rep-1", "type": "repeat", "format": "emom", "times": 6, "interval_s": 60, "interval_scope": "step", "skip_last_recovery": false, "items": [
        { "id": "st-2", "type": "station", "exercise": { "name": "Remoergómetro", "catalog_id": null }, "duration": { "type": "calories", "value": 15 } },
        { "id": "st-3", "type": "station", "exercise": { "name": "Wall balls", "catalog_id": null }, "duration": { "type": "reps", "value": 12 }, "load": { "kg": 6 }, "height_m": 3 } ] } ] },
    { "id": "sec-cd", "kind": "cooldown", "items": [
      { "id": "st-4", "type": "active", "duration": { "type": "time", "value": 300 } } ] }
  ]
}
```

Con `interval_scope: "step"` cada paso ocupa su ventana: 6 rondas × 2 pasos × 60 s = 12 min exactos. Con `"round"` (todos en el mismo minuto) serían 6 × 60 s = 6 min. Total de la sesión: 8 + 12 + 5 = 25 min exactos.

**Texto libre** (no cambia; el campo `sport` es opcional):

```json
{ "mode": "free_text", "sport": "run", "trainingType": "rodaje", "sessionType": "rodaje",
  "description": "45' suaves + 6 rectas de 20\"", "notes": "", "blocks": [] }
```

En texto libre `description` es el entrenamiento; no hay un campo aparte de indicaciones.

### 3.5 Lectura retrocompatible de todo lo guardado

Hay una sola función, `readCardioPlan(entrada)` en `plan-model.js`, que devuelve `{ source, plan, message, freeText }` y que usan todos los lectores. La entrada es siempre `cardioPlanInput(fila)` (§5.1).

| Lo guardado (producción hoy) | Cuántas | `source` | Qué se pinta |
|---|---|---|---|
| `structure.mode = structured` + `version: 2` + `sections` | 0 (nuevas) | `steps` | los pasos |
| `structure.mode = structured` + bloques v1 nativos (en `planned_structure` o, si está vacío, en `structure`) | 71 (244 bloques: warmup 54, continuous 51, cooldown 53, intervals 33, station 53). En 1 de ellas `planned_structure` es `[]` y los bloques están en `structure` | `blocks_v1` | los bloques convertidos a v2 al leer, sin escribir nada |
| `structure.mode = structured` con bloques que no se reconocen | 0 | `blocks_v1` | cada bloque desconocido pasa a un paso `other` con su texto; nunca se vacía el plan |
| `structure.mode = free_text` | 326 | `text` | `description` |
| `free_text` con `planned_structure` de bloques antiguos (`distance_km`, `duration_min`, `type: other`) | 3 | `text` | se ignoran los bloques, como hoy |
| sin `mode`, con `blocks: []` o sin `blocks` (muchas de Strava) | 302 | `text` o `empty` | `description` de la columna si la hay |
| `planned_structure` como array (formato antiguo) | 0 con contenido | `blocks_v1` | igual que v1 |

**Conversión de v1 a v2** (`fromV1Blocks`, pura y determinista):

- **Bloque → bloque de sesión.**
  - `warmup`, o un `continuous` cuya etiqueta contenga «calent», va a Calentamiento.
  - `cooldown`, o una etiqueta con «vuelta a la calma», «vuelta calma» o «enfriamiento», va a Vuelta a la calma.
  - El resto va a Parte principal.
  - Los bloques seguidos del mismo tipo se agrupan. Al leer se admite cualquier orden.
- **`warmup`, `continuous` y `cooldown` → paso `active`.**
  - Duración: la distancia si hay `distance` (km × 1000); si no, el tiempo si hay `duration` (min × 60); si no, `open`. **Si hay las dos**, la duración es la distancia y el tiempo pasa a objetivo `time`.
  - Objetivos: `targetPace` (o el antiguo `intensity`) → ritmo, `targetHR` → pulso o zona, `targetRpe` → esfuerzo.
  - `description` y `notes` → `notes` del paso.
  - `label` → `label` solo si no es una etiqueta por defecto: «Calentamiento», «Continuo», «Series», «Bloque principal», «Principal», «Vuelta a la calma», «Vuelta calma», «Enfriamiento», «Estación» o «Estacion».
- **`intervals` → `repeat { times: sets, skip_last_recovery: !restAfterLastRep, title: etiqueta propia, notes: description }`**, con:
  - Un paso de trabajo `active` hecho con `workDistance` o `workDuration` (misma regla para las dos magnitudes) y con `workTargetPace`, `workTargetHR` y `workTargetRpe` (o `workIntensity`).
  - Si hay `restDuration` o `restDistance`, un paso de recuperación: `rest` si `restType` es `passive`; `recovery` si es `active` o si no consta, porque un registro antiguo sin tipo no se da por parado. Duración con la misma regla y `restTargetPace` como objetivo.
- **`station`.**
  - En una sesión híbrida: un paso `station` sin ejercicio, con su duración y objetivos y con `notes` = `description`, conservando los saltos de línea.
  - En otro deporte (las 19 pausas «Caminar 1 min 30 s…» de 5 rodajes): un paso `other`. La `description` va en `label` si tiene 60 caracteres o menos y en `notes` si es más larga.
- **Unidades:** km × 1000 y min × 60, redondeados al segundo (0,3333 min pasa a 20 s).
- **v1 sin estimación guardada.** Para los totales de las filas v1, `target_distance_km` y `target_duration_min` cuentan como `declared` cuando el cálculo de los bloques no está completo. Hoy esos campos los escribe el entrenador o son totales completos, así que «Umbral 3 × 3 km» se sigue viendo con sus 13 km («≈ 13 km»).

**Lectura de los textos de objetivo** (`parseLegacyTarget(texto, familia, deporte)`). Solo se rellenan cifras si se entiende **todo** el texto. Si no, se guarda tal cual en `{ type: "text" }`, con la familia como pista para la etiqueta. El original se conserva siempre en `text`.

| Texto real | Campo | Resultado |
|---|---|---|
| `<145`, `≤155 ppm`, `< 160` | pulso | `{hr, max}` |
| `>150` | pulso | `{hr, min}` |
| `162-166 (techo 168)` | pulso | `{hr, min:162, max:166, note:"techo 168"}` |
| `160–168 ppm; techo orientativo 170 ppm` | pulso | `{hr, min:160, max:168, note:"techo orientativo 170 ppm"}` |
| `Z2`, `Z1–Z2`, `zona 3` | pulso | `{zone, metric:"hr", min, max}` |
| `4:24-4:28/km`, `4:25–4:30/km` | ritmo | `{pace, min:264, max:268, per_m:1000}` (se acepta guion o raya) |
| `6:00` en carrera, `1:45` en natación | ritmo | `{pace, min=max, per_m:1000 o 100}` |
| `1:55/500 m` | ritmo | `{pace, per_m:500}` |
| `suave`, `trote suave`, `Por FC y sensaciones, no ritmo fijo` | cualquiera | `{text}` |
| `2/10`, `1–2`, `6–7/10`, `3-4/10` | esfuerzo | `{rpe, min, max}` |
| `230-250 W`, `88-94% FTP`, `85-90 rpm`, `28-30 km/h` | cualquiera | potencia, potencia en % FTP, cadencia, velocidad |

**Indicaciones en las sesiones v1** (§5.4). El atleta ve la indicación general (`structure.description`, y si no la columna `description`), salvo en dos casos que se detectan **por igualdad exacta** (no por llevar «·»):

- **Resumen automático del editor web antiguo:** igual al resultado de `summarizeCardioStructure` sobre los bloques. Esa función **queda congelada** (§6.1).
- **Descripciones de los bloques unidas** con saltos de línea, que es lo que escribía el MCP cuando no recibía descripción.

Cifras de producción (71 sesiones por bloques, 25 futuras), comprobadas pasando sus bloques por la función actual:

| Caso | Sesiones | Futuras | Qué pasa |
|---|---|---|---|
| Igual al resumen automático: 3 de varios bloques (las que llevan «·») y 3 de un solo bloque (textos cortos como «10 km @ 5:00/km») | 6 | 1 (de un bloque, corta) | se oculta; el atleta ve los pasos |
| Igual a las descripciones de bloques unidas | 13 | 0 | se oculta; las descripciones siguen en cada paso |
| Indicación escrita de verdad | 52 | 24 | **pasa a verse**. Incluye los 5 híbridos futuros «JUEVES · DÍA HÍBRIDO…» y 2 de natación que llevan «·» pero no son resúmenes |
| … de ellas, repiten la sesión entera (nombran calentamiento y vuelta a la calma o total) | 27 | 15 | se ven, plegadas si son largas; Alberto las repasa antes (§12) |
| … de ellas, de más de 250 caracteres | 22 | 15 | se pliegan con «Ver todas las indicaciones» |

Al editar una sesión v1, el editor y el MCP cargan `readCardioPlan().message` (ya filtrado), **nunca la columna en crudo**. Así, al guardar en v2, un resumen antiguo no se convierte en «Indicaciones» ni duplica las notas de los pasos.

### 3.6 Sombra v1 (`blocks`)

`toLegacyBlocks(plan)`, pura, se escribe en cada guardado v2:
- **Paso de primer nivel → un bloque:** `warmup` o `cooldown` según su bloque de sesión, `station` si es estación y `continuous` en el resto. Lleva `distance` en km, `duration` en min, los objetivos como texto con el formato de §5.3, y `description` = la nota o la etiqueta del paso.
- **Repetición de un nivel** con un paso de trabajo y, como mucho, uno de recuperación o descanso → `intervals`, con `restAfterLastRep = !skip_last_recovery`.
- **El resto** (repeticiones anidadas, varios pasos, EMOM o AMRAP) se despliega en bloques seguidos. Si salen más de 30, el grupo pasa a ser un único bloque con su texto y su tiempo estimado.
- **`isNativeBlock`:** todos los bloques generados lo pasan; si un bloque no tiene cifras, lleva `notes` con el texto.

La sombra solo sirve para que **un lector antiguo pinte** algo razonable. Editar una sesión v2 con código antiguo la degradaría a la sombra; por eso el editor antiguo las abre en solo lectura (§6.2). Se puede retirar más adelante, en una tarea de limpieza.

---

## 4. Totales

### 4.1 Cálculo (`plan-totals.js`, función pura `computePlanEstimate(plan, context?)`)

1. **Desplegar** las repeticiones.
   - En rondas y por tiempo: los pasos × `times`, quitando en la última vuelta los pasos finales de recuperación o descanso si `skip_last_recovery`.
   - En rondas con `interval_s` («salida cada»): el tiempo es exacto, `times × interval_s`.
   - En EMOM: el tiempo es exacto, `times × nº de pasos × interval_s` si `interval_scope` es `step` y `times × interval_s` si es `round`.
   - En AMRAP: el tiempo es exacto (`time_cap_s`) y la distancia queda desconocida.
2. **Tiempo de cada paso.**
   - Duración en tiempo: exacto.
   - Objetivo `time`: el punto medio; exacto si `min = max` y estimado si es un rango.
   - Distancia con ritmo o velocidad: estimado, con el punto medio del rango.
   - Distancia con zona de ritmo y contexto: estimado.
   - Distancia en un **paso suave** (abajo) con el ritmo suave del contexto: estimado.
   - Repeticiones, calorías, «libre», «hasta bajar de X ppm» y cualquier paso que no cumpla lo anterior: desconocido.
3. **Distancia de cada paso.**
   - Duración en distancia: exacta. Descanso: 0 m.
   - Tiempo con ritmo, velocidad o zona de ritmo y contexto: estimada.
   - Tiempo en un **paso suave** con el ritmo suave del contexto: estimada.
   - En **estaciones**, los metros van a `station_distance_m` y nunca a la distancia de la sesión.
   - Si no, desconocida. En bici no se usa nunca el ritmo suave: solo la velocidad.
4. **Paso suave.** Solo estos pasos se estiman con el ritmo suave del atleta:
   - pasos del calentamiento o de la vuelta a la calma;
   - pasos de recuperación;
   - pasos activos con zona 1 o 2 (de pulso o de ritmo);
   - pasos activos con un techo de pulso («por debajo de X») igual o inferior al límite alto de la zona 2 del contexto;
   - pasos activos con un texto suave reconocido (§2.3).

   Un trabajo sin dato (por ejemplo, «1 km · ritmo de competición» en Hyrox o un «1 km» de series sin objetivo) queda **desconocido**: no se estima con ritmo de rodaje.
5. **Estado de cada total**: `exact` si todo es exacto; `estimated` si todo se conoce y algo es estimado; `partial` si hay una parte conocida y otra no; `none` si no se conoce nada.

El ritmo suave del atleta es el punto medio de su zona 2 de ritmo (`resolvePaceBounds` en `zones.ts`). Se usa solo si la fila lleva `context` y siempre se marca como estimado. El servidor construye el contexto al guardar, con `buildCardioPlanContext(umbrales)` en `plan-context.ts`, que importa `zones.ts` como hace hoy el MCP. El contexto se guarda en `structure.context`, así que el atleta, el entrenador y el MCP ven la misma cifra. Hoy solo 5 atletas tienen umbrales (todos de pulso y ritmo, ninguno de FTP): para el resto no hay estimaciones con ritmo suave.

### 4.2 Cómo se comunica (textos exactos de `session-view.js`)

Para cada magnitud, el texto sale por este orden:

1. Total calculado **exacto** → «13 km».
2. **Total previsto** del entrenador (`declared` en v2, o `target_*` en las filas v1 con el cálculo incompleto) → «≈ 13 km». En el editor se añade «(previsto)».
3. Total calculado **estimado** → «≈ 13,1 km».
4. **Parcial** → la frase neutra de la tabla.
5. Nada → no se muestra.

| Caso | Distancia | Tiempo | Ejemplo |
|---|---|---|---|
| Todo exacto | `13 km` | `1 h 05 min` | `13 km · 1 h 05 min` |
| Previsto o estimado | `≈ 13 km` | `≈ 1 h 10 min` | `≈ 13 km · ≈ 1 h 10 min` |
| Distancia parcial por pasos por tiempo | `9,6 km + 28 min por tiempo` | — | `9,6 km + 28 min por tiempo · ≈ 1 h 10 min` |
| Distancia parcial por pasos libres | `9,6 km + tramo libre` | — | |
| Híbrido | `8 km de carrera` (con `run_distance_m`) | `≈ 1 h 30 min` si se conoce o está previsto | `8 km de carrera + 8 estaciones` |
| Nada conocido | (no se muestra) | (no se muestra) | se muestra el bloque principal |

Redondeo:
- Distancias de 1 km o más, con un decimal y coma («9,6 km»); por debajo, en metros. Natación, siempre en metros.
- Tiempos exactos, al minuto. Estimados o previstos de 30 min o más, a 5 min.
- Nunca aparecen las palabras «parcial» ni «contabilizados».

En el editor, «¿Cómo se calcula?» abre una línea en lenguaje llano, sin colores de aviso. Por ejemplo: «Las series se calculan con su ritmo (4:26/km). El calentamiento y la vuelta a la calma van por tiempo y no tienen ritmo, así que no sumamos su distancia. Puedes escribir un total previsto».

### 4.3 Campos globales y `target_*`

- **Por pasos:** desaparecen los campos Distancia, Duración y Ritmo. Aparece el **Total previsto** opcional (distancia y tiempo), solo cuando el total calculado de esa magnitud no es exacto.
- **Qué se guarda en `target_distance_km` y `target_duration_min`** (cada magnitud por separado), con esta regla:
  1. total calculado `exact` → ese valor;
  2. si no, el **previsto** si lo hay (y se copia en `structure.declared`);
  3. si no, total `estimated` → ese valor;
  4. si no (`partial` o `none`) → **`null`**. La parte conocida solo vive en `structure.estimate`.
- **Por qué.** Así la temporada, el planificador de bloques con IA, el emparejamiento con Strava, los km planificados de `/summary`, el resumen del MCP y los avisos nunca toman un parcial como total. Es lo mismo que hace hoy el código («la suma parcial no se guardará como total»).
- **Previsto frente a calculado.** Si el total calculado es exacto, el previsto no se ofrece, y el MCP da error si lo contradice (como hoy). Si es estimado y el previsto se aleja más de un 15 %, sale una nota gris en «¿Cómo se calcula?».
- **`target_pace`** se guarda `null` en v2: los ritmos viven en los pasos. Las 2 sesiones con `target_pace` global lo conservan hasta que se vuelvan a guardar.
- **Lectores que usan `target_*` o métricas**, todos pasan por `cardioSessionMetrics(fila)`. Esta función devuelve `{ distanceKm, durationMin, distanceStatus, durationStatus }`, con la misma forma de hoy más los estados, y nunca devuelve un parcial como total:
  - `season-actions.ts` y `season.ts` del MCP;
  - `matchingVolume` de `planning-block-actions.ts`;
  - el emparejamiento de Strava;
  - `src/data/summary.ts`;
  - `get_client_overview` del MCP;
  - `describeCardio` de los avisos.

  Una sesión sin total cuenta como hoy: no suma km.
- **Texto libre:** siguen Distancia (km) y Duración (min), escritas a mano. El ritmo va en el texto, como hoy.
- **MCP en modo por pasos:** `target_distance_km` (o `_m`) y `target_duration_min` son el **total previsto**. Si contradicen un total exacto, el MCP devuelve un error que explica la diferencia. Si el total es estimado y se aleja más de un 15 %, devuelve un aviso.
- **Chip de ritmo.** Solo añade «/km» o «/100 m» si el texto es un ritmo numérico sin unidad. Se acaba el «/km /km».

### 4.4 Validación amable

Bloquean el guardado. El mensaje sale en el paso y el foco se lleva allí:
- «Este paso necesita cuánto dura: distancia, tiempo o libre.»
- «Las veces van de 1 a 100.» / «Indica cada cuánto empieza (EMOM).» / «Indica el tiempo límite (AMRAP).»
- «Un descanso parado no lleva distancia. Si es en movimiento, elige Recuperar.»
- «Una repetición necesita al menos un paso dentro.» / «Solo se puede meter una repetición dentro de otra una vez.» / «En un EMOM o un AMRAP no se pueden meter repeticiones.»
- «Escribe qué ejercicio es la estación.»
- «La sesión tiene demasiados pasos (máximo 60).»

No bloquean y van en gris, en «¿Cómo se calcula?»:
- la distancia que no se conoce;
- el múltiplo de piscina;
- los objetivos escritos como texto que no se han podido leer;
- un previsto alejado del estimado;
- unas indicaciones que parecen repetir los pasos.

Se acaba el aviso naranja.

---

## 5. Fidelidad: lo que ve el entrenador es lo que recibe el atleta

### 5.1 Un solo camino, con la misma fila

```
fila de la BD ──► cardioPlanInput(fila, { audience }) ─┐
borrador del editor ──► preparar (plan-write) ─────────┼─► readCardioPlan ─► buildCardioSessionView(entrada) ─► CardioSessionView
entrada del MCP ──► preparar (plan-write) ─────────────┘     (plan-model)        (session-view.js, puro)              │
                                                                                                                      ├─► <CardioPlanView view>   (atleta, vista previa, Progreso, solo lectura del editor antiguo)
                                                                                                                      ├─► cardioViewToText(view)  (MCP: athlete_view; IA: contexto)
                                                                                                                      ├─► view.metricsText / view.mainSetText (tarjetas del coach y del atleta)
                                                                                                                      └─► cardioNotificationLabel(view)       (aviso «Hoy toca»)
```

- **Columnas.** `plan-model.js` exporta `CARDIO_PLAN_COLUMNS`: `id, name, scheduled_date, activity_type, training_type, description, structure, planned_structure, target_distance_km, target_duration_min, target_pace, coach_notes, notes, source_provider, updated_at`.
- **Quién la usa.** La misma lista la usan:
  - `getWeeklySchedule` (calendario del coach);
  - `client-schedule.ts` (atleta);
  - `scheduled-jobs.ts` (avisos);
  - el MCP: `get_cardio_session`, `list_client_schedule`, `get_client_overview` e historial.
- **Limpieza.** `cardioPlanInput(fila, { audience: 'athlete' | 'coach' })` devuelve un objeto plano con esas columnas. Para el atleta quita `structure.aiPlan` y `planned_structure.aiPlan` (datos internos del bloque IA, que hoy no le llegan). Nadie más digiere la fila: se acaban `description: undefined`, `plannedStructure` y `structure` resuelto a mano.
- **Contexto.** La vista solo usa el `context` **guardado en la fila**:
  - El atleta y el calendario del coach ven exactamente las mismas cifras para la misma fila.
  - Una fila v1 sin contexto no tiene estimaciones de ritmo suave ni cifras de zona en ninguno de los dos lados.
  - La vista previa del editor usa el contexto que se va a guardar: lo da el servidor al abrir el editor (`getCardioEditorContext`) y se reenvía al guardar. Si los umbrales cambian entre medias, manda el del servidor y el editor enseña la vista guardada.
- **Vista previa.** Es `buildCardioSessionView(prepared)`, con la misma función pura que al guardar y sin escribir nada. El atleta ve `buildCardioSessionView(cardioPlanInput(fila guardada))`. Como la preparación es determinista y la fila es su resultado, las dos vistas coinciden. Lo comprueban las pruebas de §5.6.
- **Sin textos propios.** `<CardioPlanView>` solo pinta lo que le llega en `view`. No calcula nada ni tiene textos propios, salvo las cabeceras fijas («Indicaciones», «Notas del entrenador» y «Ver todas las indicaciones»).

### 5.2 Estilos propios del componente

El aspecto del atleta hoy depende de su armazón (selectores `html:has(.app-mobile-shell) .app-mobile-main .bg-card…` de `athlete-premium.css`). El modo oscuro cuelga de `html.dark:has(...)`. Dentro de un diálogo del coach eso no aplica. Por eso:

- `CardioPlanView` no usa clases de shadcn (`bg-card`, `border`…) ni depende de `.app-mobile-shell` ni de `.coach-shell`. Usa sus propias clases (`.nt-cv`, `.nt-cv-row`…) y tokens propios (`--cv-surface`, `--cv-ink`, `--cv-muted`, `--cv-line`, los de deporte y los de intensidad). Los tokens se definen en `nt-premium.css`:
  - `.nt-cv` lleva los valores claros;
  - `html.dark .nt-cv` lleva los oscuros;
  - `.nt-cv[data-theme="light"]` y `.nt-cv[data-theme="dark"]` fuerzan un tema, con más especificidad que `html.dark .nt-cv`.
- La ficha del atleta, la vista previa, el Progreso del coach y la vista de solo lectura del editor antiguo usan el mismo `CardioPlanView`. El interruptor claro/oscuro de la vista previa solo cambia `data-theme`.
- Lo que rodea al componente (cabecera de la hoja, «Tu registro») sigue con el estilo de cada app.
- **Prueba visual:** el banco de pruebas pinta la ficha del atleta y la vista previa con los mismos datos y compara las dos capturas del recuadro del componente, a 375 px y en los dos temas.

### 5.3 Modelo de vista (contrato)

```ts
type CardioSessionView = {
  source: 'steps' | 'blocks_v1' | 'text' | 'empty'
  category: { sport: string; sportLabel: string; sessionType: string | null; label: string; icon: string; tone: string }
  title: string                       // name o el nombre sugerido
  metricsText: string | null          // «≈ 13 km · ≈ 1 h 10 min»
  mainSetText: string | null          // «3 × 3 km a 4:24–4:28/km», «8 km de carrera + 8 estaciones»
  message: string | null              // Indicaciones (§5.5)
  messageLong: boolean                // más de unos 250 caracteres: se pliega
  freeText: string | null             // modo texto libre
  sections: Array<{ id: string; kind: 'warmup' | 'main' | 'cooldown'; title: string; totalText: string | null; rows: Row[] }>
  notes: string | null                // coach_notes || notes || structure.notes
  chart: Array<{ weight: number; level: 0 | 1 | 2 | 3 | 4 | 5; tone: string }>
  estimate: Estimate | null
  totals: { distance: { text: string | null; status: string; declared: boolean }; duration: { text: string | null; status: string; declared: boolean } }
}
type Row =
  | { kind: 'step'; id: string; tone: string; level: number; label: string | null; main: string; targets: string[]; note: string | null }
  | { kind: 'repeat'; id: string; header: string; footer: string | null; rows: Row[]; note: string | null }
```

### 5.4 Reglas de texto (una sola implementación, en `plan-format.js` y `plan-targets.js`)

| Elemento | Texto completo (ficha y vista previa) | Texto corto (tarjetas y avisos) |
|---|---|---|
| Tiempo | `20 s`, `18 min`, `1 min 30 s`, `1 h 05 min` | igual |
| Distancia | `400 m`, `3 km`, `1,5 km`; natación siempre `1200 m` | igual |
| Ritmo | `a 4:24–4:28/km`, `a 1:45/100 m`, `a 1:55/500 m` | `4:24–4:28/km` |
| Tiempo objetivo | `en 1:42–1:44` | igual |
| Pulso | `pulso 162–166 (techo 168)`, `pulso por debajo de 145`, `pulso por encima de 150` | `162–166 ppm`, `<145 ppm` |
| Zona | `zona 2 de pulso (135–148 ppm)` si la fila tiene contexto; si no, `zona 2 de pulso` | `Z2` |
| Potencia | `230–250 W`, `88–94 % FTP`; sin FTP en el contexto, `% FTP` se pinta sin vatios | igual |
| Velocidad y cadencia | `28–30 km/h`, `85–90 rpm`, `170–180 pasos/min` | igual |
| Esfuerzo | `esfuerzo 6–7 de 10` | `RPE 6–7` |
| Texto | tal cual | tal cual |
| Paso activo | `{distancia o tiempo} {objetivo principal}` y debajo los demás objetivos | |
| Recuperación | `Recupera 300 m en 2 min · trote suave` | |
| Descanso | `Descanso 20 s` | |
| Estación | `Wall balls · 100 rep · 4 kg a 2,7 m`; `Paseo del granjero · 200 m · 2 × 16 kg`; estación antigua sin ejercicio: `Estación · 20 min · esfuerzo 6–7 de 10` y su texto debajo | |
| Libre / hasta pulso | `Sin duración fija`, `hasta bajar de 130 ppm` | |
| Repetición | `3 veces:`; anidada `2 series de:`; con salida `10 veces, salida cada 1:45:`; `EMOM 12 min · un ejercicio por minuto:`; `EMOM 12 min · cada minuto:`; `AMRAP 20 min · máximo de rondas:`; `3 rondas por tiempo (límite 25 min)` | `3 × 3 km`, `2 × (5 × 400 m)`, `10 × 100 m / 1:45`, `4 × (1 km + wall balls)`, `EMOM 12 min` |
| Pie de repetición | `Sin recuperación tras la última` (solo si `skip_last_recovery` y hay recuperación al final) | |
| Nombres de bloque | `Calentamiento`, `Parte principal` (o su título), `Vuelta a la calma` | |
| Etiqueta de categoría | `SERIES · CARRERA`, `HÍBRIDO`, `HYROX · SIMULACIÓN`, `PÁDEL` (Otro) | igual |

Se usan el punto medio «·», la raya «–» para los rangos y la coma decimal. Nunca aparecen «0.3 min», «18'» ni «rec».

### 5.5 Indicaciones y notas

- **Indicaciones** (`structure.description` en modo por pasos): arriba, en un recuadro, tal como las escribió el entrenador o la IA. Si son largas, plegadas con «Ver todas las indicaciones». En v2 nunca se rellenan solas. En v1 se filtran los dos resúmenes automáticos (§3.5).
- **Notas del entrenador**: abajo. Salen de `coach_notes || notes || structure.notes`. El editor las lee de ahí y al guardar escribe las tres, como hoy, para no perder las 31 que solo están en la columna.
- **Nota de paso o de repetición**: en su propia línea, en gris, debajo de las cifras.
- **Columna `description` en v2:** se escribe solo con las indicaciones (puede quedar vacía). No se escribe texto generado, para que ningún lector lo tome por algo escrito por el entrenador. Los lectores antiguos pasan a `metricsText` y `mainSetText` en este mismo proyecto. Tras una vuelta atrás, la sombra da el plan.
- **En el editor nuevo:**
  - En modo por pasos: «Indicaciones para el atleta», y «+ Añadir nota» plegado si está vacío.
  - En texto libre: un solo campo, «Entrenamiento», más las notas.
- **En el editor antiguo** (desde la tanda A): «Indicaciones para el atleta» también en modo estructurado (§6.2).

### 5.6 Notificaciones: texto exacto

Solo cambia el aviso «Hoy toca». `describeCardio` pasa a usar `cardioNotificationLabel(view)`:
- Título: `Hoy toca: {etiqueta}`. Varias sesiones se unen con «, » y « y », como ahora.
- `{etiqueta}`:
  - `{nombre} · {tiempo}` si el tiempo es exacto, previsto o estimado. Exacto: `45 min`; previsto o estimado: `≈ 1 h 10 min`.
  - Si no, `{nombre} · {distancia}`, pero solo si es exacta, prevista o estimada (`13 km` o `≈ 13 km`). Un parcial no vale.
  - Si no, `{nombre}`.
  - Ejemplos: «Hoy toca: Umbral 3 × 3 km · ≈ 1 h 10 min», «Hoy toca: Rodaje · 45 min», «Hoy toca: Simulación Hyrox».
- Cuerpo, sin cambios: «Lo tienes listo en la app. Registra la sesión al terminar.»
- Los avisos de cambio de plan y el resumen de los lunes no cambian. Ningún aviso lleva el detalle de los pasos.
- `scheduled-jobs.ts` pasa a consultar `CARDIO_PLAN_COLUMNS`.

### 5.7 Pruebas de fidelidad

- **Ficheros de prueba** con las formas reales, anonimizadas (solo bloques, sin nombres ni ids):
  - umbral 3 × 3 km con 13 km escritos a mano;
  - natación 6 × 100 con 20 s;
  - híbrido con estaciones de texto;
  - correr y caminar con estaciones;
  - el fartlek antiguo de la web, con un continuo llamado «Calentamiento» y un total parcial guardado;
  - un rodaje con «suave» y otro con «<145»;
  - texto libre, sin modo, y texto libre con bloques antiguos en `planned_structure`;
  - estructurada con `planned_structure = []` y los bloques en `structure`;
  - uno de cada caso de indicación de §3.5 (resumen de varios bloques, resumen de un bloque, descripciones unidas, indicación real, indicación larga que repite la sesión);
  - los 5 ejemplos de §3.4.
- **Para cada fichero se comprueba:**
  1. Ningún dato con valor se pierde: todos los números y textos de v1 aparecen en `cardioViewToText`.
  2. `view(prepare(borrador))` es igual a `view(cardioPlanInput(fila guardada))`, con el mismo contexto.
  3. La vista del calendario del coach y la del atleta salen iguales para la misma fila (`audience` coach y athlete).
  4. La vista previa del MCP es igual a la vista de la fila que escribe el MCP.
  5. Pasar de v1 a v2 y volver a v1 por la sombra mantiene `isNativeBlock` y los totales cuando el plan se puede escribir en v1.
  6. `summarizeCardioStructure` da exactamente el mismo texto que hoy para todos los ficheros v1 (foto fija).
  7. Ninguna sesión de rodaje v1 tiene pasos de nivel 4 o 5 en la barra si no tiene zona dura escrita.
- **Prueba en seco con producción**, sin subir nada al repositorio:
  - Se exportan con un SELECT solo `structure`, `planned_structure`, `description`, `training_type`, `activity_type`, `target_distance_km` y `target_duration_min` de las 699 sesiones, a la carpeta temporal (scratchpad).
  - Se pasan por `buildCardioSessionView`.
  - Se comprueba que no falla ninguna y que no se pierde ningún dato. Se cuentan las indicaciones que pasan a verse (deben salir 52) y los resúmenes ocultos (6 + 13).

---

## 6. Transición: cómo se cambia sin estropear nada

### 6.1 Textos congelados

- `summarizeCardioStructure`, `getCardioStructureLines` y la ruta v1 de `prepareCardioSessionPlan` de `structure.js` **no cambian** en todo el proyecto. Una prueba de foto fija lo vigila (§5.7, punto 6).
- La detección de resúmenes automáticos depende de eso. Si el editor antiguo guarda una sesión sin indicación, la ruta v1 la rellena con el resumen de siempre, que se reconoce y se oculta.
- Los textos nuevos viven en `session-view.js` con nombres nuevos. Los lectores que hoy usan `summarizeCardioStructure` para pintar (resumen del calendario del coach, Progreso) pasan a `metricsText` y `mainSetText` en sus paquetes.

### 6.2 Editor antiguo en la tanda A

El editor antiguo (`CardioSessionForm`) sigue siendo el editor de la web hasta la tanda C, pero en la tanda A se corrige para que deje de estropear las sesiones. La lógica pura va en `legacy-cardio-form.js` para poder probarla:

- **Carga** desde `cardioPlanInput(fila)`. La indicación inicial es `readCardioPlan().message`, ya filtrada, nunca la columna en crudo.
- **Muestra** «Indicaciones para el atleta» también en modo estructurado (opcional). En modo rápido, el campo sigue siendo el entrenamiento.
- **Envía** la indicación escrita. Nunca usa `structuredSummary` como `description`. Si va vacía, la ruta v1 pone el resumen antiguo, que se oculta (§6.1).
- **Al pasar de estructurado a rápido**, el texto se rellena con el resumen de los bloques seguido de las indicaciones.
- **Quita** el recuadro «Resumen estructurado», los chips «contabilizados · parcial», el párrafo técnico y el aviso naranja. En su lugar pone `CardioPlanView` compacto del borrador, con el título «Así lo verá cuando guardes». Los campos globales siguen.
- **Guardián v2.** Si la sesión tiene `structure.version === 2` (escrita por el MCP desde la tanda B), el diálogo se abre **en solo lectura** con `CardioPlanView` y este aviso: «Esta sesión está hecha con el editor nuevo por pasos. Todavía no se puede cambiar aquí: pídeselo a la IA o espera al editor nuevo». Mover, duplicar y borrar desde el calendario siguen funcionando, porque no tocan el plan.
- **Conflictos.** Pasa `updated_at` al abrir y `updateCardioSession` lo comprueba (§1.1).
- **Prueba** (`scripts/cardio-legacy-form.test.mjs`): guardar con la lógica del formulario antiguo una sesión del MCP con indicación la conserva; una con descripciones unidas guarda el resumen antiguo y la vista lo oculta; una v2 no produce nada que guardar.

### 6.3 Orden de escritura

- **Tanda A:** nadie escribe v2. La lectura v2 ya está desplegada (calendario del coach, atleta y guardián).
- **Tanda B:** el MCP empieza a escribir v2. Solo se despliega con la tanda A en producción, porque el guardián tiene que estar antes.
- **Tanda C:** la web empieza a escribir v2.

### 6.4 Volver atrás

- **Web:** solo se vuelve atrás hasta la versión de la tanda A o posterior. Si hiciera falta ir más atrás después de la tanda B, antes se despliega un parche con el guardián. El script guarda 3 imágenes: tras varias subidas, la de la tanda A puede no estar. Una web sin guardián que edite una sesión v2 la rehace desde la sombra y pierde las repeticiones anidadas, los detalles de las estaciones, las indicaciones y `aiPlan`.
- **MCP:** si se vuelve a 0.27.0 con sesiones v2 guardadas, la versión antigua las lee bien por la sombra. Pero al editarlas (`cardioPlanInputFromSession` y `normalizeBlock`) las rehace desde la sombra y las degrada. Mientras dure la vuelta atrás, no se editan sesiones v2 con la IA.
- **Prueba** (WP3): con una copia de las funciones del MCP 0.27.0 (`scripts/legacy/mcp-cardio-plan-0.27.js`) y con la ruta v1 de `structure.js`, la sombra de cada uno de los 5 ejemplos se lee sin errores. Se anota qué se perdería en cada uno.

### 6.5 Editor antiguo como respaldo en la tanda C

Durante la tanda C, el editor nuevo tiene en su menú «Usar el editor anterior», que se recuerda en el navegador. El editor anterior conserva el guardián: abre las sesiones v2 en solo lectura. Se retira en una tarea de limpieza dos semanas después (§13).

---

## 7. Consumidores a actualizar

| Consumidor | Hoy | Cambio | Paquete |
|---|---|---|---|
| `src/lib/cardio/structure.js` | contrato común v1 | `cardioSessionMetrics` lee v2 (`estimate`) y v1, devuelve estados y nunca un parcial como total. `resolveCardioPlanForDisplay` y `hasRenderableCardioBlocks` siguen igual (en v2 ven la sombra, que es lo que necesitan los lectores antiguos). `summarizeCardioStructure`, `getCardioStructureLines` y la ruta v1 de `prepareCardioSessionPlan` **congelados** | WP1 |
| `display-kind.js` | Híbrido y Otro → running | envuelve `resolveCardioCategory`; devuelve también `hybrid` y `other` | WP1 |
| `analysis.js` (Strava) | `expandPlannedSegments` solo v1 | despliega v2 con `expandSteps`; las estaciones se marcan `station` y no se emparejan con vueltas; los objetivos usan el texto común | WP1 |
| `planning-card-summary.js` | km / min | `metricsText` de la vista | WP1 |
| Ficha del atleta, tarjeta, calendario, resumen semanal, `client-schedule.ts`, `PlanningPageClient`, `RunningPageClient`, `RunningDayCard`, `StravaPendingFeedback` y `src/data/summary.ts` | formateadores propios, `target_*` y la fila digerida | `cardioPlanInput` y `CardioPlanView`, `metricsText` y la categoría; «Tu registro» según el deporte; `/summary` con `cardioSessionMetrics` | WP2 |
| Escritura v2 (`plan-write.js`, `plan-presets.js`, `plan-context.ts`) | — | preparar v2 (validar, estimar, `target_*` según §4.3, `declared`, sombra, fusión por id, claves desconocidas); esqueletos; contexto de umbrales | WP3 |
| MCP | v1, descripción por bloque obligatoria, plan en crudo en historial y lista | §8 | WP3 |
| Editor nuevo (componentes) | — | §1.1, sin llamadas al servidor: recibe y devuelve datos | WP4 |
| Editor antiguo (`CardioSessionForm`) | sustituye la indicación por el resumen | tanda A: §6.2. Tanda C: envoltorio que abre el editor nuevo, con el antiguo como respaldo | WP5 |
| Calendario del coach (`PlanningTab`, `getWeeklySchedule`, `src/types/planning.ts`) | 3 colores, emojis, «Rodaje» para Strava, fila digerida, diálogo de 600 px | tanda A: `CARDIO_PLAN_COLUMNS`, `plan_input` en `UnifiedCalendarItem`, taxonomía, tokens, `metricsText` y `mainSetText`, sin emojis ni `backdrop-blur`, «≈» en «Carga de la semana». Tanda C: diálogo nuevo | WP5 |
| Acciones de servidor (`planning-actions.ts`) | v1; sin comprobar cambios entre medias; duplicar no copia el tipo | tanda A: `updateCardioSession` con `expectedUpdatedAt`; duplicar copia `activity_type`, `training_type` y `coach_notes`. Tanda C: crear y editar en v2 con `plan-write` y contexto; `getCardioEditorContext` | WP5 |
| Diálogo de añadir (`PlanningAddSessionDialog`) | plantillas con `blocksToText` | tanda C: Híbrido como deporte, sin paso de plantilla si no hay, plantillas v2 por el editor; se borra `blocksToText` | WP5 |
| Progreso (`CardioProgressView`) | `summarizeCardioStructure` y líneas | `CardioPlanView` compacto (tanda A) | WP5 |
| Plantillas (CardioTemplateDialog, CardioSessionBuilder, TemplatesTable, AITemplateDialog, la ruta generate-template) | solo texto, 6 tipos, sin enlace | el mismo editor y v2 en `training_templates.structure`; la tabla enlaza las plantillas de cardio; se borran los `blocksToText`. Hay 0 plantillas de cardio en producción, así que no hay nada que migrar (tanda C) | WP5 |
| IA web (generate-weekly-planning, PlanningAIWeeklyDialog, planning-block-actions, PlanningAIBlockDialog) | texto libre con 7 tipos y `hybridSessions` | sigue en texto libre, con la lista de tipos y `cardioStorageFields` de la taxonomía (tanda A); `matchingVolume` con `cardioSessionMetrics`; se conserva `aiPlan` | WP5 |
| Contexto de NextIA (`nextia-athlete-context.ts`) | solo `target_*` | añade `mainSetText` y `metricsText` (tanda A) | WP5 |
| Avisos (`athlete-plan-copy.js`, `scheduled-jobs.ts`) | nombre + `target_*` | §5.6 (tanda A) | WP5 |
| Strava (`client.ts`) | `compatibleActivity` con regex sobre varios campos; puntuación con `target_*` | la compatibilidad y la puntuación pasan a `src/lib/strava/plan-match.js` (puro, con pruebas): `resolveCardioCategory`, los híbridos no se emparejan con carreras y se usa `cardioSessionMetrics` (tanda A) | WP5 |
| Temporada y analítica (`season-actions.ts`, `season.ts`, `volume.js`) | `cardioSessionMetrics` | sin cambios de código; se comprueba con `season-volume.test.mjs` y `season.test.ts` (WP1), con el ejemplo Hyrox | WP1 (pruebas) |

---

## 8. MCP (paridad lectura y escritura), versión 0.28.0

Herramientas `schedule_cardio_session`, `update_cardio_session`, `preview_cardio_session` y `get_cardio_session`. El MCP de producción puede no tener aún la 0.27.0 (superseries, PR #161). En la tanda B se comprueba la versión desplegada y, si el despliegue arrastra la 0.27.0, se avisa al dueño antes.

- **Entrada v2 canónica:** el mismo JSON de §3.2 (`sport`, `session_type`, `description`, `pool_length_m`, `sections` → `items` → pasos y repeticiones), sin `estimate`, `context`, `blocks` ni `version`, y con ids opcionales. Una sola comodidad: `pace.min` y `pace.max` (y los de `time`) admiten «m:ss» además de segundos.
- **Esquema zod no recursivo:** `Section.items` = paso o Repeat1, `Repeat1.items` = paso o Repeat2 y `Repeat2.items` = paso. Así el JSON Schema que ve la IA queda plano y limitado a dos niveles. En EMOM y AMRAP solo se admiten pasos.
- **Esquema estricto** (`strictObject`), para que la IA no invente campos. Cada `type` lleva su `.describe` en español: qué es cada paso, que las estaciones no suman km, qué hacen `skip_last_recovery` e `interval_scope`…
- **Fusión por id** (§3.3). La entrada es estricta, pero lo guardado puede tener claves que el esquema no conoce (de la web, de versiones futuras o `aiPlan`).
  - Al actualizar con `sections`, cada paso o repetición que conserva su id mantiene esas claves.
  - Los pasos que llegan sin id son nuevos y los que faltan se quitan.
  - `update_cardio_session` con `sections` sustituye los pasos, pero no tira lo desconocido de los que siguen.
  - Si se editan solo el nombre, la fecha, las indicaciones o las notas, el plan se conserva **sin volver a prepararlo**.
- **`editable_plan`** (en `get_cardio_session`) lleva **solo claves del esquema**: `sport`, `session_type`, `description` (ya filtrada con `readCardioPlan().message`), `pool_length_m`, `declared` y `sections` con sus ids. No lleva `version`, `trainingType`, `estimate`, `context`, `blocks` ni `aiPlan`. Junto a él va `stored_version: 1 | 2`.
- **Ida y vuelta garantizada:** `get` → `update(editable_plan)` sin cambios deja el mismo JSON guardado en v2. En v1, la sesión pasa a v2 con la misma `athlete_view`.
- **Campos de sesión:** `sport` y `session_type`, o como hoy `activity_type` y `training_type`, interpretados con la taxonomía: `hyrox`, `umbral`, `tirada larga` e `intervals` dejan de acabar en `other`. `description` se describe así: «Indicaciones para el atleta; se le muestran encima de los pasos; no repitas aquí los pasos». `coach_notes` no cambia.
- **`blocks` v1 se sigue aceptando**, como entrada antigua: se convierte a v2 con `fromV1Blocks` y se guarda en v2. `description` deja de ser obligatoria en cada bloque y ya no se copia la etiqueta en ella (se acaba lo de «Calentamiento: 3 km suave Calentamiento»). La descripción de la sesión ya no se rellena con las de los bloques unidas.
- **`target_distance_km` / `_m` y `target_duration_min`** en modo por pasos son el total previsto (§4.3).
- **Esqueletos:** `preview_cardio_session` y `schedule_cardio_session` aceptan `preset: { key, division?, category? }`, con las mismas claves y cantidades que la web, de `plan-presets.js`. Por ejemplo, `{ key: "hyrox_simulation", division: "open", category: "women" }`. La vista previa devuelve el `editable_plan` resultante para que la IA lo ajuste. Los ejercicios se buscan en el catálogo por nombre o alias, como en la web. Así la IA no se inventa las cargas.
- **Salidas:** las cuatro herramientas devuelven `athlete_view` (las líneas de `cardioViewToText`, exactamente lo que verá el atleta), `totals` (`metricsText`, `estimate` y lo guardado en `target_*`) y `warnings`.
- **Contexto:** el MCP lee los umbrales del atleta, reutilizando lo que hace `profile.ts`, y construye `context` con `plan-context.ts`. Sale el mismo número que en la web.
- **Lecturas:**
  - `list_client_schedule` añade `plan_summary` (`mainSetText` + `metricsText`) y deja de devolver `planned_structure` en crudo: devuelve `plan`, igual que `editable_plan`.
  - El historial (`history.ts`) cambia `planned_intervals` por `plan` (igual que `editable_plan`) y `plan_summary`.
  - `get_client_overview` (`index.ts`) añade `plan_summary` y sus `target_*` ya no traen parciales.
  - Todas leen con `CARDIO_PLAN_COLUMNS`.
- **Paridad garantizada por construcción:** web y MCP usan `plan-write.js`, `readCardioPlan` y `buildCardioSessionView` de `src/lib/cardio/*` por import relativo. Esos archivos tienen que seguir siendo JS puro, sin alias `@/` y sin TypeScript. La excepción es `plan-context.ts`, que importa `zones.ts` como hoy `profile.ts`.
- **Pruebas:** `scripts/mcp-cardio-plan.test.mjs` y `cardio.test.ts` comprueban la ida y vuelta y que la vista del MCP es igual a la de la web.
- **Fuera de este proyecto:** las plantillas propias de cardio por el MCP. Hoy ninguna herramienta del MCP lee plantillas y en producción hay 0 de cardio. Va a una tarea aparte (§13).

---

## 9. Paquetes de trabajo

Son cinco. Cada archivo tiene un solo dueño y un paquete no toca archivos de otro: si lo necesita, lo pide al paquete dueño o espera a que termine. WP4 y WP5 tienen dos entregas cada uno, en PR separados, sin cambiar de dueño.

Antes de WP1 se pone la rama al día con `origin/main` (b3f7882, avance directo, sin conflictos). Así todo se escribe contra Next 15.5, React 19 y el MCP 0.27.0.

### WP1. Modelo común de lectura, totales y vista (JS puro) · tanda A

- **Archivos.**
  - Nuevos: `src/lib/cardio/taxonomy.js`, `plan-model.js` (`readCardioPlan`, `fromV1Blocks`, `CARDIO_PLAN_COLUMNS`, `cardioPlanInput`), `plan-targets.js`, `plan-format.js`, `plan-totals.js`, `session-view.js`, `src/types/cardio-plan.ts`, `scripts/fixtures/cardio/`, `scripts/cardio-taxonomy.test.mjs`, `scripts/cardio-plan-model.test.mjs`, `scripts/cardio-plan-totals.test.mjs`, `scripts/cardio-session-view.test.mjs` y `scripts/cardio-dry-run.mjs`.
  - Se modifican: `src/lib/cardio/structure.js` (solo `cardioSessionMetrics`), `display-kind.js`, `planning-card-summary.js`, `analysis.js`, `src/types/templates.ts`, `scripts/cardio-structure.test.mjs`, `cardio-display.test.mjs`, `cardio-analysis.test.mjs`, `cardio-planning-card-summary.test.mjs` y `season-volume.test.mjs`.
- **Alcance.** §2.1–2.5 (menos los esqueletos), §3.1–3.5 (lectura de v1 y v2), §4.1–4.2 y §5.1, 5.3, 5.4 y 5.5 en JS puro. Incluye `cardioNotificationLabel` y `cardioViewToText`. No escribe nada: la preparación v2, la sombra y los esqueletos son de WP3.
- **Hecho cuando:**
  - pasan `node --test scripts/cardio-*.test.mjs scripts/mcp-cardio-plan.test.mjs scripts/season-volume.test.mjs scripts/strava-sport-mapping.test.mjs`, con `mcp-cardio-plan` **sin tocarlo**;
  - pasan `npx -y deno@2.1.4 test --node-modules-dir=none --allow-env --allow-read supabase/functions/nexttrain-mcp/season.test.ts supabase/functions/nexttrain-mcp/cardio.test.ts` sin tocarlos;
  - las pruebas 1, 3, 5, 6 y 7 de §5.7 pasan con todos los ficheros;
  - `('Híbrido','hybrid')` da hybrid y `('Running', trainingType 'other')` da other;
  - los 5 ejemplos de §3.4 se leen y dan los totales del documento;
  - un parcial nunca sale como total en `cardioSessionMetrics` (prueba con el ejemplo Hyrox);
  - la prueba en seco con las 699 sesiones no falla y da 52 indicaciones visibles y 6 + 13 resúmenes ocultos.

### WP2. Componente de vista y pantallas del atleta · tanda A (depende de WP1)

- **Archivos.**
  - Nuevos: `src/components/cardio/CardioPlanView.tsx`, `src/components/cardio/CardioIntensityBar.tsx`, `src/components/cardio/cardio-icons.ts`, `scripts/cardio-view-preview.tsx` y `scripts/cardio-view-browser.mjs`.
  - Se modifican: `src/components/planning/CardioSessionDetail.tsx`, `PlanningDayCard.tsx`, `plan-visuals.tsx`, `WeeklySummary.tsx`, `PlanCalendar.tsx`, `src/components/running/RunningDayCard.tsx`, `src/components/strava/StravaPendingFeedback.tsx`, `src/data/client-schedule.ts`, `src/data/summary.ts`, `app/(app)/planning/PlanningPageClient.tsx`, `app/(app)/running/RunningPageClient.tsx` y `src/styles/nt-premium.css`.
- **Alcance.**
  - `CardioPlanView`, en variante completa y compacta, solo de presentación, con estilos y tokens propios (§5.2), sin cristal ni resplandores.
  - Tokens de deporte e intensidad en `nt-premium.css`.
  - La ficha del atleta pasa a usar el componente: se borran `describeStructuredBlock`, `renderStructuredSummary` y `renderStructure`.
  - `client-schedule.ts` entrega `cardioPlanInput(fila, { audience: 'athlete' })`, y `CalendarItem` lleva `plan_input`.
  - Tarjeta, calendario, resumen semanal, `/running`, Strava pendiente y `/summary` usan la taxonomía, `metricsText` y `cardioSessionMetrics`, con una visual para «Otro».
  - «Tu registro» se adapta al deporte.
  - Banco de pruebas que pinta los ficheros de WP1 sin Supabase.
  - Todo escrito contra React 19.
- **Hecho cuando:**
  - la ficha y la tarjeta pintan todos los ficheros sin perder datos;
  - hay capturas a 375 px y en escritorio, en claro y en oscuro real, revisadas a tamaño real;
  - el componente forzado con `data-theme` se ve igual dentro y fuera del armazón del atleta;
  - no hay scroll horizontal a 375 px;
  - pasan `npx tsc --noEmit -p .` y lint en los archivos tocados;
  - Híbrido se ve como Híbrido, la natación en metros y no sale «/km /km»;
  - las indicaciones largas se pliegan.

### WP3. Escritura v2 y MCP 0.28.0 · tanda B (depende de WP1)

- **Archivos.**
  - Nuevos: `src/lib/cardio/plan-write.js` (`prepareCardioPlan`: v1 por la ruta congelada de `structure.js` y v2 completo), `src/lib/cardio/plan-presets.js`, `src/lib/cardio/plan-context.ts`, `scripts/cardio-plan-write.test.mjs`, `scripts/cardio-plan-presets.test.mjs` y `scripts/legacy/mcp-cardio-plan-0.27.js`.
  - Se modifican: `supabase/functions/nexttrain-mcp/cardio.ts`, `cardio-plan.js`, `cardio.test.ts`, `schedule.ts`, `schedule.test.ts`, `history.ts`, `profile.ts` (solo para reutilizar la lectura de umbrales), `index.ts` (versión 0.28.0 y `plan_summary` en el resumen), `season.ts` (solo si hace falta), `scripts/mcp-cardio-plan.test.mjs` y `docs/nexttrain-mcp.md`.
- **Alcance.**
  - §3.3: validación, límites y fusión por id.
  - §3.6: sombra v1.
  - §4.3: `target_*` y `declared`.
  - Contexto de umbrales (§4.1) y esqueletos con Hyrox (§2.5).
  - El MCP completo de §8.
  - La prueba de vuelta atrás de §6.4.
- **Hecho cuando:**
  - pasan `node --test scripts/cardio-*.test.mjs scripts/mcp-*.test.mjs`, `npx -y deno@2.1.4 test --node-modules-dir=none --allow-env --allow-read supabase/functions/nexttrain-mcp/` y `npx -y deno@2.1.4 check --node-modules-dir=none supabase/functions/nexttrain-mcp/index.ts`;
  - las pruebas 2 y 4 de §5.7 pasan;
  - la ida y vuelta `get` → `update` sin cambios deja el mismo JSON y conserva las claves desconocidas de los pasos que siguen;
  - `athlete_view` es igual a la vista web de la fila;
  - los 5 ejemplos de §3.4 se crean por el MCP, también la simulación Hyrox con `preset`;
  - un parcial deja `target_*` vacío;
  - la documentación está actualizada.

### WP4. Editor por pasos (componentes) · tanda C (depende de WP1, WP2 y WP3)

- **Archivos.**
  - Nuevos: `src/components/coach/cardio-editor/CardioSessionEditor.tsx`, `SportTypePicker.tsx`, `StepList.tsx`, `StepRow.tsx`, `StepSheet.tsx`, `RepeatCard.tsx`, `DurationInput.tsx`, `TargetInput.tsx`, `StationFields.tsx`, `AthletePreview.tsx`, `TotalsBar.tsx`, `StartFromMenu.tsx`, `editor-state.js`, `src/components/coach/workspace/CardioSessionEditorDialog.tsx` y `scripts/cardio-editor-state.test.mjs`.
  - Se modifican (ya existen como banco de pruebas): `scripts/cardio-editor-preview.tsx` y `scripts/cardio-editor-browser.mjs`.
- **Contrato.** `CardioSessionEditorDialog({ open, variant: 'session' | 'template', initial: CardioPlanInput | null, date?, context, templates?, onSave(payload), onClose })`. No llama al servidor: devuelve `{ name, structure, description, coachNotes, declared, expectedUpdatedAt }` y WP5 lo guarda.
- **Entrega 4.1 (carrera, bici, natación, otro):**
  - selector de dos niveles y nombre automático;
  - bloques, pasos y repeticiones de hasta 2 niveles; hoja de paso en móvil y fila en escritorio;
  - objetivos por deporte; «salida cada» y largo de piscina en natación;
  - total previsto y cambio de modo (§1.1);
  - esqueletos de esos deportes y «Empezar desde…»;
  - vista previa con `CardioPlanView` y barra de totales;
  - errores junto al paso;
  - estado con `useReducer` y filas memorizadas;
  - contenedor a pantalla completa en móvil y de dos columnas en escritorio.
- **Entrega 4.2 (híbrido y Hyrox):** estaciones con el catálogo (búsqueda por nombre o alias), formatos EMOM (con `interval_scope`), AMRAP y por tiempo, y esqueletos de Hyrox con división y categoría.
- **Hecho cuando:**
  - cada fichero v1 se abre y se prepara en v2 sin perder bloques, indicaciones ni notas, y al reabrirlo se ve igual (`cardio-editor-state.test.mjs`);
  - la vista del borrador preparado es igual a la de la fila guardada;
  - `cardio-editor-browser.mjs` cubre, a 375 px y en escritorio, en claro y oscuro: Series con una repetición dentro de otra, natación 10 × 100 con salida cada 1:45 y descansos en segundos, cambiar de modo y volver, editar una sesión v1 real; y, en 4.2, simulación Hyrox Open mujer, EMOM alternando y EMOM con todo en el minuto;
  - la captura de la vista previa coincide con la de la ficha del atleta;
  - con la simulación Hyrox no hay retraso al escribir;
  - pasan `npx tsc --noEmit -p .` y lint.

### WP5. Integración en la web del entrenador y resto de consumidores · tandas A y C

- **Archivos.**
  - Se modifican: `src/components/coach/workspace/CardioSessionForm.tsx`, `PlanningTab.tsx`, `PlanningAddSessionDialog.tsx`, `progress/CardioProgressView.tsx`, `src/app/(coach)/coach/workspace/planning-actions.ts`, `planning-block-actions.ts`, `season-actions.ts`, `progress-actions.ts` (solo si hace falta), `src/types/planning.ts`, `src/components/coach/workspace/plan/PlanningAIWeeklyDialog.tsx`, `PlanningAIBlockDialog.tsx`, `src/lib/ai/generate-weekly-planning.ts`, `src/lib/ai/nextia-athlete-context.ts`, `src/components/coach/templates/CardioTemplateDialog.tsx`, `CardioSessionBuilder.tsx`, `TemplatesTable.tsx`, `AITemplateDialog.tsx`, `app/api/ai/generate-template/route.ts`, `src/lib/notifications/athlete-plan-copy.js`, `src/lib/notifications/scheduled-jobs.ts`, `scripts/notifications-phase4.test.mjs` y `src/lib/strava/client.ts`.
  - Nuevos: `src/components/coach/workspace/legacy-cardio-form.js`, `scripts/cardio-legacy-form.test.mjs`, `src/lib/strava/plan-match.js`, `scripts/strava-plan-match.test.mjs` y `scripts/coach-calendar-browser.mjs`.
- **Entrega 5A (tanda A; depende de WP1 y WP2):**
  - editor antiguo corregido y con guardián (§6.2);
  - `getWeeklySchedule` con `CARDIO_PLAN_COLUMNS` y `plan_input` en `UnifiedCalendarItem`;
  - calendario del coach (semana, mes y puntos) con la taxonomía, los tokens, `metricsText` y `mainSetText`, sin emojis ni `backdrop-blur`, Strava por deporte y «≈» en «Carga de la semana»;
  - Progreso con `CardioPlanView` compacto;
  - `updateCardioSession` con `expectedUpdatedAt`; duplicar copia tipo, actividad y notas;
  - IA web con la lista de tipos y `cardioStorageFields` (sigue en texto libre), conservando `aiPlan`; `matchingVolume` con `cardioSessionMetrics`;
  - contexto de NextIA con el resumen del plan;
  - aviso «Hoy toca» (§5.6);
  - emparejamiento de Strava en `plan-match.js`.
- **Entrega 5C (tanda C; depende de WP3 y WP4):**
  - añadir, editar y plantillas abren `CardioSessionEditorDialog`, con «Usar el editor anterior» como respaldo (§6.5);
  - `planning-actions.ts` crea y edita en v2 con `prepareCardioPlan` y el contexto (`getCardioEditorContext`), con fusión por id y comprobación de `updated_at`;
  - plantillas de cardio en v2 (la tabla las enlaza) y se borran las tres copias de `blocksToText`;
  - diálogo de añadir con Híbrido como deporte y sin el paso de plantilla si no hay plantillas.
  - Si la entrega 4.2 no está lista, las sesiones híbridas se siguen abriendo con el editor anterior (v1) o en solo lectura (v2).
- **Hecho cuando:**
  - pasan `cardio-legacy-form.test.mjs` (la indicación del MCP se conserva al guardar con el formulario antiguo), `strava-plan-match.test.mjs` (un Hyrox sin total no se descarta por duración ni se empareja con una carrera) y las pruebas de avisos con «Hoy toca: Umbral 3 × 3 km · ≈ 1 h 10 min»;
  - `coach-calendar-browser.mjs` muestra cada deporte bien, también las sesiones de Strava, en claro y oscuro a tamaño real, y el texto de la tarjeta del coach es igual al del atleta para las mismas filas;
  - (5C) las plantillas de cardio se crean, editan y aplican en v2;
  - (5C) una sesión creada por el MCP se edita en la web y da lo mismo en los dos lados;
  - pasan `node --test scripts/*.test.mjs`, `npx tsc --noEmit -p .` y lint.

### Dependencias

```
WP1 ──► WP2 ──► WP5 (5A)
  │       └──────────┐
  └───► WP3 ──► WP4 ──► WP5 (5C)
```

WP2 y WP3 pueden ir a la vez. WP4 puede empezar con WP2 y WP3 a medias si se apoya en sus contratos, pero no se cierra sin ellos.

---

## 10. Despliegue por tandas

Cada tanda se despliega con el visto bueno de Alberto antes de fusionar. Antes de cada despliegue web: `scripts/deploy-web.sh check`. Ninguna tanda necesita migración.

1. **Tanda A, web: WP1 + WP2 + 5A.**
   - El atleta y el calendario del coach ven lo mismo y bien: vuelve el pulso de las series, se arreglan la recuperación y Híbrido, y desaparece el «/km /km».
   - Se ven las 52 indicaciones (tras el repaso de §12).
   - El editor antiguo deja de sustituir indicaciones y ya enseña la vista del atleta.
   - Nadie escribe v2 todavía.
2. **Tanda B, MCP: WP3 (0.28.0).**
   - Solo con la tanda A en producción.
   - Antes se comprueba si la 0.27.0 ya está desplegada. Si el despliegue arrastra trabajo de otra sesión (superseries), se avisa al dueño.
   - Después se comprueba `athlete_view` con `preview_cardio_session` y un Hyrox con `preset`.
3. **Tanda C, web: WP4 + 5C.**
   - Editor nuevo, plantillas y diálogo de añadir. El editor anterior queda como respaldo.
   - Si la entrega 4.2 va con retraso, la tanda C puede salir en dos: C1 con carrera, bici y natación y C2 con híbrido y Hyrox.

---

## 11. Riesgos y qué probar

| Riesgo | Cómo se evita o se prueba |
|---|---|
| Que se vean mal las 71 sesiones por bloques o las 628 antiguas | Conversión solo en lectura (nada se reescribe), ficheros con las formas reales y prueba en seco con las 699 (§5.7). Un bloque desconocido nunca vacía el plan |
| Que el editor antiguo siga sustituyendo indicaciones o que el resumen deje de reconocerse | `summarizeCardioStructure` congelado con prueba de foto fija; el editor antiguo envía la indicación real desde la tanda A (§6.1 y §6.2) |
| Que el editor antiguo estropee una sesión v2 del MCP | Guardián en solo lectura desde la tanda A, y la tanda B no sale sin ella (§6.2 y §6.3) |
| Volver atrás un despliegue después de guardar sesiones v2 | Web: solo hasta la tanda A o posterior. MCP: no editar sesiones v2 con la IA mientras dure. Prueba con la copia de 0.27.0 y los 5 ejemplos (§6.4) |
| Que un total parcial pase por total (temporada, bloque IA, Strava, `/summary`, MCP, avisos) | `target_*` vacío si es parcial (§4.3); todos los lectores pasan por `cardioSessionMetrics`; pruebas en `season-volume`, `season.test.ts`, `strava-plan-match` y avisos con el ejemplo Hyrox |
| Que el atleta se asuste con estimaciones o colores | Ritmo suave solo en pasos suaves; un trabajo sin dato no se estima; los rodajes nunca en nivel 4 (§2.3 y §4.1); prueba 7 de §5.7 |
| Que el entrenador y el atleta vean cosas distintas | Misma fila (`cardioPlanInput`), contexto solo de la fila y componente con estilos propios; pruebas 2 y 3 de §5.7 y comparación de capturas |
| Que los atletas vean de golpe indicaciones que antes estaban ocultas (52, 24 futuras; 15 futuras repiten la sesión) | Antes de la tanda A, el dueño repasa las 24 futuras y decide si se acortan las 15 (§12). Las largas se pliegan |
| Que cambien los km del resumen semanal y la temporada | Las filas v1 conservan sus `target_*` como previstos. En v2, el previsto del entrenador manda sobre el cálculo no exacto. Se comprueba con `season-volume.test.mjs` y con un repaso de una semana real |
| El MCP desplegado con un modelo distinto del de la web | El MCP se despliega entre la tanda A y la C, y la lectura v2 ya está en la web desde la tanda A |
| Guardados a la vez desde la web y la IA | `updated_at` en la web, como el `expected_updated_at` del MCP |
| Pesos de Hyrox desactualizados | Se avisa en el constructor de que son del reglamento 2024/25 y son editables. Hay que comprobarlos antes de publicar, también los de Mixto |
| Móvil: teclado sobre la hoja, campos con coma y gestos de arrastre | `cardio-editor-browser.mjs` a 375 × 812. Prueba manual en iPhone real con «1,5» y «4:24». Subir y bajar por botones además de arrastrar |
| Modo oscuro real y tamaño real | Capturas de cada pantalla en claro y oscuro a 375 px y en escritorio, revisadas antes de enseñarlas (estándar de la web) |
| Rendimiento con 16 o más pasos | Reducer y filas memorizadas. Con la simulación Hyrox no debe notarse retraso al escribir |
| Accesibilidad | Errores junto al campo con `aria-describedby`, `aria-live` solo en los totales, foco al abrir y cerrar la hoja, contraste de los colores de zona en los dos temas |
| Equipo con poca memoria (8 GB): compilaciones lentas | Pruebas puras con node primero; el banco de pruebas solo con lo imprescindible; parar los servidores al terminar |
| Repositorio público | El documento y los PR no describen nada de permisos ni accesos. Los ficheros de prueba no llevan datos personales |

Qué probar a mano al final de cada tanda (con las cuentas del dueño, sin staging; limpieza según `docs/entorno-de-pruebas.md`):
1. **(A)** Abrir en el calendario del coach la sesión real «Umbral 3 × 3 km» y compararla con lo que ve el atleta: mismo texto («≈ 13 km · ≈ 1 h 10 min»), con indicaciones, pulso, recuperación de 300 m en 2 min y sin la recuperación final. Guardarla con el editor antiguo sin cambios y comprobar que la indicación sigue.
2. **(A)** Aviso «Hoy toca» del día de una sesión estimada: «≈ 1 h 10 min».
3. **(B)** Crear 2 × (5 × 400 m) y una simulación Hyrox con `preset` por el MCP. En la web, el editor antiguo las abre en solo lectura y el atleta las ve bien.
4. **(C)** Editar en la web la sesión del MCP: debe dar lo mismo en los dos lados.
5. **(C)** Crear una simulación Hyrox Open mujer para la semana que viene y revisarla en el móvil del atleta, en claro y oscuro.
6. **(C)** Natación 10 × 100 m con 20 s y otra con salida cada 1:45: en el editor y en el atleta se ve «Descanso 20 s» y «salida cada 1:45», nunca «0.3 min».

---

## 12. Decisiones del dueño

1. **Mostrar al atleta las 52 indicaciones que hoy no ve** (24 futuras; 15 de ellas repiten la sesión entera). Recomendado: sí, plegadas si son largas, después de que Alberto repase las 24 futuras y diga si se acortan las 15. Alternativas: mostrarlas solo en las sesiones nuevas, o no mostrarlas.
2. **Añadir Wall ball, Burpee con salto largo y Zancadas con saco al catálogo común de ejercicios** (escritura en producción). Recomendado: sí. Alternativa: dejarlas como nombre libre en la estación.
3. **Estimar la distancia de los tramos suaves con el ritmo de zona 2 del atleta** (calentamiento, vuelta a la calma, recuperaciones y pasos de zona 1-2), solo si tiene umbrales, siempre con «≈». Hoy son 5 atletas. Recomendado: sí. Alternativa: estimar solo con el ritmo escrito en el paso, y los tramos por tiempo quedan como «+ 28 min por tiempo».
4. **Total previsto opcional** en el modo por pasos («unos 13 km»), que manda sobre un cálculo no exacto y se ve con «≈». Recomendado: sí. Alternativa: sin previsto, y la tarjeta enseña la parte calculada («9,6 km + 28 min por tiempo»).
5. **Colores del calendario: uno por deporte, con el icono según el tipo.** Las series dejan de ser ámbar y pasan al verde de carrera con su icono de rayo. Recomendado: sí. Alternativa: mantener un color por tipo en carrera.
6. **Sesiones del formato nuevo en el editor antiguo** (entre la tanda B y la C): en solo lectura, con el aviso de §6.2. Recomendado: sí. Alternativa: desplegar las tandas B y C seguidas, el mismo día.
7. **Orden de despliegue en tres tandas** (atleta y calendario, MCP, y editor). La tanda C se puede partir en dos si el Hyrox va con retraso. Recomendado: sí. Alternativa: todo junto al final.
8. **Resultados por estación** (parciales de Hyrox, rondas de AMRAP): necesitan una columna nueva, `actual_blocks` jsonb, es decir, una migración. Recomendado: dejarlo para una fase 2, con permiso. Alternativa: incluirlo ahora.

---

## 13. Tareas aparte (fuera de este proyecto)

Se crean en Notion al aprobar el diseño:
- **Temporada y analítica:** «Otro» y «Gimnasio» cuentan como km de carrera (`discipline.js`). Hay que usar la taxonomía; cambia cifras que ve el entrenador.
- **MCP:** leer y aplicar plantillas propias de cardio (hoy ninguna herramienta lee plantillas).
- **Limpieza:** retirar el editor anterior y su opción, dos semanas después de la tanda C.
- **Limpieza:** retirar la sombra v1 cuando no queden lectores antiguos ni copias de vuelta atrás que la necesiten.
- **Fase 2:** resultados por estación (migración `actual_blocks`), si el dueño lo aprueba.
