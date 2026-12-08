import "server-only";
import { cacheLife } from "next/cache";
import { arr, obj, str } from "./espn";
import { getStandings } from "../espn";

// Ranking de defensas: cuánto PERMITE cada equipo por partido en cada rubro
// (puntos, rebotes, yardas aéreas, tiros a gol…). Sale de las estadísticas
// "Opponent" de ESPN (gratis, 1 sola consulta por liga, se guarda 6 horas).
// 1º = la defensa que MENOS permite (la más difícil); el último = la que más permite.

/** Rubro de la defensa que corresponde a cada mercado (ver MARKET_DEFS en markets.ts). */
export type DefenseStat = "pts" | "reb" | "ast" | "threes" | "pra" | "passYds" | "rushYds" | "rec" | "recYds" | "tds" | "sog" | "nhlPts" | "goals";

/** Para cada rubro: { idEquipo: { rank, perGame } } y cuántos equipos hay. */
export type DefenseRanks = { teams: number; stats: Partial<Record<DefenseStat, Record<string, { rank: number; perGame: number }>>> };

const SPORT_OF: Record<string, string> = { "basketball/nba": "basketball/nba", "football/nfl": "football/nfl", "hockey/nhl": "hockey/nhl" };

/** Cómo sacar cada rubro (por partido) de los números "Opponent" de un equipo. */
const RECIPES: Record<string, Partial<Record<DefenseStat, (v: (cat: string, name: string, own?: boolean) => number, gp: number) => number>>> = {
  "basketball/nba": {
    pts: (v, gp) => v("offensive", "points") / gp,
    reb: (v, gp) => v("general", "rebounds") / gp,
    ast: (v, gp) => v("offensive", "assists") / gp,
    threes: (v, gp) => v("offensive", "threePointFieldGoalsMade") / gp,
    pra: (v, gp) => (v("offensive", "points") + v("general", "rebounds") + v("offensive", "assists")) / gp,
  },
  "football/nfl": {
    passYds: (v, gp) => v("passing", "passingYards") / gp,
    rushYds: (v, gp) => v("rushing", "rushingYards") / gp,
    rec: (v, gp) => v("receiving", "receptions") / gp,
    recYds: (v, gp) => v("receiving", "receivingYards") / gp,
    tds: (v, gp) => (v("passing", "passingTouchdowns") + v("rushing", "rushingTouchdowns")) / gp,
  },
  "hockey/nhl": {
    // La NHL no trae la parte "Opponent": usamos la defensa propia (tiros y goles en contra).
    sog: (v, gp) => v("defensive", "shotsAgainst", true) / gp,
    nhlPts: (v, gp) => v("defensive", "goalsAgainst", true) / gp,
  },
};

export async function getDefenseRanks(espnPath: string): Promise<DefenseRanks | null> {
  "use cache: remote";
  if (espnPath.startsWith("soccer/")) return soccerRanks(espnPath);
  const sport = SPORT_OF[espnPath];
  const recipes = RECIPES[espnPath];
  if (!sport || !recipes) {
    cacheLife("days");
    return null;
  }
  try {
    const res = await fetch(`https://site.web.api.espn.com/apis/common/v3/sports/${sport}/statistics/byteam?category=opponent&limit=50`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`ESPN respondió ${res.status}`);
    const data = obj(await res.json());
    // Nombres de las columnas de cada categoría (vienen una vez arriba; la 2ª copia viene vacía).
    const names = new Map<string, string[]>();
    for (const c of arr(data.categories).map(obj)) {
      const n = arr(c.names).map(str);
      if (n.length && !names.has(str(c.name))) names.set(str(c.name), n);
    }

    const rows: { id: string; vals: Partial<Record<DefenseStat, number>> }[] = [];
    for (const t of arr(data.teams).map(obj)) {
      const id = str(obj(t.team).id);
      // "Opponent ..." = lo que le hicieron al equipo; "Own ..." = lo suyo.
      const opp = new Map<string, number[]>(), own = new Map<string, number[]>();
      for (const c of arr(t.categories).map(obj)) {
        const target = /^opponent/i.test(str(c.displayName)) ? opp : /^own/i.test(str(c.displayName)) ? own : null;
        target?.set(str(c.name), arr(c.values).map((x) => Number(x)));
      }
      const v = (cat: string, name: string, mine = false) => {
        const i = names.get(cat)?.indexOf(name) ?? -1;
        const x = i >= 0 ? (mine ? own : opp).get(cat)?.[i] : undefined;
        return Number.isFinite(x) ? (x as number) : NaN;
      };
      // Partidos jugados: "gamesPlayed" (NBA/NFL) o "games" (NHL), en la parte "general".
      const gp = [v("general", "gamesPlayed"), v("general", "games"), v("general", "gamesPlayed", true), v("general", "games", true)].find((x) => Number.isFinite(x) && x > 0);
      if (!id || !gp) continue;
      const vals: Partial<Record<DefenseStat, number>> = {};
      for (const [k, f] of Object.entries(recipes) as [DefenseStat, (typeof recipes)[DefenseStat]][]) {
        const x = f!(v, gp);
        if (Number.isFinite(x)) vals[k] = x;
      }
      rows.push({ id, vals });
    }
    if (rows.length < 10) throw new Error(`solo ${rows.length} equipos`);

    const out: DefenseRanks = { teams: rows.length, stats: {} };
    for (const k of Object.keys(recipes) as DefenseStat[]) {
      const list = rows.filter((r) => r.vals[k] !== undefined).sort((a, b) => a.vals[k]! - b.vals[k]!);
      if (!list.length) continue;
      out.stats[k] = Object.fromEntries(list.map((r, i) => [r.id, { rank: i + 1, perGame: Math.round(r.vals[k]! * 10) / 10 }]));
    }
    cacheLife({ stale: 3600, revalidate: 6 * 3600, expire: 2 * 86400 });
    return out;
  } catch (err) {
    console.error(`[defensas] ${espnPath}:`, err);
    cacheLife({ stale: 60, revalidate: 600, expire: 3600 });
    return null;
  }
}

/** Fútbol: goles recibidos por partido de la tabla de ESPN (1º = el que menos recibe). */
async function soccerRanks(espnPath: string): Promise<DefenseRanks | null> {
  try {
    const table = await getStandings(espnPath);
    const list = [...table.entries()].filter(([, t]) => t.gp > 0).map(([id, t]) => ({ id, x: t.pa / t.gp })).sort((a, b) => a.x - b.x);
    if (list.length < 8) throw new Error(`solo ${list.length} equipos`);
    cacheLife({ stale: 3600, revalidate: 6 * 3600, expire: 2 * 86400 });
    return { teams: list.length, stats: { goals: Object.fromEntries(list.map((r, i) => [r.id, { rank: i + 1, perGame: Math.round(r.x * 10) / 10 }])) } };
  } catch (err) {
    console.error(`[defensas] ${espnPath}:`, err);
    cacheLife({ stale: 60, revalidate: 600, expire: 3600 });
    return null;
  }
}
