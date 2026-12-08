# Sports Peecks

App **privada** de análisis de apuestas deportivas (picks, probabilidades, tracker de apuestas). La uso solo yo, desde cualquier dispositivo, detrás de un login.
Está desplegada en **Vercel (plan Hobby, gratis)**. El plan completo y el progreso están en [PLAN.md](PLAN.md).

## Restricciones (obligatorias)

- **Costo $0.** Nada de APIs ni servicios de pago; solo planes gratis (Vercel Hobby, endpoints públicos de ESPN, Neon free, The Odds API Starter).
- **Soy principiante.** Explícame todo **paso a paso y en español**: qué hace cada cambio, por qué, y qué tengo que hacer yo (comandos exactos, clics en Vercel).
- **Nunca hagas `git push` sin preguntarme.** Unir con `main` (producción) también se pregunta aparte.
- Haz commits pequeños por fase y espera mi aprobación antes de empezar una fase nueva.
- Nunca pongas contraseñas, claves ni secretos en el código. Van en variables de entorno (`.env.local` en local, que está en `.gitignore`, y Vercel → Settings → Environment Variables en producción).

## Fase actual

- ✅ Fase 0: migración a Next.js
- ✅ Fase 1a: login en servidor
- ✅ Fase 1b: layout tipo Monday (sidebar colapsable, tabla de picks con colores de confianza)
- ✅ Fase 2: datos reales de ESPN (sin API key) + modelos Poisson y log5, con caché
- ✅ Fase 3: pestaña Mundial 2026 (Elo + Poisson, 104 partidos, precisión del modelo)
- ✅ Extra: tracker de aciertos del modelo (`/aciertos`, Neon) con archivo por temporada
- ✅ Alertas de alineación/bajas (`lib/alerts.ts`) y Fase 4: tracker de apuestas (`/tracker`, `lib/bets.ts`, `lib/odds.ts`)
- ✅ Mejora 1: Elo de clubes para fútbol (`lib/club-elo.ts`), probado con `scripts/backtest-elo.mjs`
- ✅ Mejora 2: corrección de empates (Dixon-Coles) en el Elo de clubes
- ✅ Mejora 3: Elo para NBA/NHL/NFL (`lib/us-elo.ts`, calendario por equipo de ESPN), probado con `scripts/backtest-us.mjs`
- ✅ Mejora 4: cuotas con The Odds API (`lib/market.ts`, plan gratis, caché 24 h por liga ≈ 300 consultas/mes): % del mercado (Pinnacle sin margen, o promedio) y aviso 💰 de valor solo en el resultado recomendado, con EV ≥ 5 % a la mejor cuota y a ≤ 10 puntos del mercado (si se aleja más: 🔭 Radar, solo informativo)
- ✅ Pick recomendado (`lib/bet-pick.ts`, última columna de la tabla): mejor apuesta de resultado (ML o hándicap: ≥ 50 % y mejor EV, cerca del mercado) + mejor over/under, con momios de DraftKings que ESPN trae gratis en el scoreboard (`lines` en `lib/espn.ts`). El total de NBA/NFL/NHL sale de la tabla (puntos a favor/en contra): sin backtest todavía. En props: 🎯 línea justa y líneas con ≥ 65 % (`modelLines` en `lib/props/stats.ts`). Momios de props de jugador: DraftKings gratis vía la API core de ESPN (`lib/props/book.ts`, `propBets`, NBA/NHL/NFL, salen cerca del día del partido; en pares el 1º es Over; "Milestones" N+ = Over N−0.5); el 🎯 Pick elige la mejor opción con ≥ 55 % y momio entre -250 y +250 (`bestBookPick`). Fútbol: sin momios de props
- ✅ 6 cambios del 30 nov 2026 (`proyecto-sportspeecks-modelo` en memoria): (1) prob final = 50 % modelo + 50 % mercado (Pinnacle sin margen de The Odds API; si no hay, promedio de casas o DraftKings de ESPN), `model` = solo modelo, hp/dp/ap = final; (2) etiquetas 🟢 Derecha / 🟢 Pierna de parlay / 🟡 caro ("vale si") / 🔴 en `gradeLeg` (`lib/bet-pick.ts`), un 🔴 nunca es pick; (3) radar 🔭 si modelo y mercado difieren ≥ 8 pts, con pistas (bajas, clima, racha) en `radarClues`; (4) `/aciertos`: Brier de Pinnacle en los mismos partidos (columnas `model_*`, `mkt_*` en `predictions`) y calibración por rangos; (5) parlay del día (`lib/parlay.ts`, sin NHL, hoy en hora de Mérida); (6) reglas en `applyRules` (NFL: ML underdog solo con prob final ≥ 66 %, nunca por EV/💰; NBA totales ≥ 65 %, +hándicap vs grande ≥ 65 % solo con alineaciones) y córners con peso doble local/visita (`venueWeights`)
- ✅ 1 dic 2026: **Inicio** (`/`, `_components/home.tsx`: 💵 derecha del día, 🎟️ parlay 3–4 piernas, en vivo, notas del parche, partidos de hoy); "Próximos 3 días" pasó a `/proximos` (sin parlay). **Parche diario** (`lib/patch.ts`, corre 1 vez al día desde las 4 AM de Mérida con el cron y al abrir Inicio; se guarda en `settings` como `model_patch` y `patch_history`): por liga ajusta la mezcla modelo/Pinnacle del 1X2 (30–70 %, Brier, 45 días, mín. 30 partidos) y suma puntos a los % de hándicaps y over/unders (mín. 20, máx. ±6, con `*_raw_prob` sin ajustar para medirse); avisa cuando la NHL cumple para el parlay (botón en Inicio, `nhlEnabled`). `predictions` ahora guarda el pick de resultado (`side_*`) y el over/under (`total_*`) y los califica (`*_result` win/lose/push); `/aciertos` divide por deporte y muestra 1X2, Pick y O/U. Cada liga: **En vivo** arriba (`lib/live-scores.ts` marcador fresco sin caché, `lib/live.ts` recálculo con el tiempo que falta + momio justo) y resultados recientes por día con la predicción guardada (`_components/live-results.tsx`). Arreglo: partidos aplazados/"terminados" antes de empezar ya no se califican (y se borran los que se calificaron mal)
- ✅ 2 dic 2026: **hándicap del modelo** (`MatchPick.spread`, línea gris "Hándicap:" en la tabla) se guarda en `predictions` (`spread_*`) y se califica aunque no sea pick; sale en `/aciertos`, Inicio y Resultados recientes, y el parche diario aprende de él (cae al `side_*` de hándicap en partidos viejos)
- ✅ 3 dic 2026 (plan SPA y ligas): columna **Pick recomendado** al final y en morado (`--color-pick`) en todas las tablas; logos oficiales de liga desde ESPN (`getLeagueLogos` en `lib/espn.ts`, `_components/league-logo.tsx`; ya no hay `flag` en `lib/leagues.ts`); nuevo orden del fútbol. **SPA de Playdoit** (1 gol de ventaja en cualquier momento; pueden cobrar los dos): `lib/spa-math.ts` (simulación minuto a minuto exacta, regla del contrario: % ≥ 40 y EV ≥ 5 %), `lib/spa.ts` (perfiles por liga aprendidos de los minutos de gol de ESPN `competitions[0].details` + calibración con 2 años, `getSpaModel`), `lib/spa-tracker.ts` (tabla `spa` en Neon), columna "SPA recomendado" con cajita para escribir el momio de Playdoit (no hay API gratis), sección ⚡ SPA en `/aciertos`. Ligas nuevas: Ligue 1, Europa League (SPA "en calibración" hasta que la prueba tenga 100+ partidos y ±3 pts) y Conference League (`observe`: no recomienda nada hasta que el parche diario la marque lista y se active con el botón de Inicio; `lib/clubelo.ts` de respaldo para clubes con < 8 partidos). El historial de fútbol se guarda con `HIST_VERSION` en `lib/club-elo.ts` (cambiarlo obliga a re-descargar)
- ✅ 8 dic 2026: **v0.5** (ver CHANGELOG.md): posición en tabla (`pos` en `lib/espn.ts`), forma (`lib/form.ts`), props por mercado + SGP (`lib/props/markets.ts`, `defense.ts`, `market-tabs.tsx`), capa de contexto (`lib/context.ts`, `lib/context-data.ts`, pesos en el parche), picks propios (`lib/manual-picks.ts`, tabla `manual_picks`), parche con × n/(n+60), tope ±1/día y respaldo del deporte, letrero de datos actualizados (`_components/updated-at.tsx`)
- ⏳ Siguiente: descanso/viajes, lesiones con peso, xG; y después props por partido (Arturo los explicará)
- ✅ En producción desde el 28 nov 2026 (`main` = `nextjs`, fast-forward). Variables en Vercel: solo Production (las Sensitive no se pudieron poner en Preview)

Rama de trabajo: `nextjs` (salió de `v0.3`). La rama de producción en Vercel es `main`.

## Stack y estructura

- **Next.js 16** (App Router) + TypeScript + Tailwind v4. Tiene `cacheComponents: true` en `next.config.ts`.
- `app/login/`: página, formulario y server actions (`login`, `logout`).
- `app/(app)/`: todo lo privado. Lo que lee la sesión va dentro de `<Suspense>` (lo exige Cache Components).
- `app/(app)/_components/`: `app-shell` (encabezado + sidebar, cliente), `sidebar`, `picks-table`, `private` (re-verifica la sesión).
- `app/(app)/liga/[id]/`: una página por liga (`generateStaticParams`). `mundial/` usa `?fase=` y `?partido=` en la URL. `tracker/` es el tracker de apuestas (Fase 4). `aciertos/` es el tracker de aciertos del modelo.
- `lib/leagues.ts`: ligas y su ruta en ESPN (lo usa también el sidebar). `lib/espn.ts`: lectura de ESPN. `lib/model.ts`: modelos. `lib/picks.ts`: arma los picks con `"use cache"` y reglas de confianza (Alta ≥65 %, Media 50–64 %, Baja <50 %). `lib/elo.ts` + `lib/worldcup.ts`: Mundial (dataset martj42 en GitHub). `lib/club-elo.ts`: Elo de clubes con resultados de ESPN desde jul 2022 (meses pasados en caché `use cache: remote`); el fútbol usa Elo y cae al modelo de la tabla si un club tiene menos de 8 partidos. `scripts/fetch-history.mjs` + `scripts/backtest-elo.mjs` miden el modelo con partidos pasados (`scripts/history.json` no se sube). `lib/us-elo.ts` hace lo mismo para NBA/NHL/NFL (prueba: `scripts/fetch-history-us.mjs` + `scripts/backtest-us.mjs`; ESPN a veces bloquea el fetch de Node en la PC local, por eso ese script usa curl).
- Props por partido: `/partido/[liga]/[id]` (NFL, NBA, NHL y fútbol). `lib/props/espn.ts` = motor común (box scores de ESPN de los últimos 10 partidos, lesionados del summary); `lib/props/nfl.ts`, `nba.ts`, `nhl.ts` y `futbol.ts` (todas las ligas de fútbol) = qué props tiene cada liga; `lib/props/match.ts` = entrada con caché; `lib/props/stats.ts` = matemática (Poisson/Normal/sí-no con más peso a lo reciente). Para agregar una liga: crear su archivo de configuración y sumarla en `match.ts` y `PROPS_LEAGUES`. En NHL ESPN separa delanteros, defensas y porteros, y el tiempo en hielo viene como "21:30" (se lee como minutos). En NBA las mitades solo son de equipo (ESPN no da puntos por cuarto de cada jugador). En fútbol los jugadores vienen de "rosters" del summary (no de boxscore.players), solo cuentan partidos de esa liga (sin copas) y ESPN no da lesionados de fútbol. Las líneas de props NO se piden a The Odds API (gasta cuota): el usuario mueve la línea y escribe su cuota.
- `lib/session.ts`: sesión JWT (`jose`) en la cookie httpOnly `sp_session`, con `verifySession()`.
- `proxy.ts`: el portero que manda a `/login` sin sesión válida (en Next 16 `middleware` se llama `proxy`).
- `lib/db.ts` (Neon, crea la tabla `predictions` sola) y `lib/tracker.ts`: guarda la predicción antes del partido (se congela al empezar) y la califica al terminar. Se llama con `after()` al ver picks y con el cron diario `app/api/cron/track` (vercel.json, 10:00 UTC, y cada 30 min con GitHub Actions en `.github/workflows/tracker.yml`, que usa el secret `CRON_SECRET` y la variable `APP_URL` de GitHub; protegido con `CRON_SECRET`; `proxy.ts` excluye `/api/cron`). La temporada actual de cada liga es la más reciente; las anteriores van a la pestaña Archivo.
- Variables de entorno: `APP_USER`, `APP_PASSWORD`, `SESSION_SECRET`, `DATABASE_URL`, `CRON_SECRET`, `ODDS_API_KEY` (opcional) (ver `.env.example`).

## Comandos

- `npm run dev` levanta la app en http://localhost:3000
- `npm run build` compila (hay que correrlo antes de cada commit)
- `npm run lint` revisa el código

@AGENTS.md
