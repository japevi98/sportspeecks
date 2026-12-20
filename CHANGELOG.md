# Changelog

Todos los cambios de Sports Peecks, del más nuevo al más viejo.

## v0.5.2 — 20 dic 2026

### Alineaciones y lesiones (props)

- La app revisa lesionados, alineaciones y depth charts de ESPN cada 10 min desde 3 h antes del partido (antes, cada 30 min).
- Un jugador **Out** pasa al final, en gris y sin edge.
- Su carga se reparte: 50 % al siguiente del depth chart y el resto entre sus compañeros, con tope de +60 %. Sacks, tacleadas, goles de campo y porteros no se reparten.
- Aviso morado arriba de los props: "🔄 Alineaciones y lesiones revisadas a las …", con cada cambio ("X fuera → Y sube +18 %").
- Fútbol: la proyección se ajusta con el % de partidos que el jugador sale de titular. NHL: se marca quién es el portero probable (ESPN no lo confirma).

### "Por qué" en picks y props

- Debajo del pick recomendado y del over/under salen 1 a 3 razones de los datos que usó el modelo: contexto con sus puntos (+/−), bajas importantes, forma, tabla y modelo contra mercado.
- En props: aciertos en los últimos 5, proyección contra la línea, defensa del rival y ajuste por bajas.
- Si hay edge pero ninguna razón clara, dice **"Edge sin razón clara: revisar"**.

### Props del día (`/props`)

- Todos los props de los partidos de hoy (hora de Mérida) en una sola tabla, ordenada por edge.
- Filtros: deporte, mercado, edge mínimo, probabilidad mínima, rango de momio, equipo y buscador.
- Cada renglón trae últimos 5, últimos 10, temporada, contra ese rival, una mini gráfica de los últimos 10 contra la línea y el "por qué".
- No usa The Odds API, para no gastar la cuota.

### Aciertos de props (`/props/aciertos`)

- Cada prop de "Props del día" se guarda antes del partido (queda congelado al empezar) y se califica solo al terminar.
- Por mercado: cuántos pegaron contra cuántos dijimos, Brier, ganancia con el momio y calibración por rangos (50 % a 70 %+).

### Panel "¿El modelo aprende?" (`/aciertos/aprende`)

Por deporte:

- **Mezcla:** cuánto pesa el modelo contra Pinnacle, día por día, según el parche.
- **Brier por semana:** del modelo, de Pinnacle y de la mezcla.
- **Resultados por tamaño de edge:** +3 a +5, +5 a +10 y +10 o más.
- **CLV:** % de picks que vimos a mejor momio que el de cierre. Se mide desde el 20 dic 2026.

## v0.5.1 — 20 dic 2026

### Arreglos

- **Tooltip de forma:** los círculos de los últimos 5 ahora abren un cuadro con fondo sólido, borde y sombra, encima de todo y completo en el celular. En la compu se ve al pasar el mouse; en el celular, al tocar.
- **Props NFL sin momios:** ESPN dejó de mandar el momio de DraftKings en props de NFL (solo trae la línea). Ahora el momio llega de The Odds API, solo cuando abres los props de un partido de NFL que empieza en menos de 30 h. Se guarda 3 h y se deja una reserva de 80 consultas al mes. Si no hay momio, sale la cajita para escribirlo tú.

### Calibración

- **Props:** % final = 50 % modelo + 50 % casa sin margen. Los conteos (tiros, recepciones, etc.) usan binomial negativa en vez de Poisson, porque varían más de lo que Poisson cree.
- **Edge sospechoso:** un prop con edge de más de +12 sale **⚠️ revisar** y no entra en Mejores props ni en el SGP.
- **ML:** un moneyline con EV de más de +12 % (como TB @ DET con +31 %) sale **⚠️ revisar** y nunca es pick. Hándicaps y totales no cambian.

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
