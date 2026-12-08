# Changelog

Todos los cambios de Sports Peecks, del más nuevo al más viejo.

## v0.5 — 8 dic 2026

Todo lo que cambió desde v0.3 (28 nov – 8 dic 2026).

### El modelo

- **Mezcla con Pinnacle.** La probabilidad final de cada partido es 50 % el modelo y 50 % el mercado. El mercado es Pinnacle sin margen (de The Odds API, plan gratis). Si no hay Pinnacle, se usa el promedio de casas o DraftKings (que trae ESPN).
- **Elo para todo.** El fútbol usa Elo de clubes con historial de ESPN desde jul 2022, con corrección de empates (Dixon-Coles). NBA, NHL y NFL usan su propio Elo con el calendario de cada equipo. Los dos se probaron con partidos pasados (`scripts/backtest-*.mjs`).
- **Etiquetas 🟢🟡🔴.** Cada pick dice qué tan bueno es: 🟢 Derecha, 🟢 Pierna de parlay, 🟡 caro (con "vale si", el momio desde el que sí conviene) o 🔴 sin pick. Un 🔴 nunca se recomienda.
- **Radar 🔭.** Avisa cuando el modelo y el mercado están separados por 8 puntos o más, con pistas de por qué (bajas, clima, racha).
- **Reglas de Arturo.** NFL: ML de underdog solo con 66 % o más, nunca solo por valor. NBA: totales con 65 % o más.
- **Pick recomendado.** La última columna de cada tabla (en morado) da la mejor apuesta de resultado (ML o hándicap) y el mejor over/under, con momios de DraftKings.
- **Parlay del día.** Lo arma la app sola con partidos de hoy (hora de Mérida). La NHL entra solo cuando demuestra que acierta.

### Parche diario (aprendizaje)

- Cada día después de las 4 AM el modelo revisa sus últimos 45 días por liga y se ajusta solo: la mezcla modelo/Pinnacle del 1X2 (la que menos se equivocó, por Brier) y los % de hándicaps y over/unders.
- **Nuevo en v0.5:**
  - Todo ajuste se encoge con n/(n+60).
  - Hándicaps y over/unders se mueven máximo ±1 punto por día.
  - Las ligas con menos de 30 partidos usan el ajuste de todo su deporte.
  - Las notas muestran el n usado y el ajuste sin tope.
- El parche también avisa cuando la NHL o una liga en observación ya están listas, para activarlas con un botón en Inicio.

### Tracker de aciertos (`/aciertos`)

- Brier del modelo contra el de Pinnacle en los mismos partidos, y una tabla de calibración por rangos.
- Califica el 1X2, el pick, el hándicap y el over/under, dividido por deporte.
- Arreglo: los partidos aplazados ya no se califican antes de jugarse.

### SPA (Súper Pago Anticipado de Playdoit)

- % de que cada equipo se ponga 1 gol arriba en algún momento, con una simulación minuto a minuto calibrada con 2 años de partidos de ESPN.
- Tiene una cajita para escribir el momio de Playdoit y su propia sección ⚡ en `/aciertos`.

### Ligas y diseño

- Ligas nuevas: Ligue 1, Europa League y Conference League. La Conference empieza en observación y no recomienda nada hasta que tú la actives.
- Logos oficiales de cada liga (de ESPN) y nuevo orden del fútbol.
- NHL (y todas las ligas): la columna del pick (ML o hándicap) ya calculaba bien; se renombró a **Pick recomendado**, se movió al final y va en morado en todas las tablas.
- Nueva página de Inicio: derecha del día, parlay, partidos en vivo, notas del parche y partidos de hoy. "Próximos 3 días" se movió a `/proximos`.
- En vivo en cada liga: marcador al momento y recálculo con el tiempo que falta.
- Rediseño estilo vidrio y tablas más compactas, sin scroll lateral.

### Plan v0.5

1. **Posición en la tabla** junto a cada equipo: "(3)" en fútbol, "(E3)/(O5)" en MLS, NBA y NHL, y "(A4)/(N2)" en NFL. En las copas UEFA sale solo en la fase de liga.
2. **Forma:** los últimos 5 partidos en círculos de color (verde gana, rojo pierde, gris empate) con rival, marcador y fecha al tocarlos. En fútbol cuentan todas las competencias oficiales.
3. **Props por mercado:**
   - Las 5 mejores del partido por edge.
   - Pestañas por mercado con línea, momio, proyección, %, edge, últimos 5 y defensa del rival.
   - Vista por jugador.
   - SGP recomendado con probabilidad combinada simulada (sin NHL).
   - Fútbol también: pestañas de Goles, Corners, Tarjetas, Tiros, Tiros a puerta, Anota gol y Gol o asistencia. Como no hay momios gratis de props de fútbol, escribes el de tu casa en cada renglón y el edge, las 5 mejores y el SGP se recalculan al momento.
4. **Capa de contexto:** descanso, back-to-back, viaje, motivación, racha, H2H y Europa entre semana. Cada factor solo mueve la probabilidad si una prueba con partidos pasados demuestra que mejora el Brier. Si no, sale como información en la nota 🧭 de cada partido.
5. **Picks propios** en el Tracker, con una tabla de tus aciertos contra los del modelo, por deporte y mercado.
6. **Parche diario más cuidadoso** (ver arriba).
7. **Versión v0.5** y este changelog.
8. **Extra:** letrero de "datos actualizados a las …" en Inicio y en cada liga.

## v0.3

Versión anterior en HTML (antes de pasar a Next.js).
