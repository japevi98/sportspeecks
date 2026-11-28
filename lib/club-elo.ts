import "server-only";
import { cacheLife } from "next/cache";
import { predictFromGoals, type MatchPrediction } from "./elo";
import { getScoreboard } from "./espn";
import { SPORTS, TIME_ZONE } from "./leagues";

// Elo para clubes de fútbol (igual idea que el Mundial, ver lib/elo.ts).
// Cada club tiene un "rating". Cuando gana, le quita puntos al que pierde;
// cuanto más inesperado el resultado, más puntos se mueven.
// Ventajas contra el modelo de la tabla:
//  - No empieza de cero cada temporada (se acuerda de los años anteriores).
//  - Le pesa más lo reciente (cada partido mueve el rating).
//  - Toma en cuenta a quién le ganaste: ganarle al líder vale más que al último.
// Los datos salen de ESPN (gratis). ESPN usa el mismo id de club en todas las
// competencias, así que la Champions conecta a las ligas de Europa entre sí.

// ── Parámetros (elegidos con scripts/backtest-elo.mjs) ──
// Probado con ~6,000 partidos de jul 2024 a nov 2026: le gana al modelo de la
// tabla en las 7 ligas (aciertos 49.4 % → 51.9 %; picks de confianza alta
// 66 % → 74 % de aciertos).
/** Cuánto se mueve el rating en cada partido. */
const K = 20;
/** Puntos de Elo extra por jugar en casa (solo para actualizar el rating). */
const HOME_ELO = 75;
/** Qué tanto cambia la diferencia de Elo los goles esperados. */
const SLOPE = 0.6;
/**
 * Corrección de empates (Dixon-Coles). Sin ella el modelo daba 22.8 % de
 * empates y en la realidad hay 24.4 %; con -0.1 da 24.9 %. No cambia cuántos
 * picks acierta, pero los % quedan más cerca de la realidad (log loss 1.0003 → 0.9994),
 * que es lo que importa al comparar contra las cuotas.
 */
const RHO = -0.1;
/** Partidos mínimos que debe tener un club para usar su Elo. */
const MIN_GAMES = 8;
/** Desde cuándo descargamos resultados. */
const HISTORY_FROM = "202207";

/** Rating con el que empieza un club la primera vez que lo vemos, por liga. */
const SEED: Record<string, number> = {
  "soccer/eng.1": 1600,
  "soccer/esp.1": 1580,
  "soccer/ger.1": 1560,
  "soccer/ita.1": 1560,
  "soccer/mex.1": 1500,
  "soccer/usa.1": 1500,
};
/** Clubes que solo vemos en la Champions (Portugal, Países Bajos...). */
const OTHER_SEED = 1450;
/** Un club que aparece después (recién ascendido) empieza un poco abajo. */
const PROMOTED_PENALTY = 80;
const DAY = 24 * 60 * 60 * 1000;

export type HistMatch = { league: string; date: string; homeId: string; awayId: string; hs: number; as: number };

export type ClubRatings = {
  ratings: Record<string, number>;
  games: Record<string, number>;
  /** Goles promedio de local y de visita en cada liga */
  goals: Record<string, [number, number]>;
};

/** Recorre todos los partidos en orden y calcula el Elo de cada club. Función pura. */
export function buildClubRatings(matches: HistMatch[]): ClubRatings {
  const r = new Map<string, number>();
  const games = new Map<string, number>();
  const firstSeen = new Map<string, number>();
  const goals = new Map<string, { n: number; h: number; a: number }>();

  const get = (id: string, league: string, t: number) => {
    if (!r.has(id)) {
      const base = SEED[league] ?? OTHER_SEED;
      const late = league in SEED && t - (firstSeen.get(league) ?? Infinity) > 300 * DAY;
      r.set(id, late ? base - PROMOTED_PENALTY : base);
    }
    return r.get(id)!;
  };

  for (const m of [...matches].sort((a, b) => a.date.localeCompare(b.date))) {
    const t = Date.parse(m.date);
    if (!firstSeen.has(m.league)) firstSeen.set(m.league, t);
    const rh = get(m.homeId, m.league, t);
    const ra = get(m.awayId, m.league, t);
    const expected = 1 / (10 ** (-(rh - ra + HOME_ELO) / 400) + 1);
    const result = m.hs > m.as ? 1 : m.hs === m.as ? 0.5 : 0;
    const gd = Math.abs(m.hs - m.as);
    const mult = gd <= 1 ? 1 : gd === 2 ? 1.5 : (11 + gd) / 8;
    const change = K * mult * (result - expected);
    r.set(m.homeId, rh + change);
    r.set(m.awayId, ra - change);
    for (const id of [m.homeId, m.awayId]) games.set(id, (games.get(id) ?? 0) + 1);
    const g = goals.get(m.league) ?? { n: 0, h: 0, a: 0 };
    g.n++;
    g.h += m.hs;
    g.a += m.as;
    goals.set(m.league, g);
  }

  return {
    ratings: Object.fromEntries(r),
    games: Object.fromEntries(games),
    goals: Object.fromEntries([...goals].filter(([, g]) => g.n >= 30).map(([l, g]) => [l, [g.h / g.n, g.a / g.n]])),
  };
}

/** Predicción con Elo. Regresa null si alguno de los dos clubes tiene pocos partidos. */
export function predictClub(cr: ClubRatings, league: string, homeId: string, awayId: string): MatchPrediction | null {
  const rh = cr.ratings[homeId], ra = cr.ratings[awayId];
  if (rh === undefined || ra === undefined) return null;
  if ((cr.games[homeId] ?? 0) < MIN_GAMES || (cr.games[awayId] ?? 0) < MIN_GAMES) return null;
  const [baseHome, baseAway] = cr.goals[league] ?? [1.5, 1.15];
  const diff = rh - ra;
  return predictFromGoals(baseHome * Math.exp((SLOPE * diff) / 400), baseAway * Math.exp((-SLOPE * diff) / 400), RHO);
}

// ── Descarga de resultados ──────────────────────────────

/** Meses desde HISTORY_FROM hasta el actual, en formato "202611". */
function monthsUntilNow() {
  const now = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit" })
    .format(Date.now())
    .replace("-", "");
  const out: string[] = [];
  let y = Number(HISTORY_FROM.slice(0, 4)), m = Number(HISTORY_FROM.slice(4));
  for (;;) {
    const key = `${y}${String(m).padStart(2, "0")}`;
    if (key > now) break;
    out.push(key);
    if (++m > 12) { m = 1; y++; }
  }
  return { months: out, current: now };
}

/**
 * Resultados de un mes de una liga. Los meses pasados ya no cambian, así que
 * se guardan en caché mucho tiempo; el mes actual se refresca cada pocas horas.
 */
async function monthResults(espnPath: string, month: string, isPast: boolean): Promise<HistMatch[]> {
  // "remote" = caché compartida de Vercel: no se pierde cuando el servidor se reinicia.
  "use cache: remote";
  if (isPast) cacheLife("max");
  else cacheLife({ stale: 1800, revalidate: 3 * 3600, expire: 86400 });
  const events = await getScoreboard(espnPath, month);
  return events
    .filter((e) => e.state === "post" && e.home.score !== undefined && e.away.score !== undefined)
    .map((e) => ({ league: espnPath, date: e.date, homeId: e.home.id, awayId: e.away.id, hs: Number(e.home.score), as: Number(e.away.score) }))
    .filter((m) => Number.isFinite(m.hs) && Number.isFinite(m.as));
}

/** Ratings Elo de todos los clubes. Se recalculan cada ~3 horas. */
export async function getClubRatings(): Promise<ClubRatings> {
  "use cache: remote";
  const leagues = SPORTS.find((s) => s.id === "soccer")!.leagues.map((l) => l.espn);
  const { months, current } = monthsUntilNow();
  const jobs = leagues.flatMap((l) => months.map((m) => [l, m] as const));

  // De 8 en 8 para no saturar a ESPN.
  const results: HistMatch[][] = [];
  let failed = 0;
  for (let i = 0; i < jobs.length; i += 8) {
    const batch = await Promise.allSettled(jobs.slice(i, i + 8).map(([l, m]) => monthResults(l, m, m < current)));
    for (const b of batch) {
      if (b.status === "fulfilled") results.push(b.value);
      else failed++;
    }
  }
  if (failed > jobs.length * 0.1) throw new Error(`ESPN falló en ${failed} de ${jobs.length} meses`);

  // Quitamos repetidos (un partido puede salir en dos meses por la zona horaria).
  const unique = new Map<string, HistMatch>();
  for (const m of results.flat()) unique.set(`${m.league}|${m.date}|${m.homeId}|${m.awayId}`, m);

  cacheLife({ stale: 1800, revalidate: 3 * 3600, expire: 86400 });
  return buildClubRatings([...unique.values()]);
}
