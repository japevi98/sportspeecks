import "server-only";
import type { PickLeg } from "./bet-pick";
import { confidenceOf, type FinishedMatch, type LeagueData, type UpcomingMatch } from "./picks";
import { getScoreboard } from "./espn";
import { TIME_ZONE, type League } from "./leagues";
import { getSavedPredictions, type SavedLeg, type SavedPrediction } from "./tracker";

// Partidos EN VIVO con el marcador fresco. Los picks se guardan en caché ~10 min,
// pero un marcador en vivo de hace 10 min no sirve: aquí se le pide a ESPN el
// día de hoy SIN caché, y solo si hay (o podría haber) un partido en vivo.

const HOURS_4 = 4 * 60 * 60 * 1000;

const dayKey = (t: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(t)
    .replaceAll("-", "");

export type LiveMatch = FinishedMatch & { pre?: SavedPrediction };

export async function getLiveMatches(league: League, data: Extract<LeagueData, { ok: true }>): Promise<LiveMatch[]> {
  const now = Date.now();
  const cachedLive = data.finished.filter((m) => m.status === "live");
  const maybe =
    cachedLive.length > 0 ||
    data.upcoming.some((m) => Date.parse(m.kickoff) <= now && Date.parse(m.kickoff) > now - HOURS_4);
  if (!maybe) return [];

  let live: FinishedMatch[] = cachedLive;
  try {
    const keys = [...new Set([dayKey(now), dayKey(now - HOURS_4)])];
    const events = (await Promise.all(keys.map((k) => getScoreboard(league.espn, k)))).flat();
    const seen = new Set<string>();
    live = events
      .filter((e) => e.state === "in" && !seen.has(e.id) && seen.add(e.id))
      .map((e) => ({
        id: e.id,
        home: e.home.short,
        away: e.away.short,
        homeLogo: e.home.logo,
        awayLogo: e.away.logo,
        date: "",
        note: e.note,
        kickoff: e.date,
        season: e.season,
        status: "live" as const,
        score: `${e.home.score ?? "-"} - ${e.away.score ?? "-"}`,
        homeScore: Number(e.home.score ?? NaN),
        awayScore: Number(e.away.score ?? NaN),
        detail: e.detail,
        period: e.period,
        clock: e.clock,
      }));
  } catch (err) {
    console.error(`[en vivo] ${league.id}:`, err); // si ESPN falla, nos quedamos con lo de la caché
  }
  if (live.length === 0) return [];

  // Lo que dijo el modelo antes de empezar: 1º la base de datos (congelada al inicio);
  // si no hay, el pick que todavía esté en la caché.
  const saved = await getSavedPredictions(league.id, live.map((m) => m.id));
  return live.map((m) => {
    const fromCache = data.upcoming.find((u) => u.id === m.id);
    return { ...m, pre: saved.get(m.id) ?? (fromCache ? fromUpcoming(fromCache) : undefined) };
  });
}

/** Convierte un pick de la caché al mismo formato que la base de datos. */
export function fromUpcoming(m: UpcomingMatch): SavedPrediction {
  const toSaved = (l: PickLeg | undefined, isPick: boolean): SavedLeg | null =>
    l && l.market
      ? {
          label: l.label,
          prob: l.prob,
          odds: l.odds ?? null,
          grade: l.grade ?? null,
          isPick,
          result: null,
          market: l.market,
          team: l.team ?? null,
          line: l.line ?? null,
          kind: l.market === "total" ? (l.label.startsWith("Más") ? "over" : "under") : null,
        }
      : null;
  const p = m.pick;
  return {
    eventId: m.id,
    hp: m.hp,
    dp: m.dp,
    ap: m.ap,
    rec: m.rec,
    confidence: confidenceOf(m),
    hit: null,
    side: p ? (p.side ? toSaved(p.side, true) : toSaved(p.noPick, false)) : null,
    total: p ? (p.total ? toSaved(p.total, true) : toSaved(p.totalNoPick, false)) : null,
    spread: p?.spread ? toSaved(p.spread, ["derecha", "parlay", "caro"].includes(p.spread.grade ?? "")) : null,
    xgHome: m.xg?.home ?? null,
    xgAway: m.xg?.away ?? null,
    projTotal: p?.projTotal ?? null,
  };
}
