# Plan de migración de Sports Peecks a Next.js

**Objetivo:** ver mis picks desde cualquier dispositivo con un login privado.
**Restricciones:** costo $0, sin APIs de pago, solo planes gratis.

## Progreso

| Fase | Estado |
|---|---|
| 0. Preparación | ✅ Hecha (commit `a20721a`) |
| 1a. Login en servidor | ✅ Hecha (commit `63d6833`) |
| 1b. Layout tipo Monday | ✅ Hecha |
| 2. Datos reales gratis | ✅ Hecha |
| 3. FIFA World Cup 2026 | ✅ Hecha |
| Extra. Tracker de aciertos del modelo | ✅ Hecho (falta crear Neon) |
| Extra. Alertas de alineación/bajas | ✅ Hecha |
| 4. Tracker de apuestas + EV/Kelly | ✅ Hecha |

---

## Diagnóstico inicial

1. **Por qué el login no funcionaba en Vercel.** `vercel.json` le decía a Vercel que publicara **solo** `index.html`. Por eso `app.js`, `data.js` y `style.css` nunca llegaban al sitio, y el botón "Entrar" llamaba a una función que no existía.
2. **Las contraseñas eran públicas.** Estaban escritas en `data.js`, y cualquiera que abriera el sitio o el repo podía leerlas. Siguen en el historial de git, así que se dan por quemadas y no se vuelven a usar.

---

## Fase 0: Preparación ✅

- Crear una rama nueva `nextjs` a partir de `v0.3`.
- Crear el proyecto Next.js (App Router + TypeScript + Tailwind) en la raíz del repo.
- Pasar los archivos viejos a `legacy/` como referencia. Se borran al final.
- Borrar `vercel.json`, porque Vercel detecta Next.js solo.

## Fase 1: Login en servidor + layout tipo Monday

### 1a. Login ✅
- Variables de entorno en Vercel: `APP_USER`, `APP_PASSWORD` y `SESSION_SECRET` (clave aleatoria de 32 o más caracteres).
- El formulario manda usuario y contraseña al **servidor**, que los compara con las variables. Si coinciden, crea una cookie firmada (`httpOnly`) que JavaScript del navegador no puede leer ni falsificar.
- `proxy.ts` revisa la cookie en cada página y, sin sesión válida, manda a `/login`. Las páginas privadas vuelven a verificar la sesión por su cuenta.
- La firma de la sesión usa la librería `jose`.
- Tras cada intento fallido hay una pausa de 1 segundo. Hay un solo usuario.
- En la PC local las variables van en `.env.local`, que **nunca** se sube a git.

### 1b. Layout ✅
- Sidebar colapsable a la izquierda con Deportes → Ligas (Fútbol: Premier, La Liga, Bundesliga, Serie A, Champions, Liga MX, MLS; NBA; NHL; NFL), más accesos a Mundial 2026 y Tracker.
- Tabla de picks tipo Monday con estas columnas: Partido · Fecha · Local/Empate/Visita % · Recomendación · Confianza.
- Colores de confianza: 🟢 Alta (≥65 %), 🟡 Media (50–64 %), 🔴 Baja (<50 %).
- En celular el sidebar se vuelve un menú desplegable.
- Al principio usa los datos de ejemplo de `legacy/data.js` y en la Fase 2 se cambian por datos reales.

## Fase 2: Datos reales gratis con caché ✅

**Cómo quedó:** todo sale de los endpoints públicos de **ESPN** (sin API key). football-data.org ya no hizo falta porque ESPN trae también Premier, La Liga y Champions con sus tablas. Detalles:
- `lib/espn.ts` lee partidos (por mes en fútbol, por día en NBA/NHL/NFL: ESPN ya no acepta rangos de fechas) y tablas.
- `lib/model.ts`: Poisson para fútbol (goles esperados, 1X2, más de 2.5) y Pitágoras + log5 con ventaja de local para NBA/NHL/NFL.
- `lib/picks.ts`: junta todo con `"use cache"` (partidos ~10 min, tablas ~1 h; si ESPN falla, reintenta en ~1 min).
- Inicio = próximos 3 días; página de liga = 14 días (fútbol), 7 (NFL), 2 (NBA/NHL) + resultados recientes y en vivo.

Plan original:

- **football-data.org (plan gratis):** Premier, La Liga, Champions y más. Requiere una API key gratuita, que va en la variable `FOOTBALL_DATA_KEY`. El límite es de 10 peticiones por minuto.
- **ESPN (endpoints públicos):** Liga MX y MLS (football-data no las tiene gratis), NBA, NHL y NFL. ⚠️ Son endpoints no oficiales y pueden cambiar sin aviso, así que el código los aísla para que, si fallan, la app siga funcionando.
- **Caché:** se usa la caché de Next.js. Los partidos se refrescan cada ~10 min y las tablas cada ~1 h. No hace falta base de datos.
- **Probabilidades de fútbol:** modelo Poisson a partir de los goles a favor y en contra de la tabla. NBA, NHL y NFL muestran solo partidos y resultados por ahora.

## Fase 3: Pestaña FIFA World Cup 2026 ✅

**Cómo quedó:** `lib/elo.ts` (Elo estilo eloratings.net + Poisson; BASE 1.2 y SLOPE 0.8 ajustados con ~17,000 partidos oficiales 2000–2025) y `lib/worldcup.ts` (descarga results.csv y shootouts.csv, calcula el Elo previo a cada partido, fases por orden 72/16/8/4/2/1/1, grupos por quién jugó con quién; caché de 1 día). Resultado del modelo: 68/104 aciertos 1X2 (65 %), Brier 0.500, picks de confianza alta 30/39.

Plan original:

- El Mundial ya se jugó (junio y julio de 2026). La pestaña mostrará los 104 partidos con sus resultados reales, y eso permite **medir qué tan bueno fue el modelo**.
- **Elo:** se calcula a partir del dataset público de resultados internacionales (martj42/international_results en GitHub, gratis y con licencia libre).
- **Poisson:** la diferencia de Elo se convierte en goles esperados. De ahí salen la probabilidad 1X2, Over/Under 2.5, ambos anotan y los marcadores más probables.
- Lista de partidos por fase, selector de partido y vista de detalle.

## Fase 4: Tracker de apuestas + EV/Kelly ✅

**Cómo quedó:** tablas `bets` y `settings` en Neon (`lib/bets.ts`), matemática en `lib/odds.ts`, página `/tracker` con calculadora en vivo (cliente), banca inicial editable, ¼ Kelly sugerido, historial con ✓/✗/∅, gráfica de banca e importación de `sp_bets`. Las apuestas 1X2 hechas desde la app se resuelven solas con los resultados del tracker de aciertos.

**Alertas (`lib/alerts.ts`):** fútbol compara la alineación (~2 h antes) con titulares habituales de sus últimos 5 partidos; NBA/NHL/NFL avisan si un líder del equipo está lesionado o en duda. No cambian el %, solo avisan; se guardan en el tracker para medir si sirven.

Plan original:

- **Base de datos: Neon** (Postgres gratis, se conecta a Vercel). Supabase gratis pausa el proyecto tras 7 días sin uso; Neon solo "se duerme" y despierta solo.
- Formulario donde capturo la cuota de Playdoit a mano, en formato decimal o americano (p. ej. `-150` / `+200`), con conversión automática.
- **Calculadora:**
  - Probabilidad implícita = 1 / cuota
  - EV = (prob. del modelo × cuota) − 1 → positivo = apuesta con valor
  - Kelly = (prob × cuota − 1) / (cuota − 1), con opción de **¼ Kelly**
- Historial: pendiente, ganada, perdida o nula; ROI, % de aciertos, ganancia neta y gráfica de banca.
- Botón para importar las apuestas guardadas en `localStorage` en la versión anterior.

---

## Después del PLAN

- ✅ Revisión del tracker cada 30 min con GitHub Actions (gratis).
- ✅ Se borró `legacy/`.
- ✅ Elo de clubes para fútbol (`lib/club-elo.ts`). Prueba con ~6,000 partidos (jul 2024–nov 2026): aciertos 49.4 % → 51.9 %, log loss 1.024 → 1.000, picks de confianza alta 66 % → 74 % de aciertos. Mejor en las 7 ligas.
- ✅ Corrección de empates (Dixon-Coles, rho −0.1) en el Elo de clubes: empates del modelo 22.8 % → 24.9 % (realidad 24.4 %), log loss 1.0003 → 0.9994. No cambia los aciertos. Se probó recomendar Empate en partidos parejos y ventaja de local distinta por liga: no mejoraron, así que no se usan (la ventaja de local por liga ya sale de los goles promedio de cada liga).
- ✅ Elo para NBA/NHL/NFL (`lib/us-elo.ts`). Prueba sep 2023–nov 2026 contra Pitágoras + log5: NBA aciertos 66.0 % → 66.1 % (log loss 0.613 → 0.608), NHL 55.5 % → 57.5 % (0.683 → 0.673), NFL 60.4 % → 65.3 % (0.645 → 0.632).
- ✅ Cuotas de las casas (`lib/market.ts`, The Odds API gratis): cada pick muestra el % del mercado y un aviso 💰 cuando el modelo ve valor: solo en el resultado que recomienda, con EV ≥ 5 % a la mejor cuota y sin alejarse más de 10 puntos del mercado. Si se aleja más, sale como 🔭 Radar (solo para seguirlo, no para apostar).
- ✅ Props NFL: página por partido (`/partido/nfl/[id]`) con barras de los últimos 10 partidos, línea movible y EV con la cuota que escribes.
- ✅ Props NBA: misma página (`/partido/nba/[id]`) con props de equipo (puntos, mitades, 1er cuarto, rebotes, asistencias, triples) y de jugador (puntos, rebotes, asistencias, triples, robos, bloqueos, combos y doble-doble). El motor de ESPN ahora es común (`lib/props/espn.ts`).
- ✅ Props Fútbol: misma página para todas las ligas de fútbol (`lib/props/futbol.ts`) con props de equipo (goles, ambos anotan, 1er tiempo, corners, tiros, tarjetas, faltas) y de jugador de campo (tiros, tiros a puerta, gol, asistencia, tarjeta, faltas). Solo partidos de esa liga; ESPN no da lesionados de fútbol.
- ✅ Props NHL: misma página (`/partido/nhl/[id]`, `lib/props/nhl.ts`) con props de equipo (goles, total, 1er periodo, tiros a gol, power play, faltas, golpes, bloqueos) y de jugador (puntos, goles, asistencias, tiros a gol, faltas, golpes, bloqueos) y portero (atajadas, goles en contra). Ya están todas las ligas de props. En fútbol, los que entraron de cambio ahora muestran su posición real (o "suplente").
- ⏳ Pulir el modelo con datos del tracker: forma reciente, local/visita, ajuste por alertas.
- Pendiente: más mercados en la calculadora (Más/Menos 2.5, Ambos anotan).

## Reglas de trabajo

- Commits pequeños por fase, en la rama `nextjs`.
- **Nunca hacer `git push` sin preguntar.** Unir con `main` (producción) también se pregunta aparte.
- Al final de cada fase: lista de "cómo probarlo" y pasos exactos para configurar Vercel.

## Pendientes del usuario

- [ ] Elegir una contraseña nueva, larga y única.
- [ ] Generar `SESSION_SECRET` con `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
- [ ] Poner `APP_USER`, `APP_PASSWORD` y `SESSION_SECRET` en Vercel → Settings → Environment Variables (Production y Preview).
- [ ] Revisar en Vercel → Settings → Build and Deployment que *Framework Preset* diga **Next.js**.
- [ ] Crear la base de datos gratis en Neon y poner `DATABASE_URL` en `.env.local` y en Vercel.
- [ ] Generar `CRON_SECRET` (mismo comando que `SESSION_SECRET`) y ponerlo en Vercel.
- [ ] Aprobar el `git push` de la rama `nextjs`.
