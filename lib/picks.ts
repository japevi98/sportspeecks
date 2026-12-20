import "server-only";
import { cacheLife } from "next/cache";
import { getMatchAlerts, lineupsConfirmed, type Alert } from "./alerts";
import { getClubRatings, predictClub, type ClubRatings } from "./club-elo";
import { getUsRatings, predictUsElo, type UsRatings } from "./us-elo";
import { findMarket, getMarketOdds, type Side } from "./market";
import { getModelPatch, leaguePatch, type LeaguePatch } from "./patch";
import { buildPick, soccerDists, usDists, type MatchPick } from "./bet-pick";
import { expectedValue } from "./odds";
import { getScoreboard, getStandings, type EspnEvent } from "./espn";
import { getTeamsForm, type FormGame } from "./form";
import { getContextNotes, weightsFor, type ContextNote } from "./context-data";
import { homePctShift } from "./context";
import { getLeague, TIME_ZONE, type League } from "./leagues";
import { getSpaModel, matchSpa, spaReady } from "./spa";
import { clubEloBackup } from "./clubelo";
import { whoLed } from "./spa-math";
import { leagueGoalAverage, predictSoccer, predictUs, toPercents } from "./model";

// Aquí se juntan los datos reales de ESPN con los modelos para armar los picks
// que muestra la tabla.

export type Recommendation = "Local" | "Empate" | "Visitante";

type MatchBase = {
  id: string;
  home: string;
  away: string;
  homeLogo?: string;
  awayLogo?: string;
  /** Posición en la tabla para mostrar junto al nombre: "3", "E3", "A4"… (ver EspnStanding.pos) */
  homePos?: string;
  awayPos?: string;
  /** Fecha ya formateada en hora de CDMX, p. ej. "sáb 28 nov, 09:00" */
  date: string;
  /** Texto extra, p. ej. "Goles esperados 1.8 – 0.9" o "Cuartos de final" */
  note?: string;
  /** Fecha y hora exacta (ISO, UTC) */
  kickoff: string;
  /** Temporada (para el tracker de aciertos) */
  season: string;
};

/** Partido por jugarse: probabilidades (en %, suman 100) y recomendación. */
export type UpcomingMatch = MatchBase & {
  status: "scheduled";
  hp: number; // % local
  dp: number; // % empate (0 en NBA/NHL/NFL)
  ap: number; // % visita
  rec: Recommendation;
  /**
   * % que da SOLO nuestro modelo (Elo/Poisson), antes de mezclarlo con el mercado.
   * hp/dp/ap de arriba son la probabilidad FINAL: 50 % modelo + 50 % mercado
   * (Pinnacle sin margen) cuando hay cuotas; si no hay, son iguales a estas.
   */
  model: { hp: number; dp: number; ap: number };
  /** % de más de 2.5 goles (solo fútbol) */
  over25?: number;
  /** Goles esperados de cada equipo (solo fútbol; los usa el cálculo en vivo) */
  xg?: { home: number; away: number };
  /** true si se juega en los próximos 3 días (lo que sale en "Todos los picks") */
  soon: boolean;
  /** Avisos de rotación o bajas importantes (ver lib/alerts.ts) */
  alerts: Alert[];
  /** Lo que dicen las casas de apuestas (ver lib/market.ts), si hay clave y cuotas */
  market?: MarketInfo;
  /** Pick recomendado: mejor apuesta de resultado + over/under (ver lib/bet-pick.ts) */
  pick?: MatchPick;
  /**
   * Solo fútbol: SPA de Playdoit = % de que cada equipo se ponga 1 gol arriba en algún
   * momento (ver lib/spa.ts). `raw*` = sin la corrección de la calibración.
   */
  spa?: { home: number; away: number; rawHome: number; rawAway: number; calibrating?: boolean };
  /** true = liga en modo observación: se muestran los %, pero nada se recomienda (ver League.observe) */
  observe?: boolean;
  /** Últimos 5 partidos de cada equipo, el más reciente al final (solo se muestra; ver lib/form.ts) */
  homeForm?: FormGame[];
  awayForm?: FormGame[];
  /** 🧭 Nota de contexto: factores que aplicaron y hacia dónde movieron la probabilidad (lib/context.ts) */
  context?: ContextNote;
};

export type MarketInfo = {
  /** % del mercado sin el margen de la casa (suman 100). Es la otra mitad de la probabilidad final. */
  hp: number;
  dp: number;
  ap: number;
  /** "Pinnacle", "promedio de N casas" o "DraftKings" */
  source: string;
  /** Si el modelo ve valor: el resultado, la mejor cuota, la casa y el EV (0.12 = +12 %) */
  value?: { rec: Recommendation; price: number; book: string; ev: number };
  /** ⚠️ Revisar: el EV pasa de +12 % (casi siempre es un error de datos o algo que el modelo no sabe). Nunca es 💰. */
  review?: { rec: Recommendation; price: number; book: string; ev: number };
  /**
   * 🔭 Radar: el modelo (solo) y el mercado difieren 8 puntos o más en algún
   * resultado. `clues` son los datos que podrían explicarlo (bajas, rotación,
   * clima, racha) o "Posible error del modelo" si no encontramos nada.
   */
  radar?: { side: Recommendation; model: number; market: number; gap: number; clues: string[] };
};

// Reglas para marcar "valor" 💰 (todas tienen que cumplirse):
/** EV mínimo (5 %), para no confiar en diferencias chiquitas. */
const MIN_VALUE_EV = 0.05;
/** EV de más de +12 % = sospechoso: se marca "⚠️ revisar" y no cuenta como valor (v0.5.1). */
export const MAX_SANE_EV = 0.12;
/**
 * Desde cuántos puntos de diferencia entre el modelo y el mercado se prende el
 * radar 🔭 (8). Si el modelo se aleja tanto, casi siempre es porque no sabe algo
 * (lesiones, alineación) y el mercado tiene la razón: ahí no marcamos 💰.
 */
const RADAR_GAP = 8;

/** Partido en vivo o terminado. */
export type FinishedMatch = MatchBase & {
  status: "final" | "live";
  score: string;
  homeScore: number;
  awayScore: number;
  detail: string;
  /** En vivo: periodo y reloj de ESPN (para el cálculo en vivo) */
  period?: number;
  clock?: string;
  /** Solo fútbol, si ESPN dio los minutos de los goles: quién estuvo arriba alguna vez (para calificar el SPA) */
  spaLed?: { home: boolean; away: boolean };
};

export type LeagueData =
  | {
      ok: true;
      upcoming: UpcomingMatch[];
      finished: FinishedMatch[];
      updatedAt: string;
      /** Liga en modo observación (todavía no recomienda) */
      observe?: boolean;
      /** Equipos que no se pudieron emparejar con ClubElo (si la liga lo usa) */
      unmatched?: string[];
    }
  | { ok: false; error: string; updatedAt: string };

// ── Ventanas de tiempo ────────────────────────────────
// Fútbol juega pocas veces por semana: mostramos 14 días hacia adelante.
// NBA/NHL juegan casi diario: hoy y mañana (si no, la tabla sería enorme).
// La NFL juega una vez por semana: 7 días.
function windowFor(league: League) {
  if (league.kind === "soccer") return { aheadDays: 14, backDays: 7 };
  if (league.espn === "football/nfl") return { aheadDays: 7, backDays: 4 };
  return { aheadDays: 2, backDays: 2 };
}
const SOON_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;

const dateFmt = new Intl.DateTimeFormat("es-MX", {
  timeZone: TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** "20261128" (día) en hora de CDMX */
function dayKey(t: number) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(t)
    .replaceAll("-", "");
}

/** Qué fechas pedirle a ESPN (por mes en fútbol, por día en NBA/NHL/NFL). */
function datesToFetch(league: League, now: number) {
  const w = windowFor(league);
  const keys = new Set<string>();
  if (league.kind === "soccer") {
    for (const t of [now - w.backDays * DAY, now, now + w.aheadDays * DAY]) keys.add(dayKey(t).slice(0, 6));
  } else {
    for (let d = -w.backDays; d <= w.aheadDays; d++) keys.add(dayKey(now + d * DAY));
  }
  return [...keys];
}

/**
 * Picks de una liga. "use cache" guarda el resultado en la caché de Next.js:
 * en vez de pedirle todo a ESPN en cada visita, se reutiliza por ~10 minutos.
 */
export async function getLeagueData(leagueId: string): Promise<LeagueData> {
  "use cache";
  const league = getLeague(leagueId);
  const now = Date.now();
  const updatedAt = new Date(now).toISOString();
  if (!league) {
    cacheLife("hours");
    return { ok: false, error: "Liga desconocida", updatedAt };
  }

  try {
    const [fullPatch, standings, clubElo, usElo, spaModel, ...boards] = await Promise.all([
      // Parche diario: mezcla del 1X2 y ajustes de hándicap/over-under de esta liga (lib/patch.ts)
      getModelPatch(),
      getCachedStandings(league.espn),
      // Elo de clubes (solo fútbol). Si falla, seguimos con el modelo de la tabla.
      league.kind === "soccer"
        ? getClubRatings().catch((err) => {
            console.error("[elo clubes]", err);
            return null;
          })
        : null,
      // Elo de NBA/NHL/NFL. Si falla, seguimos con Pitágoras + log5.
      league.kind === "us"
        ? getUsRatings(league.espn).catch((err) => {
            console.error("[elo us]", err);
            return null;
          })
        : null,
      // SPA (solo fútbol): perfiles aprendidos de los minutos de los goles. Si falla, se usa uno parejo.
      // (Va después del Elo porque los dos leen el mismo historial: así ese historial se descarga una sola vez.)
      league.kind === "soccer"
        ? getClubRatings()
            .catch(() => null)
            .then(() => getSpaModel())
            .catch((err) => {
              console.error("[spa]", err);
              return null;
            })
        : null,
      ...datesToFetch(league, now).map((d) => getScoreboard(league.espn, d)),
    ]);

    const patch = leaguePatch(fullPatch, league.id);
    // Modo observación: hasta que actives la liga con el botón de Inicio.
    const observing = Boolean(league.observe && !fullPatch.observeOn?.[league.id]);

    // Juntamos todo y quitamos repetidos (un partido puede salir en dos días).
    const events = new Map<string, EspnEvent>();
    for (const e of boards.flat()) events.set(e.id, e);

    const w = windowFor(league);
    const all = [...events.values()].sort((a, b) => a.date.localeCompare(b.date));
    // ClubElo de respaldo (Conference): para equipos que nuestro Elo no conoce bien.
    const backup =
      league.clubElo && clubElo
        ? await clubEloBackup(
            clubElo,
            all.filter((e) => e.state === "pre").flatMap((e) => [
              { id: e.home.id, name: e.home.name },
              { id: e.away.id, name: e.away.name },
            ]),
          ).catch((err) => {
            console.error("[clubelo]", err);
            return null;
          })
        : null;
    const avgGoals = leagueGoalAverage(standings.map(([, s]) => ({ gp: s.gp, gf: s.pf, ga: s.pa })));

    const upcoming: UpcomingMatch[] = [];
    const finished: FinishedMatch[] = [];
    // Lo que hace falta para armar el pick recomendado DESPUÉS de mezclar con el mercado.
    const pickCtx = new Map<string, PickCtx>();
    // Posición en la tabla de cada equipo. En Champions/Europa/Conference la tabla es
    // la de la fase de liga: en eliminatorias no se muestra.
    const posById = new Map(standings.map(([id, s]) => [id, s.pos]));

    // 🧭 Capa de contexto de los partidos por jugarse (pesos del parche diario). Si falla, sin nota.
    const isCandidate = (e: EspnEvent) => {
      const t = Date.parse(e.date);
      return e.state === "pre" && t <= now + w.aheadDays * DAY && t >= now - DAY && !/postponed|canceled|cancelled/i.test(e.detail);
    };
    const notes = await getContextNotes(
      league.espn,
      all.filter(isCandidate).map((e) => ({ id: e.id, date: e.date, homeId: e.home.id, awayId: e.away.id })),
      weightsFor(fullPatch.context, league.espn),
    ).catch((err) => {
      console.error("[contexto]", err);
      return {} as Record<string, ContextNote>;
    });
    const uefa = league.espn.startsWith("soccer/uefa.");

    for (const e of all) {
      const t = Date.parse(e.date);
      const showPos = !(uefa && e.phase && e.phase !== "league-phase");
      const base: MatchBase = {
        id: e.id,
        home: e.home.short,
        away: e.away.short,
        homeLogo: e.home.logo,
        awayLogo: e.away.logo,
        homePos: showPos ? posById.get(e.home.id) : undefined,
        awayPos: showPos ? posById.get(e.away.id) : undefined,
        date: dateFmt.format(t),
        note: e.note,
        kickoff: e.date,
        season: e.season,
      };

      if (e.state === "pre") {
        if (t > now + w.aheadDays * DAY || t < now - DAY) continue;
        // ESPN marca como "pre" también los aplazados
        if (/postponed|canceled|cancelled/i.test(e.detail)) continue;
        const p = predict(league, e, base, standings, avgGoals, clubElo, usElo, backup?.ratings, notes[e.id]);
        pickCtx.set(e.id, p.ctx);
        upcoming.push({ ...p.match, soon: t <= now + SOON_DAYS * DAY, alerts: [] });
      } else {
        if (e.state === "post" && t < now - w.backDays * DAY) continue;
        // Aplazados/cancelados (ESPN a veces los marca como terminados con 0-0) y
        // "terminados" que todavía no empiezan: no son resultados de verdad.
        if (/postponed|canceled|cancelled|suspended|abandoned|forfeit/i.test(e.detail)) continue;
        if (t > now) continue;
        finished.push({
          ...base,
          status: e.state === "in" ? "live" : "final",
          score: `${e.home.score ?? "-"} - ${e.away.score ?? "-"}`,
          homeScore: Number(e.home.score ?? NaN),
          awayScore: Number(e.away.score ?? NaN),
          detail: e.detail,
          period: e.period,
          clock: e.clock,
          spaLed: league.kind === "soccer" && e.state === "post" ? spaLedOf(e) : undefined,
        });
      }
    }

    // Forma (últimos 5) de los equipos que juegan pronto. Arranca ya y se espera abajo.
    const formPromise = getTeamsForm(
      league.espn,
      upcoming.flatMap((m) => {
        const e = events.get(m.id)!;
        return [e.home.id, e.away.id];
      }),
    ).catch((err) => {
      console.error("[forma]", err);
      return {} as Record<string, FormGame[]>;
    });

    // Alertas de alineación/bajas, todas en paralelo. En fútbol, también si ya
    // salieron las alineaciones (lo usa la regla del +hándicap contra un grande).
    const lineups = new Map<string, boolean>();
    await Promise.all(
      upcoming.map(async (m) => {
        const e = events.get(m.id)!;
        const args = { eventId: m.id, kickoff: m.kickoff, homeId: e.home.id, awayId: e.away.id };
        const [alerts, lineup] = await Promise.all([
          getMatchAlerts({ kind: league.kind, espnPath: league.espn, ...args }),
          league.kind === "soccer" ? lineupsConfirmed(args) : false,
        ]);
        m.alerts = alerts;
        lineups.set(m.id, lineup);
      }),
    );

    const form = await formPromise;
    for (const m of upcoming) {
      const e = events.get(m.id)!;
      m.homeForm = form[e.home.id];
      m.awayForm = form[e.away.id];
    }

    // Cuotas de las casas (solo si hay partidos en los próximos días, para no gastar consultas).
    const odds = upcoming.some((m) => m.soon)
      ? await getMarketOdds(league.espn).catch((err) => {
          console.error("[cuotas]", err);
          return [];
        })
      : [];
    for (const m of upcoming) {
      const e = events.get(m.id)!;
      // 1º Pinnacle (o el promedio de casas) de The Odds API; si no, DraftKings que trae ESPN gratis.
      const mk = findMarket(odds, e.home.name, e.away.name, m.kickoff) ?? draftKingsMarket(e);
      if (mk) {
        blendWithMarket(m, mk.fair, patch.weight);
        m.market = marketInfo(m, mk.fair, mk.best, mk.source, league);
      }
      // El pick recomendado se arma con la probabilidad FINAL.
      const ctx = pickCtx.get(m.id)!;
      m.pick = buildMatchPick(league, m, ctx, e, lineups.get(m.id) ?? false, patch);
      // SPA: mismos goles totales del modelo, repartidos según la probabilidad final.
      if (ctx.kind === "soccer") {
        m.spa = matchSpa(spaModel, league.espn, ctx.xgHome, ctx.xgAway, m.hp, m.ap);
        // Liga nueva cuyo SPA todavía no pasa la prueba: se muestra, no se recomienda.
        if (league.spaCalibrate && !spaReady(spaModel, league.espn)) m.spa.calibrating = true;
      }
      // Modo observación: lo que hubiera sido pick se guarda como "sin pick" (se mide, no se recomienda).
      if (observing) {
        m.observe = true;
        if (m.pick) {
          m.pick.noPick = m.pick.side ?? m.pick.noPick;
          m.pick.side = undefined;
          m.pick.totalNoPick = m.pick.total ?? m.pick.totalNoPick;
          m.pick.total = undefined;
        }
      }
    }

    // Pistas del radar 🔭 (necesitan las alertas de arriba).
    for (const m of upcoming) if (m.market?.radar) m.market.radar.clues = radarClues(m, events.get(m.id)!, usElo);

    cacheLife({ stale: 300, revalidate: 600, expire: 3600 }); // refresca cada ~10 min
    return {
      ok: true,
      upcoming,
      finished: finished.reverse(),
      updatedAt,
      observe: observing || undefined,
      unmatched: backup?.unmatched.length ? [...new Set(backup.unmatched)] : undefined,
    };
  } catch (err) {
    console.error(`[picks] ${league.id}:`, err);
    cacheLife({ stale: 30, revalidate: 60, expire: 120 }); // si falló, reintenta pronto
    return { ok: false, error: "No se pudieron cargar los datos de ESPN en este momento.", updatedAt };
  }
}

/** Quién estuvo arriba alguna vez, solo si los goles con minuto cuadran con el marcador. */
function spaLedOf(e: EspnEvent) {
  const g = e.goals;
  if (!g) return undefined;
  const hs = Number(e.home.score), as = Number(e.away.score);
  if (g.filter((x) => x.side === "home").length !== hs || g.filter((x) => x.side === "away").length !== as) return undefined;
  return whoLed(g);
}

/** La tabla de posiciones cambia poco: se guarda ~1 hora. */
async function getCachedStandings(espnPath: string) {
  "use cache";
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 });
  // Un Map no se puede guardar en caché tal cual, así que lo pasamos a lista.
  return [...(await getStandings(espnPath)).entries()];
}

function predict(
  league: League,
  e: EspnEvent,
  base: MatchBase,
  standingsList: [string, { gp: number; pf: number; pa: number }][],
  avgGoals: number,
  clubElo: ClubRatings | null,
  usElo: UsRatings | null,
  extra?: Record<string, number>,
  note?: ContextNote,
): { match: Omit<UpcomingMatch, "soon" | "alerts">; ctx: PickCtx } {
  const shift = note?.elo ?? 0;
  // Copia de la nota con los puntos de % que movió cada factor (la original viene de la caché).
  const withPts = (b: Parameters<typeof homePctShift>[0] | null): ContextNote | undefined => {
    const items = [...(note?.items ?? [])];
    if (e.weather && league.espn === "football/nfl")
      items.push({ id: "weather", label: "Clima", text: `${e.weather.text}${e.weather.tempF !== undefined ? `, ${Math.round(e.weather.tempF)}°F` : ""} (sin historial para probarlo: solo información)`, favors: null, elo: 0 });
    if (!items.length) return undefined;
    if (!b) return { items, elo: 0, notApplied: shift !== 0 };
    const r1 = (x: number) => Math.round(x * 10) / 10;
    return {
      items: items.map((it) => (it.elo ? { ...it, pts: r1(homePctShift(b, it.elo)) } : it)),
      elo: shift,
      pts: shift ? r1(homePctShift(b, shift)) : 0,
    };
  };
  const standings = new Map(standingsList);
  const h = standings.get(e.home.id);
  const a = standings.get(e.away.id);

  if (league.kind === "soccer") {
    // Primero Elo (más acertado). Si algún club tiene pocos partidos en el
    // historial, usamos el modelo de la tabla como antes.
    const elo = clubElo && predictClub(clubElo, league.espn, e.home.id, e.away.id, extra, shift);
    const raw = shift && clubElo ? predictClub(clubElo, league.espn, e.home.id, e.away.id, extra) : elo;
    const p =
      elo ??
      predictSoccer(
        h && { gp: h.gp, gf: h.pf, ga: h.pa },
        a && { gp: a.gp, gf: a.pf, ga: a.pa },
        avgGoals,
      );
    const [hp, dp, ap] = toPercents([p.home, p.draw, p.away]);
    const usedBackup = Boolean(extra && (extra[e.home.id] !== undefined || extra[e.away.id] !== undefined));
    const r = (id: string) => Math.round(extra?.[id] ?? clubElo!.ratings[id]);
    const source = elo
      ? `Elo ${r(e.home.id)} – ${r(e.away.id)}${usedBackup ? " (con ClubElo)" : ""}`
      : "Modelo de tabla";
    const xg = `${source} · Goles esperados ${p.xgHome.toFixed(1)} – ${p.xgAway.toFixed(1)} · Más de 2.5: ${Math.round(p.over25 * 100)}%`;
    return {
      match: {
        ...base,
        note: base.note ? `${base.note} · ${xg}` : xg,
        status: "scheduled",
        hp,
        dp,
        ap,
        rec: pickRec(hp, dp, ap),
        model: { hp, dp, ap },
        over25: Math.round(p.over25 * 100),
        xg: { home: p.xgHome, away: p.xgAway },
        context: withPts(raw ? { kind: "soccer", xgH: raw.xgHome, xgA: raw.xgAway } : null),
      },
      ctx: { kind: "soccer", xgHome: p.xgHome, xgAway: p.xgAway },
    };
  }

  // Primero Elo; si algún equipo tiene pocos partidos, el modelo de antes.
  const elo = usElo && predictUsElo(usElo, e.home.id, e.away.id, shift);
  const pHome = elo ?? predictUs(league.espn, h, a);
  const [hp, ap] = toPercents([pHome, 1 - pHome]);
  const source = elo !== null && elo !== undefined
    ? `Elo ${Math.round(usElo!.ratings[e.home.id])} – ${Math.round(usElo!.ratings[e.away.id])}`
    : "Modelo de tabla";
  return {
    match: {
      ...base,
      note: base.note ? `${base.note} · ${source}` : source,
      status: "scheduled",
      hp,
      dp: 0,
      ap,
      rec: pickRec(hp, 0, ap),
      model: { hp, dp: 0, ap },
      context: withPts(
        elo !== null && elo !== undefined
          ? { kind: "us", diff: usElo!.ratings[e.home.id] - usElo!.ratings[e.away.id] + usElo!.neutralHome }
          : null,
      ),
    },
    ctx: { kind: "us", projTotal: expectedTotal(standingsList, h, a) },
  };
}

/** Datos del modelo que se necesitan para el pick recomendado (no se guardan en la caché). */
type PickCtx =
  | { kind: "soccer"; xgHome: number; xgAway: number }
  | { kind: "us"; projTotal?: number };

/** Pick recomendado (ML/hándicap + over/under) con la probabilidad final del partido. */
function buildMatchPick(
  league: League,
  m: UpcomingMatch,
  ctx: PickCtx,
  e: EspnEvent,
  lineupConfirmed: boolean,
  patch: LeaguePatch,
): MatchPick {
  const dists =
    ctx.kind === "soccer"
      ? soccerDists(ctx.xgHome, ctx.xgAway, m.hp, m.dp, m.ap)
      : usDists(league.espn, m.hp / 100, ctx.projTotal);
  return buildPick({
    home: m.home,
    away: m.away,
    hp: m.hp,
    dp: m.dp,
    ap: m.ap,
    dists,
    lines: e.lines,
    defaultTotal: ctx.kind === "soccer" ? 2.5 : undefined,
    marketWin: m.market ? { home: m.market.hp, away: m.market.ap } : undefined,
    shifts: { spread: patch.spread, total: patch.total },
    rules: {
      noUnderdogMl: league.espn === "football/nfl",
      totalMinProb: league.espn === "basketball/nba" ? 65 : undefined,
      bigFavNeedsLineup: league.kind === "soccer",
      lineupConfirmed,
    },
  });
}

// ── Mezcla con el mercado ─────────────────────────────
// Probabilidad final = 50 % modelo + 50 % mercado (Pinnacle sin margen), salvo que
// el parche diario (lib/patch.ts) la haya movido para esta liga (entre 30 % y 70 %).
// ¿Por qué? Pinnacle es la casa más afilada: sus cuotas ya traen lesiones,
// alineaciones y el dinero de apostadores profesionales. Nuestro modelo ve
// otras cosas (Elo, goles). Juntar las dos opiniones casi siempre acierta más
// que cualquiera de las dos sola.
function blendWithMarket(m: UpcomingMatch, fair: Partial<Record<Side, number>>, weight: number) {
  const mix = (model: number, market: number | undefined) =>
    market === undefined ? model / 100 : weight * (model / 100) + (1 - weight) * market;
  if (m.model.dp > 0) {
    if (fair.draw === undefined) return; // al mercado le falta el empate: no mezclamos
    [m.hp, m.dp, m.ap] = toPercents([mix(m.model.hp, fair.home), mix(m.model.dp, fair.draw), mix(m.model.ap, fair.away)]);
  } else {
    [m.hp, m.ap] = toPercents([mix(m.model.hp, fair.home), mix(m.model.ap, fair.away)]);
  }
  m.rec = pickRec(m.hp, m.dp, m.ap);
}

/** Momio americano → cuota decimal */
const toDecimal = (american: number) => (american > 0 ? 1 + american / 100 : 1 + 100 / Math.abs(american));

/** Si The Odds API no tiene el partido: el moneyline de DraftKings que trae ESPN, sin su margen. */
function draftKingsMarket(e: EspnEvent) {
  const ml = e.lines?.ml;
  if (!ml) return undefined;
  const book = e.lines!.provider || "DraftKings";
  const prices: Partial<Record<Side, number>> = { home: toDecimal(ml.home), away: toDecimal(ml.away) };
  if (ml.draw !== undefined) prices.draw = toDecimal(ml.draw);
  const sides = Object.keys(prices) as Side[];
  const total = sides.reduce((s, k) => s + 1 / prices[k]!, 0);
  const fair: Partial<Record<Side, number>> = {};
  const best: Partial<Record<Side, { price: number; book: string }>> = {};
  for (const k of sides) {
    fair[k] = 1 / prices[k]! / total;
    best[k] = { price: prices[k]!, book };
  }
  return { fair, best, source: book };
}

/**
 * Puntos (o goles) totales esperados en NBA/NFL/NHL, con la tabla:
 * lo que mete el local y le meten a la visita, y al revés, promediado.
 * A inicio de temporada se jala hacia el promedio de la liga (5 partidos "imaginarios").
 */
function expectedTotal(
  standingsList: [string, { gp: number; pf: number; pa: number }][],
  h: { gp: number; pf: number; pa: number } | undefined,
  a: { gp: number; pf: number; pa: number } | undefined,
) {
  const gp = standingsList.reduce((s, [, t]) => s + t.gp, 0);
  const pts = standingsList.reduce((s, [, t]) => s + t.pf, 0);
  if (!h || !a || gp === 0) return undefined;
  const avg = pts / gp; // puntos de un equipo por partido en la liga
  const K = 5;
  const rate = (x: number, games: number) => (x + avg * K) / (games + K);
  const hFor = rate(h.pf, h.gp), hAg = rate(h.pa, h.gp), aFor = rate(a.pf, a.gp), aAg = rate(a.pa, a.gp);
  return (hFor + aAg) / 2 + (aFor + hAg) / 2;
}

/** Junta las cuotas con el % del modelo y busca la apuesta con más valor. */
function marketInfo(
  m: UpcomingMatch,
  fair: Partial<Record<Side, number>>,
  best: Partial<Record<Side, { price: number; book: string }>>,
  source: string,
  league: League,
): MarketInfo {
  let hp: number, dp = 0, ap: number;
  if (fair.draw !== undefined) [hp, dp, ap] = toPercents([fair.home ?? 0, fair.draw, fair.away ?? 0]);
  else [hp, ap] = toPercents([fair.home ?? 0, fair.away ?? 0]);
  // Solo buscamos valor en el resultado recomendado (con la probabilidad final).
  const side: Side = m.rec === "Local" ? "home" : m.rec === "Empate" ? "draw" : "away";
  const finalPct = recProbability(m);
  const modelPct = side === "home" ? m.model.hp : side === "draw" ? m.model.dp : m.model.ap;
  const marketPct = side === "home" ? hp : side === "draw" ? dp : ap;
  const b = best[side];
  let value: MarketInfo["value"];
  let review: MarketInfo["review"];
  if (b) {
    const ev = expectedValue(finalPct / 100, b.price);
    // La distancia se mide con el modelo SOLO (la final ya trae la mitad del mercado).
    const gap = modelPct - marketPct;
    // Regla NFL: nunca marcar 💰 a un underdog (menos de 50 % en el mercado) solo por el EV del modelo.
    const nflDog = league.espn === "football/nfl" && marketPct < 50;
    if (ev > MAX_SANE_EV) review = { rec: m.rec, price: b.price, book: b.book, ev };
    else if (ev >= MIN_VALUE_EV && Math.abs(gap) < RADAR_GAP && !nflDog) value = { rec: m.rec, price: b.price, book: b.book, ev };
  }

  // Radar: el resultado donde el modelo y el mercado más se separan.
  const rows: [Recommendation, number, number][] = [
    ["Local", m.model.hp, hp],
    ["Visitante", m.model.ap, ap],
  ];
  if (m.model.dp > 0) rows.push(["Empate", m.model.dp, dp]);
  const [rs, rm, rk] = rows.sort((x, y) => Math.abs(y[1] - y[2]) - Math.abs(x[1] - x[2]))[0];
  const radar: MarketInfo["radar"] =
    Math.abs(rm - rk) >= RADAR_GAP ? { side: rs, model: rm, market: rk, gap: rm - rk, clues: [] } : undefined;

  return { hp, dp, ap, source, value, review, radar };
}

// ── Pistas del radar ──────────────────────────────────
// La app no puede SABER por qué el modelo y el mercado no coinciden; solo
// junta los datos que podrían explicarlo.

const WEATHER_ES: [RegExp, string][] = [
  [/snow|flurr/i, "nieve"],
  [/thunder|storm/i, "tormenta"],
  [/rain|shower|drizzle/i, "lluvia"],
  [/wind/i, "viento"],
  [/sleet|ice/i, "aguanieve"],
];

function radarClues(m: UpcomingMatch, e: EspnEvent, usElo: UsRatings | null): string[] {
  const clues: string[] = [];
  // 1) Lesiones / rotación (lib/alerts.ts)
  for (const a of m.alerts) clues.push(`${a.side === "home" ? m.home : m.away}: ${a.text}`);
  // 2) Clima feo (ESPN lo da casi solo en NFL)
  if (e.weather) {
    const bad = WEATHER_ES.find(([re]) => re.test(e.weather!.text));
    const t = e.weather.tempF;
    const cold = t !== undefined && t <= 35;
    if (bad || cold) {
      const c = t !== undefined ? `, ${Math.round(((t - 32) * 5) / 9)} °C` : "";
      clues.push(`Clima: ${bad ? bad[1] : "mucho frío"}${c}`);
    }
  }
  // 3) Racha: 4 o más ganados (o perdidos) de los últimos 5
  for (const [team, id, name] of [
    [e.home, e.home.id, m.home],
    [e.away, e.away.id, m.away],
  ] as const) {
    const f = team.form ?? usElo?.form?.[id];
    if (!f || f.length < 4) continue;
    const wins = [...f].filter((c) => c === "W" || c === "G").length;
    const losses = [...f].filter((c) => c === "L" || c === "P").length;
    if (wins >= 4) clues.push(`Forma: ${name} ganó ${wins} de sus últimos ${f.length}`);
    else if (losses >= 4) clues.push(`Forma: ${name} perdió ${losses} de sus últimos ${f.length}`);
  }
  return clues.length ? clues : ["Posible error del modelo"];
}

function pickRec(hp: number, dp: number, ap: number): Recommendation {
  if (hp >= dp && hp >= ap) return "Local";
  if (ap >= dp) return "Visitante";
  return "Empate";
}

// ── Confianza ─────────────────────────────────────────

/** Probabilidad (en %) de la opción que recomienda el modelo. */
export function recProbability(m: UpcomingMatch) {
  if (m.rec === "Local") return m.hp;
  if (m.rec === "Empate") return m.dp;
  return m.ap;
}

export type Confidence = "alta" | "media" | "baja";

/** Alta ≥ 65 %, Media 50–64 %, Baja < 50 % (reglas del PLAN.md). */
export function confidenceOf(m: UpcomingMatch): Confidence {
  const p = recProbability(m);
  if (p >= 65) return "alta";
  if (p >= 50) return "media";
  return "baja";
}
