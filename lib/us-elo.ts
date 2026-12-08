import "server-only";
import { cacheLife } from "next/cache";

// Elo para NBA, NHL y NFL (misma idea que el Elo del fútbol, ver lib/club-elo.ts).
// Cada equipo tiene un rating; al ganar le quita puntos al que pierde. Ganar por
// mucho mueve más el rating, pero menos si ya eras el favorito (así no se
// "infla" un equipo que solo le gana fácil a los malos). Entre temporadas el
// rating se acerca al promedio, porque los equipos cambian jugadores.
//
// Probado con partidos de sep 2023 a nov 2026 (scripts/backtest-us.mjs) contra
// el modelo de antes (Pitágoras + log5):
//   NBA: log loss 0.613 → 0.608, aciertos 66.0 % → 66.1 %
//   NHL: log loss 0.683 → 0.673, aciertos 55.5 % → 57.5 %
//   NFL: log loss 0.645 → 0.632, aciertos 60.4 % → 65.3 %

const BASE = "https://site.api.espn.com/apis/site/v2/sports";

type Params = {
  /** Cuánto se mueve el rating en cada partido */
  k: number;
  /** Puntos de Elo extra por jugar en casa */
  home: number;
  /** Qué tanto regresa el rating al promedio al empezar otra temporada (0–1) */
  regress: number;
  /** Mes (1–12) en que empieza la temporada, para saber cuál es la actual */
  startMonth: number;
  /** ESPN nombra la temporada por el año en que termina (NBA/NHL) o en que empieza (NFL) */
  namedByEndYear: boolean;
};

const PARAMS: Record<string, Params> = {
  "basketball/nba": { k: 12, home: 50, regress: 0.5, startMonth: 9, namedByEndYear: true },
  "hockey/nhl": { k: 8, home: 25, regress: 0.25, startMonth: 9, namedByEndYear: true },
  "football/nfl": { k: 20, home: 25, regress: 0.5, startMonth: 3, namedByEndYear: false },
};
/** Temporadas que descargamos: la actual y las 2 anteriores. */
const SEASONS_BACK = 2;
/** Partidos mínimos que debe tener un equipo para usar su Elo. */
const MIN_GAMES = 10;

export type UsGame = { date: string; season: number; homeId: string; awayId: string; hs: number; as: number; neutral: boolean };
export type UsRatings = {
  ratings: Record<string, number>;
  games: Record<string, number>;
  neutralHome: number;
  /** Últimos 5 resultados de cada equipo, del más viejo al más nuevo ("GGPGG"; G = ganó, P = perdió) */
  form?: Record<string, string>;
};

/**
 * Recorre todos los partidos en orden y calcula el Elo de cada equipo. Función pura.
 * `onMatch` (opcional) recibe cada partido con la diferencia de Elo de ANTES de jugarse
 * (con la ventaja de local), solo si los dos ya tenían suficientes partidos. Lo usa la
 * prueba de la capa de contexto (lib/context.ts).
 */
export function buildUsRatings(espnPath: string, list: UsGame[], onMatch?: (g: UsGame, diff: number) => void): UsRatings {
  const prm = PARAMS[espnPath];
  const r = new Map<string, number>();
  const season = new Map<string, number>();
  const games = new Map<string, number>();
  const form = new Map<string, string>();
  const get = (id: string, s: number) => {
    if (!r.has(id)) r.set(id, 1500);
    if (season.has(id) && season.get(id) !== s) r.set(id, r.get(id)! - prm.regress * (r.get(id)! - 1500));
    season.set(id, s);
    return r.get(id)!;
  };
  for (const g of [...list].sort((a, b) => a.date.localeCompare(b.date))) {
    const rh = get(g.homeId, g.season), ra = get(g.awayId, g.season);
    const diff = rh - ra + (g.neutral ? 0 : prm.home);
    if (onMatch && (games.get(g.homeId) ?? 0) >= MIN_GAMES && (games.get(g.awayId) ?? 0) >= MIN_GAMES) onMatch(g, diff);
    const expected = 1 / (1 + 10 ** (-diff / 400));
    const result = g.hs > g.as ? 1 : g.hs === g.as ? 0.5 : 0;
    // Diferencia del ganador: si el favorito gana por mucho, cuenta un poco menos.
    const winnerDiff = result === 1 ? diff : result === 0 ? -diff : 0;
    const mult = Math.log(Math.abs(g.hs - g.as) + 1) * (2.2 / (winnerDiff * 0.001 + 2.2));
    const change = prm.k * mult * (result - expected);
    r.set(g.homeId, rh + change);
    r.set(g.awayId, ra - change);
    for (const id of [g.homeId, g.awayId]) games.set(id, (games.get(id) ?? 0) + 1);
    if (g.hs !== g.as) {
      form.set(g.homeId, ((form.get(g.homeId) ?? "") + (g.hs > g.as ? "G" : "P")).slice(-5));
      form.set(g.awayId, ((form.get(g.awayId) ?? "") + (g.as > g.hs ? "G" : "P")).slice(-5));
    }
  }
  return { ratings: Object.fromEntries(r), games: Object.fromEntries(games), neutralHome: prm.home, form: Object.fromEntries(form) };
}

/** Probabilidad (0–1) de que gane el local según Elo, o null si falta historial. */
export function predictUsElo(ur: UsRatings, homeId: string, awayId: string, shift = 0): number | null {
  const rh = ur.ratings[homeId], ra = ur.ratings[awayId];
  if (rh === undefined || ra === undefined) return null;
  if ((ur.games[homeId] ?? 0) < MIN_GAMES || (ur.games[awayId] ?? 0) < MIN_GAMES) return null;
  return 1 / (1 + 10 ** (-(rh - ra + ur.neutralHome + shift) / 400));
}

// ── Descarga (calendario de cada equipo: pocas peticiones) ──

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

async function getJson(url: string): Promise<Obj> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`ESPN respondió ${res.status} en ${url}`);
  return obj(await res.json());
}

function currentSeason(prm: Params) {
  const now = new Date();
  const y = now.getUTCFullYear(), m = now.getUTCMonth() + 1;
  const startYear = m >= prm.startMonth ? y : y - 1;
  return prm.namedByEndYear ? startYear + 1 : startYear;
}

/** Ids de los equipos de la liga. Casi nunca cambian. */
async function teamIds(espnPath: string): Promise<string[]> {
  "use cache: remote";
  cacheLife("weeks");
  const data = await getJson(`${BASE}/${espnPath}/teams?limit=100`);
  return arr(obj(arr(obj(arr(data.sports)[0]).leagues)[0]).teams).map((t) => str(obj(obj(t).team).id)).filter(Boolean);
}

/** Partidos terminados de un equipo en una temporada. Las temporadas pasadas ya no cambian. */
async function teamSeason(espnPath: string, teamId: string, season: number, seasonType: number, isPast: boolean): Promise<UsGame[]> {
  "use cache: remote";
  if (isPast) cacheLife("max");
  else cacheLife({ stale: 1800, revalidate: 3 * 3600, expire: 86400 });
  const data = await getJson(`${BASE}/${espnPath}/teams/${teamId}/schedule?season=${season}&seasontype=${seasonType}`);
  const out: UsGame[] = [];
  for (const raw of arr(data.events)) {
    const e = obj(raw);
    const c = obj(arr(e.competitions)[0]);
    if (str(obj(obj(c.status).type).state) !== "post") continue;
    const comps = arr(c.competitors).map(obj);
    const h = comps.find((x) => x.homeAway === "home"), a = comps.find((x) => x.homeAway === "away");
    if (!h || !a) continue;
    const score = (x: Obj) => Number(typeof x.score === "object" ? obj(x.score).value : x.score);
    const hs = score(h), as = score(a);
    if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
    out.push({ date: str(e.date), season, homeId: str(obj(h.team).id), awayId: str(obj(a.team).id), hs, as, neutral: c.neutralSite === true });
  }
  return out;
}

/** Ratings Elo de una liga (NBA, NHL o NFL). Se recalculan cada ~3 horas. */
export async function getUsRatings(espnPath: string): Promise<UsRatings> {
  "use cache: remote";
  const games = await loadUsGames(espnPath);
  cacheLife({ stale: 1800, revalidate: 3 * 3600, expire: 86400 });
  return buildUsRatings(espnPath, games);
}

/** Partidos terminados de la temporada actual y las 2 anteriores (cada calendario viene de su propia caché). */
export async function loadUsGames(espnPath: string): Promise<UsGame[]> {
  const prm = PARAMS[espnPath];
  if (!prm) throw new Error(`Sin parámetros de Elo para ${espnPath}`);
  const current = currentSeason(prm);
  const teams = await teamIds(espnPath);
  const jobs: [string, number, number][] = [];
  for (let s = current - SEASONS_BACK; s <= current; s++) for (const t of [2, 3]) for (const id of teams) jobs.push([id, s, t]);

  // De 4 en 4 para no saturar a ESPN.
  const games = new Map<string, UsGame>();
  let failed = 0;
  for (let i = 0; i < jobs.length; i += 4) {
    const batch = await Promise.allSettled(jobs.slice(i, i + 4).map(([id, s, t]) => teamSeason(espnPath, id, s, t, s < current)));
    for (const b of batch) {
      if (b.status === "rejected") failed++;
      // Cada partido sale en el calendario de los dos equipos: lo guardamos una vez.
      else for (const g of b.value) games.set(`${g.date}|${g.homeId}|${g.awayId}`, g);
    }
  }
  if (failed > jobs.length * 0.1) throw new Error(`ESPN falló en ${failed} de ${jobs.length} calendarios`);
  return [...games.values()];
}
