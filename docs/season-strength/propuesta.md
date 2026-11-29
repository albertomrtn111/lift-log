# Plan de temporada con fuerza: propuesta

Fecha: 2026-11-29 · Tarea: NXT-188 · Base: la versión en producción tras el editor de cardio por pasos (NXT-187) · Estado: **propuesta cerrada con las decisiones de Alberto del 2026-11-29 (§10). Lista para empezar la fase 1. No hay código.**

Parte de leer el código actual (base de datos, web del entrenador, app del atleta y MCP). No se ha consultado la base de datos de producción: las comprobaciones con datos reales que harían falta antes de programar están en el §9.3.

## 0. Resumen

| Lo que se pide | Cómo está hoy | Qué propongo |
|---|---|---|
| Planificar la fuerza en la temporada | La fuerza solo tiene un objetivo: **sesiones por semana** | Tres medidas por semana: **sesiones**, **series** e **intensidad (RIR)**. Más adelante, **series por grupo muscular**, también por semana |
| Bloques, fases y descargas de fuerza | Las fases solo se crean desde la IA y están pensadas para resistencia (base, construcción, taper…). El programa de fuerza prescribe **lo mismo todas las semanas**, así que una descarga no se puede reflejar | Cada fase lleva un **enfoque de fuerza** (hipertrofia, fuerza, potencia…), se edita en la app y se rellena con una plantilla. Después, un **ajuste por semana** del programa que hace el entrenador (por ejemplo, descarga: 60 % de las series y RIR +1) |
| Ver en Planificación cómo va lo planificado y lo hecho frente a la temporada | La tarjeta de temporada solo compara el **objetivo con lo programado**. No enseña lo hecho ni nada de la fuerza salvo sesiones | La tarjeta enseña **objetivo, programado y hecho** de cada disciplina, con avisos cuando el programa no cuadra con la temporada. En la vista de mes, una tira con el estado de cada semana |
| Atleta | No ve nada de la temporada | Nada en las dos primeras fases. En la tercera, un aviso en las semanas que la temporada marca como descarga y, si el entrenador la ha ajustado, las series ajustadas. Nunca las cifras objetivo |
| IA (MCP) | Lee y escribe la temporada; la fuerza, solo en sesiones | Lee y escribe las nuevas medidas con el mismo cálculo que la app, comprueba que el programa encaja con la temporada y propone ajustes, siempre con vista previa |

Lo más importante:

1. **Una sola temporada para todo.** La fuerza es una disciplina más, con las mismas semanas, fases y tipos de semana que el cardio. Sirve igual para un atleta híbrido que para uno que solo hace fuerza.
2. **La temporada dice cuánto y el programa dice cómo.** El programa de fuerza sigue siendo el sitio donde se escriben ejercicios, series, reps y RIR. La temporada marca el objetivo de cada semana y la app compara.
3. **Solo se guarda el objetivo.** Lo programado y lo hecho se calculan al vuelo con las mismas reglas que Analítica y Progreso, para que las cifras cuadren en todas las pantallas y en la IA.
4. **Cambios pequeños en la base de datos.** La primera fase añade tres columnas a tablas que ya existen y no toca las tablas de fuerza.
5. **Cuatro fases.** Las dos primeras solo las nota el entrenador. La tercera la nota el atleta y necesita el visto bueno de Alberto.

Las decisiones están en el §10. Alberto respondió el 2026-11-29: RIR con un número, series por grupo por semana, sin Modo Sala por ahora, tipo de semana común, solo el grupo principal, levantamientos clave en la fase 4, sin tiempo de fuerza y los enfoques propuestos. También, una sola tarjeta en Planificación con objetivo, programado y hecho; una sesión cuenta como hecha si está marcada o tiene alguna serie registrada; el atleta recibe el aviso de semana de descarga, y el ajuste del programa lo hace siempre el entrenador. No queda ninguna decisión abierta.

---

## 1. Cómo está hoy

### 1.1 Plan de temporada (cardio)

- Pestaña **Plan › Temporada** del entrenador. Una temporada activa por atleta, de 1 a 60 semanas, que empieza en lunes y puede apuntar a un evento del calendario (la carrera objetivo).
- Disciplinas: carrera, bici, natación, fuerza y otros. Cada semana tiene un **tipo** (carga, descarga, test, competición o transición) y una nota.
- Objetivo por semana y disciplina: el cardio en **tiempo o km** (la temporada elige una unidad); la fuerza, siempre en **sesiones**.
- La rejilla enseña debajo de cada objetivo lo **programado** (lo que hay en el calendario) y lo **hecho** (sesiones hechas más Strava), en verde si está entre el 90 y el 110 %. Tiene «copiar a la semana siguiente», «copiar a todas» y «reescalar desde aquí».
- Hay **fases** (base, construcción, específico, taper, competición, transición) guardadas en la base de datos, pero la app solo enseña su nombre: se crean desde la IA.
- Las cifras salen de un módulo común (`src/lib/season/volume.js`), que usan la web y el MCP. La disciplina de cada sesión de cardio sale de la taxonomía común del editor de cardio (`seasonSessionDiscipline`), así que carrera, bici y natación cuadran con lo que ven entrenador y atleta.

### 1.2 Fuerza

- **Programa** por atleta, con sus semanas (1 a 52) y fecha de inicio. Solo hay un programa activo; los demás están archivados o en borrador.
- **Días** con su día de la semana por defecto. El calendario genera las sesiones del programa activo semana a semana. El entrenador puede quitar un día solo en una semana.
- **Ejercicios** con series, reps (texto, por ejemplo «8-10»), RIR, descanso, notas, ejercicio de la biblioteca, grupo muscular y superserie.
- **Lo prescrito es igual todas las semanas.** El editor lo dice: «igual en todas las semanas». La app del atleta lee esos valores base. No hay forma de bajar las series en una semana de descarga sin cambiar el programa entero o crear otro.
- **Series registradas** por el atleta: kilos, reps, RIR, si está completada y la fecha real en que se registró (desde el 24-10-2026; antes es estimada).
- **Superseries:** ejercicios seguidos con la misma letra (C1, C2…). Las rondas son el mayor número de series del bloque.
- **Grupos musculares:** una sola lista de 15 grupos. El grupo de un ejercicio sale de la biblioteca o, si no tiene, del grupo que le puso el entrenador. Piernas, Cuerpo completo y Cardio no cuentan para el volumen por grupo.
- **Modo Sala:** las sesiones presenciales guardan sus propias series, con RIR o RPE. Analítica ya junta las series de sala y las de la app.
- **Analítica** ya calcula series, series por semana, tonelaje, e1RM, RIR medio, desviación de RIR y días de fuerza, por semana y grupo muscular.

### 1.3 Planificación

- Vista de semana y de mes del calendario del atleta, con cardio y fuerza.
- En la vista de semana, si hay temporada: tarjeta **«Objetivo de temporada · semana N de M»** con lo programado frente al objetivo de cada disciplina, la fase y el tipo de semana. **No enseña lo hecho.** En la vista de mes no aparece.
- Debajo, la tarjeta **«Carga de la semana»**: sesiones, ejercicios y ejercicios por sesión de fuerza; sesiones, km y minutos de cardio.

### 1.4 Atleta

No ve nada de la temporada. La temporada solo la puede leer el equipo del entrenador.

### 1.5 IA (MCP)

`get_season_plan`, `create_season_plan`, `update_season_plan` y `update_season_weeks`: leen y escriben la temporada con fases, tipos de semana, notas y objetivos por semana, con vista previa (`dry_run`). La fuerza va en sesiones. Usan el mismo módulo de cálculo que la app.

### 1.6 Lo que falta

1. La fuerza solo se mide en sesiones: tres sesiones flojas y tres sesiones duras dan lo mismo.
2. No hay objetivo de intensidad ni de volumen de fuerza.
3. Las fases no se pueden crear ni editar desde la app, y sus tipos no sirven para fuerza.
4. El programa no puede cambiar de una semana a otra, así que las descargas y las progresiones de la temporada no llegan al atleta.
5. Planificación no enseña lo hecho ni avisa cuando lo programado no cuadra con la temporada.
6. La temporada no sabe qué programa de fuerza cubre cada semana.

---

## 2. Qué se planifica en fuerza

### 2.1 Tres niveles

| Nivel | Qué decide el entrenador | Ejemplo |
|---|---|---|
| **Temporada** | Disciplinas, fechas, evento objetivo y volumen de partida | «Hyrox en abril, 16 semanas: carrera y fuerza» |
| **Bloque** (fase) | Enfoque de fuerza, semanas que dura y cada cuánto hay descarga | «Semanas 5 a 10: fuerza máxima, descarga en la 8» |
| **Semana** | Tipo de semana y objetivos: sesiones, series y RIR y, desde la fase 2, series por grupo muscular | «Semana 6: carga, 3 sesiones, 58 series, RIR 1,5; cuádriceps 14, pecho 12» |

El entrenador puede quedarse en el nivel que quiera: una temporada solo con sesiones por semana sigue funcionando igual que hoy.

### 2.2 Medidas de fuerza

| Medida | Qué es | Fase |
|---|---|---|
| **Sesiones** | Sesiones de fuerza de la semana (frecuencia). Es la que ya existe | Ya existe |
| **Series** | Series de trabajo de la semana, de todos los ejercicios | 1 |
| **Intensidad (RIR)** | Cuántas repeticiones se dejan en reserva, de media | 1 |
| **Series por grupo muscular** | Series de la semana para los grupos que elija el entrenador, un número por semana como el total | 2 |
| **Frecuencia por grupo** | Días de la semana en que se trabaja cada grupo. Solo se enseña, sin objetivo | 2 |
| **Levantamientos clave** | e1RM objetivo de 1 a 3 ejercicios al final de un bloque o en una semana de test | 4 |

Lo que no propongo como objetivo:

- **Tonelaje (kg × reps):** depende de la carga y de los ejercicios elegidos; cambiar sentadilla por prensa lo dispara sin que el entrenamiento sea más duro. Se puede enseñar como dato en lo hecho.
- **% del 1RM:** la app no prescribe cargas, solo series, reps y RIR. El atleta elige el peso.
- **Minutos de fuerza:** las sesiones de fuerza no guardan duración. No se miden (decisión 13).

### 2.3 Bloques con enfoque de fuerza

Cada fase de la temporada lleva, además de su tipo actual, un **enfoque de fuerza** opcional. Así un atleta híbrido tiene una sola línea de fases: «Construcción» para la carrera y «Fuerza máxima» para la fuerza, en las mismas semanas.

| Enfoque | Orientación (solo para rellenar la plantilla; el entrenador la cambia) |
|---|---|
| Hipertrofia | Volumen alto, 6-12 reps, RIR 1-3 |
| Fuerza | Volumen medio, 3-6 reps, RIR 1-3 |
| Potencia | Volumen bajo, pocas reps a máxima velocidad, RIR 3 o más |
| Pico | Volumen muy bajo e intensidad alta antes de una competición o un test |
| Mantenimiento | Volumen mínimo para no perder fuerza mientras manda otra disciplina |
| Recuperación | Transición o vuelta tras lesión |

La plantilla rellena las semanas del bloque de una vez: series de partida, cuánto suben por semana, RIR de partida y de llegada, y cada cuánto hay descarga. Si el entrenador pone series de partida por grupo muscular, suben y bajan en la misma proporción que el total. Después se retoca cada semana en la rejilla, como hoy.

### 2.4 Descargas y semanas de test

- El **tipo de semana es común** a todas las disciplinas (como hoy). Si en una semana de descarga el entrenador quiere bajar solo la fuerza, baja los objetivos de fuerza y deja los de carrera.
- Una semana de **descarga** en la temporada con un programa que mantiene las mismas series da un aviso en Temporada y en Planificación (§4.3). En la fase 3 el aviso trae el botón para ajustar esa semana del programa.
- Una semana de **test** puede llevar levantamientos clave (fase 4): la temporada enseña el e1RM conseguido frente al objetivo.

### 2.5 Cómo se cuenta cada medida

Las reglas son las de Analítica y Progreso, para que las cifras coincidan.

| Medida | Objetivo | Programado | Hecho |
|---|---|---|---|
| **Sesiones** | Lo que escribe el entrenador | Sesiones de fuerza del calendario esa semana (programa activo y sesiones añadidas a mano), sin los días quitados | Sesiones marcadas como hechas y días con alguna serie registrada aunque no se marcaran, sin contar dos veces el mismo día (decisión 4). Cambia las cifras de hecho que ya se ven hoy en Temporada |
| **Series** | Lo que escribe el entrenador | Suma de las series prescritas de los días programados esa semana. En una superserie cuenta cada ejercicio: C1 de 3 series y C2 de 3 series son 6 | Series registradas en la app esa semana por su fecha real, con el mismo criterio que Analítica. Las de Modo Sala no cuentan por ahora (decisión 5) |
| **RIR** | Un número de 0 a 5, con medios | RIR prescrito medio, pesado por series. Los ejercicios sin RIR no cuentan | RIR registrado medio |
| **Series por grupo** (fase 2) | Un número por semana y grupo | Series prescritas de los ejercicios de ese grupo | Series registradas de ese grupo |

Lectura de colores, igual que hoy:

- **Sesiones y series:** verde entre el 90 y el 110 % de la referencia, ámbar por debajo, violeta por encima y rojo si no hay nada.
- **RIR:** verde a 0,5 o menos del objetivo, ámbar si queda más lejos del fallo de lo previsto (más suave) y violeta si queda más cerca (más duro).
- **Series por grupo:** como las series, verde entre el 90 y el 110 %.
- La semana en curso se enseña «en curso», sin color de fallo. Una semana futura sin sesiones dice «Sin sesiones aún», como hoy.

Casos especiales:

- **Semanas sin programa:** si ninguna sesión de fuerza cae en esa semana, lo programado es 0 y se lee «Sin programa aún». Un programa en borrador no cuenta porque no está en el calendario.
- **Ejercicios sin grupo:** cuentan en las series totales y salen como «Sin grupo» en el detalle por grupo, para que el entrenador lo corrija.
- **Un ejercicio, un grupo:** el press de banca cuenta para pecho y no para tríceps, como en Analítica (decisión 11).
- **Series de calentamiento:** la app no las distingue. Cuenta lo que el entrenador escribe como series.
- **Total y grupos:** el total de series de la semana es su propio objetivo. Si el entrenador pone grupos, la app le enseña cuánto suman, pero no tienen por qué coincidir: puede haber grupos sin objetivo.
- **Series antiguas:** antes del 24-10-2026 la fecha de una serie es estimada. La temporada lo avisa con un asterisco, como ya hace con las sesiones sin datos.
- **Modo Sala:** las series de sala no cuentan por ahora. En un atleta que entrena también en sala, Analítica enseñará más series que la temporada; la temporada lo indica con «solo entrenos de la app».

---

## 3. Cómo encaja con el cardio

- **La misma temporada, las mismas semanas.** La fuerza ya es una de las disciplinas de la temporada. Solo gana medidas: en vez de una celda (sesiones), tiene tres (sesiones, series y RIR).
- **La unidad de la temporada no cambia.** Sigue siendo tiempo o km para el cardio; la fuerza tiene sus propias medidas.
- **Temporada solo de fuerza.** Si la única disciplina es la fuerza, la gráfica enseña series por semana con la línea de RIR, y el evento objetivo puede ser una competición de fuerza o un test.
- **Híbridos.** La rejilla, la gráfica y Planificación enseñan carrera y fuerza juntas. La IA puede avisar cuando las dos suben a la vez en la misma semana.
- **Programa y bloque, unidos por las fechas.** La temporada no guarda qué programa va en cada bloque: lo deduce de las sesiones del calendario. La rejilla enseña sobre las semanas qué programa las cubre («Fuerza 5x5 · S5-S10»). Para las semanas pasadas manda lo registrado. Así no hay que mantener dos sitios a la vez y cambiar de programa no rompe la temporada.
- **Un solo cálculo.** Las cuentas de fuerza van a un módulo común junto al de cardio (`src/lib/season/`), usado por Temporada, Planificación y el MCP. No se duplica la clasificación de cardio: se sigue usando `cardioSessionMetrics` y `seasonSessionDiscipline`.

---

## 4. Qué ve el entrenador

Los bocetos son orientativos: el diseño final sigue el estilo actual de la app, en claro y oscuro y a tamaño real.

### 4.1 Pestaña Temporada

Las fases y los programas aparecen como dos bandas sobre la rejilla. La columna de Fuerza se divide en tres: sesiones, series y RIR.

```text
Hyrox Madrid · 16 semanas · 5 ene – 26 abr · vas por la semana 6 · ⚑ Hyrox Madrid (26 abr)
[Carrera] [Fuerza]  Objetivo en tiempo

Bloques   ├ Base · Hipertrofia  S1-S4 ┼ Construcción · Fuerza  S5-S10 ┼ Específico · Mantenimiento ┤
Programa  ├ «Hipertrofia A»     S1-S4 ┼ «Fuerza 5x5»           S5-S10 ┼ Sin programa aún           ┤

Semana        │ Carrera       │ Fuerza                                  │
              │ horas         │ Sesiones    Series       RIR            │
──────────────┼───────────────┼─────────────────────────────────────────┼───
S5 · 2 feb    │ [ 3:30 ]      │ [ 3 ]       [ 54 ]       [ 2 ]          │ ⋯
Carga         │ Prog. 3 h 30  │ Prog. 3     Prog. 54     Prog. 2        │
              │ Hecho 3 h 10  │ Hecho 3     Hecho 50     Hecho 2,3      │
──────────────┼───────────────┼─────────────────────────────────────────┼───
S6 · 9 feb    │ [ 3:45 ]      │ [ 3 ]       [ 58 ]       [ 1,5 ]        │ ⋯
ACTUAL · Carga│ Prog. 3 h 45  │ Prog. 3     Prog. 54     Prog. 2        │
              │ Hecho 1 h 20… │ Hecho 1…    Hecho 18…    Hecho 1,8…     │
──────────────┼───────────────┼─────────────────────────────────────────┼───
S7 · 16 feb   │ [ 2:30 ]      │ [ 2 ]       [ 32 ]       [ 3 ]          │ ⋯
Descarga      │ Prog. 2 h 30  │ ⚠ Prog. 3   ⚠ Prog. 54   ⚠ Prog. 2      │
```

- El menú «⋯» de cada semana sigue con «Copiar a la siguiente», «Copiar a todas» y «Reescalar desde aquí»; ahora también copia y reescala las series (el RIR se copia, no se reescala).
- Al tocar una banda de bloque se abre el editor del bloque (fase 2).
- Desde la fase 2, el botón **«Por grupo»** cambia la columna de Fuerza por una columna para cada grupo que el entrenador haya elegido (cuádriceps, pecho…), con un objetivo por semana y las mismas herramientas de copiar y reescalar.
- La gráfica gana el filtro **Fuerza**: barras de series objetivo, marca de lo programado, lo hecho y la línea de RIR. Las semanas de descarga siguen sombreadas.

### 4.2 Crear temporada

El paso de «volumen de partida» pide las tres medidas de fuerza si se marca Fuerza. Todas son opcionales.

```text
Disciplinas   [x] Carrera  [ ] Bici  [ ] Natación  [x] Fuerza  [ ] Otros

Volumen de partida (se copia a todas las semanas y después lo ajustas)
  Carrera   [ 3 ] h por semana
  Fuerza    [ 3 ] sesiones   [ 50 ] series   RIR [ 2 ]
```

### 4.3 Planificación, vista de semana

**Hoy** hay dos tarjetas encima del calendario de la semana:

```text
OBJETIVO DE TEMPORADA · SEMANA 6 DE 16          (solo si el atleta tiene temporada)
Carrera   3 h 45 / 3 h 45   100 % del objetivo
Fuerza    3 / 3 sesiones    100 % del objetivo

CARGA DE LA SEMANA                              (siempre)
Fuerza    3 sesiones · 18 ejercicios · 6 ej/sesión
Cardio    4 sesiones · 32 km · 225 min
```

- La primera compara lo **programado** con el **objetivo** de la temporada. No dice nada de lo que el atleta ya ha hecho.
- La segunda suma lo **programado** en el calendario, sin objetivo y sin lo hecho.
- Las dos repiten lo programado: las 3 h 45 (225 min) de carrera y las 3 sesiones de fuerza salen dos veces.

**Decidido (decisión 7):** cuando el atleta tiene temporada, una sola tarjeta con las tres cifras de cada disciplina: lo que se quería hacer (objetivo), lo que hay en el calendario (programado) y lo que el atleta ya ha hecho (hecho). Sin temporada, se queda «Carga de la semana» como hoy. La barra se llena con lo hecho, la marca es lo programado y el final es el objetivo.

```text
TEMPORADA · SEMANA 6 DE 16 · Construcción · Fuerza          [Carga]   Ver temporada

Carrera                                   Fuerza
▓▓▓▓▓▓░░░░░░░░░│  Hecho 1 h 20            Sesiones  ▓▓▓▓░░░░░░│   1 hecha · 3 programadas · objetivo 3
Prog. 3 h 45 · objetivo 3 h 45 (100 %)    Series    ▓▓▓░░░░░│░   18 hechas · 54 programadas · objetivo 58 (93 %)
                                          RIR       objetivo 1,5 · programado 2 · hecho 1,8
                                          Ver por grupo muscular ›

⚠ «Fuerza 5x5» tiene 54 series esta semana y la temporada pide 58.
```

- Para una semana futura solo hay objetivo y programado. Para una pasada, el color va con lo hecho.
- **Avisos**, como mucho dos y por orden de importancia: semana de descarga con el programa igual; series programadas fuera del 90-110 % del objetivo; RIR programado a más de 0,5 del objetivo; semana sin programa de fuerza.
- Desde la fase 3, el aviso de descarga recuerda al entrenador que el atleta verá «Semana de descarga» esa semana, para que ajuste el programa antes si quiere.
- Lo que se pierde al juntarlas son los ejercicios por sesión de «Carga de la semana». Se pueden enseñar en pequeño debajo de Fuerza (decisión 7).
- El cardio también gana lo hecho en esta tarjeta (decisión 8).

### 4.4 Planificación, vista de mes

Hoy la vista de mes no enseña la temporada. Propongo una tira compacta con una columna por semana, que lleva a la semana al tocarla.

```text
Febrero          S5 · Carga    S6 · Carga    S7 · Descarga   S8 · Carga
Carrera          ✓ 3 h 10      … 1 h 20      — 2 h 30        — 3 h 45
Fuerza · series  ✓ 50/54       … 18/58       ⚠ 54/32         — 58
```

✓ dentro del objetivo · … en curso · ⚠ no cuadra · — futura.

### 4.5 Detalle por grupo muscular (fase 2)

Se abre desde «Ver por grupo muscular». Solo aparecen los grupos con objetivo esa semana y los que tienen series programadas.

```text
Fuerza · series por grupo · semana 6

Grupo          Objetivo   Programado        Hecho      Días
Cuádriceps     14         14  ✓             6 …        2
Isquiotibiales 10          6  ▼ por debajo  2 …        1
Glúteos        10         10  ✓             4 …        2
Pecho          12         12  ✓             6 …        2
Espalda        14         18  ▲ por encima  6 …        2
Sin grupo       —          4                0          1   → Asignar grupo
```

### 4.6 Editor de bloque (fase 2)

```text
Bloque  [ Construcción ▾ ]   Enfoque de fuerza [ Fuerza ▾ ]   Semanas [ S5 ] a [ S10 ]

Rellenar las semanas del bloque
  Series     empiezan en [ 50 ] y suben [ +4 ] por semana
  RIR        de [ 3 ] a [ 1 ]
  Descarga   cada [ 4 ] semanas · al [ 60 ] % de las series · RIR [ +2 ]

Series por grupo en la primera semana (opcional; suben y bajan como el total)
  Cuádriceps                           [ 12 ]
  Pecho                                [ 10 ]
  + Añadir grupo

Vista previa   S5 50 · RIR 3   S6 54 · 2,5   S7 58 · 2   S8 descarga 35 · 4   S9 62 · 1,5   S10 66 · 1
                                                          [ Cancelar ]  [ Rellenar semanas ]
```

Rellenar no borra notas ni tipos de semana puestos a mano sin avisar: si una semana ya tiene objetivos, la vista previa lo marca y pide confirmación.

### 4.7 Ajustar una semana del programa (fase 3)

Lo hace siempre el entrenador: la app avisa de la descarga, pero no cambia el programa sola (decisión 10). Sale desde el aviso de Planificación o desde la rejilla de Temporada.

```text
Ajustar la semana 7 de «Fuerza 5x5»

La temporada marca descarga: 32 series y RIR 3.
El programa tiene esta semana 54 series y RIR 2.

Series   ( ) Igual   (•) Al [ 60 ] %   ( ) Quitar [ 1 ] por ejercicio
RIR      ( ) Igual   (•) Sumar [ 1 ]

Resultado: 33 series · RIR 3. Lo que el atleta ya ha registrado no cambia.
El atleta verá esa semana las series ajustadas y el aviso «Semana de descarga».

                                              [ Cancelar ]  [ Aplicar a la semana 7 ]
```

- El ajuste vale para todos los ejercicios de esa semana. Las series se redondean y nunca bajan de 1. En una superserie se aplica igual a todos sus ejercicios, así que las rondas siguen cuadrando.
- Sirve también para progresiones: «+1 serie por ejercicio» en las semanas 2 y 3 de un bloque.
- Se deshace con «Quitar ajuste», como hoy se restaura un día quitado.

---

## 5. Qué ve el atleta

Decisión 9:

- **Fases 1 y 2: nada.** Todo es del entrenador.
- **Fase 3: aviso de semana de descarga.** En toda semana que la temporada marca como descarga, el atleta ve en Fuerza el aviso «Semana de descarga». Si el entrenador ha ajustado esa semana del programa, ve además las series y el RIR ya ajustados. No ve la temporada, la fase ni la cuenta atrás.
- **Nunca** las cifras objetivo ni los porcentajes de cumplimiento.
- El aviso sale en la fase 3, junto con el ajuste de semana, y no antes. Así el atleta no ve «Semana de descarga» cuando el entrenador todavía no tiene forma de bajarle las series.

```text
Fuerza · Día A                       Semana de descarga
  Sentadilla        3 × 5   RIR 3
  Peso muerto rum.  2 × 8   RIR 3
```

Para el aviso, la app del atleta solo sabrá si su semana es de descarga; nada más de la temporada.

---

## 6. Qué hace la IA (MCP)

La IA hace lo mismo que el entrenador, con las mismas reglas y el mismo cálculo.

**Leer**

- `get_season_plan` devuelve para la fuerza de cada semana sesiones, series y RIR (objetivo, programado y hecho), el programa que la cubre y, desde la fase 2, el enfoque de cada bloque y las series por grupo de cada semana.
- Una lectura de **una semana** con objetivo, programado y hecho de todas las disciplinas y los avisos de Planificación. Es lo que pide la tarea NXT-175 («cómo va la semana») y propongo resolverla con esto.

**Escribir**

- `create_season_plan` y `update_season_weeks`: la fuerza acepta un número, que sigue siendo sesiones como hoy, o las tres medidas: `{ "sessions": 3, "sets": 58, "rir": 1.5 }`. Lo que la IA ya hace hoy no se rompe.
- `update_season_plan`: fases con enfoque de fuerza. `update_season_weeks`, en la fase 2, también series por grupo de cada semana.
- Fase 3: ajustar y quitar el ajuste de una semana del programa, con vista previa.

**Comprobar y proponer**

- Antes de crear o cambiar un programa, lee los objetivos del bloque. Después, comprueba si lo programado cuadra y lo dice.
- En una semana de descarga con el programa igual, se lo dice al entrenador y le propone el ajuste en vista previa. Solo lo aplica si el entrenador se lo pide.
- Al acabar un bloque, propone el programa del siguiente a partir del enfoque y de lo registrado: e1RM, series por grupo y RIR. Se apoya en el análisis de fuerza de la tarea NXT-177.
- Nunca toca series registradas.

Se despliega después de la web en cada fase, como el resto del MCP.

---

## 7. Qué cambia en la base de datos

Detalle técnico. La regla sigue siendo la de hoy: **solo se guarda el objetivo**, y lo programado y lo hecho se calculan. Cada migración se aplica en Supabase con permiso de Alberto, antes de desplegar el código que la usa. Ninguna fase borra ni reescribe datos.

**Fase 1**

- `season_week_targets`: dos columnas nuevas, `target_sets` (entero) y `target_rir` (decimal de 0 a 10). Solo se rellenan en la fila de fuerza; `target_sessions` sigue como está.
- `season_phases`: columna `strength_focus` (hipertrofia, fuerza, potencia, pico, mantenimiento, recuperación o vacío).
- Las funciones que usa el MCP para guardar objetivos y fases aceptan los campos nuevos y siguen aceptando lo de antes.
- Sin tablas nuevas, sin cambios en las tablas de fuerza y sin migrar datos. Los permisos son los de la temporada.

**Fase 2**

- Tabla nueva `season_week_muscle_targets`: semana de la temporada, grupo muscular (de la lista común) y series objetivo. Una fila por semana y grupo; se borra con su semana. Los permisos, los de la temporada.

**Fase 3**

- Tabla nueva de ajustes por semana del programa: programa, semana, cómo cambian las series (porcentaje o series por ejercicio), cuánto cambia el RIR y una nota. Una fila por programa y semana, con el mismo patrón que los días quitados de una semana. La lee la app del atleta para enseñar las series ajustadas.
- Lectura limitada para el atleta: solo si la semana en curso es de descarga en su temporada, sin abrirle nada más.

**Fase 4**

- Tabla de levantamientos clave: temporada, ejercicio de la biblioteca, semana y e1RM objetivo.

---

## 8. Fases de entrega

| Fase | Qué trae | Quién lo nota | Tamaño |
|---|---|---|---|
| **1 · Fuerza con series e intensidad** | Sesiones, series y RIR por semana en Temporada y en Crear temporada. Planificación con objetivo, programado y hecho de todas las disciplinas, y avisos. Vista de mes con la tira de semanas. MCP: leer y escribir las tres medidas y la lectura de una semana (NXT-175) | Solo el entrenador | Mediano |
| **2 · Bloques y grupos musculares** | Fases editables en la app con enfoque de fuerza. Plantilla para rellenar un bloque. Bandas de bloques y programas en Temporada. Series por grupo muscular por semana, con su vista «Por grupo» en Temporada y su detalle en Planificación. MCP: fases y grupos | Solo el entrenador | Mediano |
| **3 · Del plan al programa** | El entrenador ajusta una semana del programa (descargas y progresiones). El atleta ve las series ajustadas y el aviso de descarga. MCP: ajustar con vista previa, solo si el entrenador lo pide | **Atletas y entrenadores** (necesita el visto bueno de Alberto) | Grande |
| **4 · IA y marcas** | Levantamientos clave con e1RM objetivo y semanas de test. La IA propone la temporada de fuerza y el siguiente bloque a partir de lo registrado (con NXT-177) | Entrenador | Mediano |

Cada fase se cierra cuando está desplegada y comprobada en producción con una cuenta de prueba (`docs/entorno-de-pruebas.md`), y se despliega junto con otros cambios pendientes, no sola.

**Hecho cuando**, fase 1: un entrenador pone 58 series y RIR 1,5 en una semana, ve en Planificación lo programado y lo hecho con esas cifras, y las cifras coinciden con las de Analítica y con lo que devuelve la IA.

---

## 9. Riesgos

### 9.1 Que las cifras no cuadren

Es el riesgo principal: Temporada, Planificación, Analítica, Progreso y la IA enseñarían series distintas. Se evita con un solo módulo de cálculo con pruebas, que usen la web y el MCP, y con las mismas reglas de serie registrada, fecha real y grupo muscular que Analítica (§2.5). La única diferencia a propósito son las series de Modo Sala, que la temporada no cuenta por ahora y lo indica.

### 9.2 Que la temporada pida algo que el programa no puede dar

Hasta la fase 3 el programa es igual todas las semanas, así que las descargas de la temporada saldrán siempre como aviso. Es correcto (el aviso es verdad), pero puede cansar. Por eso los avisos se limitan a dos por semana y la fase 3 trae el ajuste.

### 9.3 Comprobaciones con datos reales antes de programar

Consultas de solo lectura, con cifras agregadas y sin datos personales:

- Cuántas temporadas activas incluyen fuerza y cuántas tienen fases.
- Qué parte de los ejercicios de programas activos no tiene grupo muscular o no tiene RIR (si son muchos, el RIR programado y el detalle por grupo saldrán pobres).
- Cuántas semanas tienen series registradas sin la sesión marcada como hecha (para saber cuánto cambian las cifras de hecho con la decisión 4).
- Cuántos atletas combinan programa de fuerza y Modo Sala (a ellos les saldrá el aviso de que las series de sala no cuentan).

### 9.4 Rendimiento

La temporada ya lee todas sus semanas de una vez. Añadir las series registradas puede ser mucho en temporadas largas. Se leerán solo las semanas pasadas y la actual, y lo programado sale de los ejercicios del programa, que son pocos. Nada se recalcula en bucle ni en segundo plano.

---

## 10. Decisiones

Respuestas de Alberto del 2026-11-29.

### Decididas

| # | Decisión | Respuesta |
|---|---|---|
| 1 | Intensidad: RIR o RPE | **RIR** |
| 2 | Objetivo de RIR: un número o un rango | **Un número**, con medios (1,5) |
| 3 | Series por grupo muscular: rango por bloque o número por semana | **Número por semana** |
| 4 | Qué cuenta como sesión de fuerza hecha | **Marcada como hecha o con alguna serie registrada ese día**, sin contarla dos veces |
| 5 | Contar las series de Modo Sala | **No, por ahora** |
| 6 | Tipo de semana común o propio de la fuerza | **Común** a todas las disciplinas |
| 7 | Tarjetas de Planificación | **Una sola tarjeta** con objetivo, programado y hecho cuando hay temporada; sin temporada, «Carga de la semana» como hoy (§4.3) |
| 8 | Lo hecho del cardio en Planificación | **Sí**, en esa misma tarjeta |
| 9 | Qué ve el atleta | **Nada en las fases 1 y 2.** En la 3, el aviso «Semana de descarga» en las semanas que la temporada marca como descarga y, si el entrenador la ha ajustado, las series ajustadas. Nunca la temporada ni las cifras objetivo (§5) |
| 10 | Ajustes de semana del programa | **Los hace siempre el entrenador**, con porcentaje de series y RIR. La app avisa, pero no cambia el programa sola (§4.7) |
| 11 | Ejercicios que trabajan varios grupos | **Solo el grupo principal** |
| 12 | Levantamientos clave con e1RM objetivo | **Sí, en la fase 4** |
| 13 | Tiempo de fuerza en el total de la semana | **No se mide** |
| 14 | Enfoques de bloque | **Hipertrofia, fuerza, potencia, pico, mantenimiento y recuperación** |


---

## 11. Fuera de esta propuesta

- Cruzar la temporada con la nutrición (bloques junto a las competiciones): tarea NXT-115.
- Paneles nuevos de Analítica: la temporada usa las mismas cifras, pero no cambia sus paneles.
- Planificar sesiones de Modo Sala desde la temporada.
- Cambiar cómo se editan los programas de fuerza, más allá del ajuste por semana de la fase 3.

Tareas relacionadas en Notion: NXT-175 (la IA dice cómo va la semana) y NXT-177 (análisis de fuerza en la IA).
