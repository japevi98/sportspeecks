import "server-only";
import { cacheLife } from "next/cache";
import { mean, type Prop, type PropGame, type PropKind } from "./stats";

// Props de la NFL. De ESPN (gratis) sacamos el boxscore de los últimos 10
// partidos de cada equipo: ahí viene lo que hizo cada jugador (yardas, TDs,
// recepciones, sacks...) y cada equipo. Con eso armamos la historia de cada prop.
// Los partidos ya jugados no cambian, así que se guardan en caché para siempre.

const BASE = "https://site.api.espn.com/apis/site/v2/sports/football/nfl";
const LAST_N = 10;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
/** "17/29" o "1-9" → [17, 29] / [1, 9]; "198" → [198] */
const nums = (v: unknown) => {
  const t = str(v).trim();
  return /^-?\d+(\.\d+)?$/.test(t) ? [Number(t)] : t.split(/[/-]/).map((x) => Number(x));
};

async function getJson(url: string): Promise<Obj> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`ESPN respondió ${res.status} en ${url}`);
  return obj(await res.json());
}

// ── Boxscore de un partido terminado ───────────────────

type TeamGame = Record<string, number>;
type PlayerGame = { id: string; name: string; s: Record<string, number> };
type GameBox = {
  eventId: string;
  date: string;
  teams: Record<string, { abbr: string; home: boolean; stats: TeamGame; players: PlayerGame[] }>;
};

/** Convierte las columnas de ESPN de cada categoría en números con nombre propio. */
function playerStats(category: string, keys: string[], stats: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  keys.forEach((k, i) => {
    const parts = k.split(/[/-]/), vals = nums(stats[i]);
    parts.forEach((p, j) => {
      if (Number.isFinite(vals[j])) out[`${category}.${p}`] = vals[j];
    });
  });
  return out;
}

async function gameBox(eventId: string): Promise<GameBox> {
  "use cache: remote";
  cacheLife("max"); // un partido terminado ya no cambia
  const s = await getJson(`${BASE}/summary?event=${eventId}`);
  const comp = obj(arr(obj(s.header).competitions)[0]);
  const teams: GameBox["teams"] = {};

  for (const c of arr(comp.competitors).map(obj)) {
    const id = str(c.id) || str(obj(c.team).id);
    teams[id] = { abbr: str(obj(c.team).abbreviation), home: c.homeAway === "home", stats: { points: Number(c.score) || 0 }, players: [] };
  }
  for (const t of arr(obj(s.boxscore).teams).map(obj)) {
    const team = teams[str(obj(t.team).id)];
    if (!team) continue;
    for (const st of arr(t.statistics).map(obj)) {
      const v = nums(st.displayValue);
      if (Number.isFinite(v[0])) team.stats[str(st.name)] = v[0];
      if (st.name === "completionAttempts" && Number.isFinite(v[1])) team.stats.passAttempts = v[1];
    }
  }
  for (const p of arr(obj(s.boxscore).players).map(obj)) {
    const team = teams[str(obj(p.team).id)];
    if (!team) continue;
    const byId = new Map<string, PlayerGame>();
    for (const cat of arr(p.statistics).map(obj)) {
      const keys = arr(cat.keys).map(str);
      for (const a of arr(cat.athletes).map(obj)) {
        const ath = obj(a.athlete);
        const id = str(ath.id);
        if (!id) continue;
        const pg = byId.get(id) ?? { id, name: str(ath.displayName), s: {} };
        Object.assign(pg.s, playerStats(str(cat.name), keys, arr(a.stats).map(str)));
        byId.set(id, pg);
      }
    }
    team.players = [...byId.values()];
  }
  return { eventId, date: str(comp.date), teams };
}

// ── Últimos partidos de un equipo ───────────────────────

function currentSeason() {
  const now = new Date();
  return now.getUTCMonth() + 1 >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
}

/** Ids de los partidos terminados de un equipo en una temporada (más reciente primero). */
async function finishedGames(teamId: string, season: number): Promise<{ id: string; date: string }[]> {
  "use cache: remote";
  if (season < currentSeason()) cacheLife("max");
  else cacheLife({ stale: 1800, revalidate: 3 * 3600, expire: 86400 });
  const data = await getJson(`${BASE}/teams/${teamId}/schedule?season=${season}`);
  return arr(data.events)
    .map(obj)
    .filter((e) => str(obj(obj(obj(arr(e.competitions)[0]).status).type).state) === "post")
    .map((e) => ({ id: str(e.id), date: str(e.date) }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

async function lastGames(teamId: string) {
  const season = currentSeason();
  let games = await finishedGames(teamId, season);
  if (games.length < LAST_N) games = [...games, ...(await finishedGames(teamId, season - 1).catch(() => []))];
  const ids = games.slice(0, LAST_N).map((g) => g.id);
  const boxes: GameBox[] = [];
  for (let i = 0; i < ids.length; i += 4) {
    const batch = await Promise.allSettled(ids.slice(i, i + 4).map(gameBox));
    for (const b of batch) if (b.status === "fulfilled") boxes.push(b.value);
  }
  return boxes.sort((a, b) => b.date.localeCompare(a.date));
}

// ── Armar los props ─────────────────────────────────────

const sum = (s: Record<string, number>, ...keys: string[]) => keys.reduce((t, k) => t + (s[k] ?? 0), 0);

/** Props de equipo: lo que hizo y lo que le hicieron (permitido). */
const TEAM_PROPS: { id: string; label: string; kind: PropKind; get: (me: TeamGame, opp: TeamGame, tds: number) => number }[] = [
  { id: "points", label: "Puntos del equipo", kind: "yards", get: (m) => m.points },
  { id: "total", label: "Puntos totales del partido", kind: "yards", get: (m, o) => m.points + o.points },
  { id: "tds", label: "Touchdowns", kind: "count", get: (_m, _o, tds) => tds },
  { id: "yards", label: "Yardas totales", kind: "yards", get: (m) => m.totalYards ?? 0 },
  { id: "passYds", label: "Yardas aéreas", kind: "yards", get: (m) => m.netPassingYards ?? 0 },
  { id: "rushYds", label: "Yardas terrestres", kind: "yards", get: (m) => m.rushingYards ?? 0 },
  { id: "intThrown", label: "Intercepciones lanzadas", kind: "count", get: (m) => m.interceptions ?? 0 },
  { id: "sacksTaken", label: "Sacks recibidos", kind: "count", get: (m) => m.sacksYardsLost ?? 0 },
  { id: "sacksMade", label: "Sacks hechos (defensa)", kind: "count", get: (_m, o) => o.sacksYardsLost ?? 0 },
  { id: "intsMade", label: "Intercepciones hechas (defensa)", kind: "count", get: (_m, o) => o.interceptions ?? 0 },
  { id: "yardsAllowed", label: "Yardas permitidas", kind: "yards", get: (_m, o) => o.totalYards ?? 0 },
  { id: "pointsAllowed", label: "Puntos permitidos", kind: "yards", get: (_m, o) => o.points },
];

/** Props de jugador según su rol. `test` decide si el jugador tiene ese rol (con su promedio por partido). */
const ROLES: { role: string; test: (avg: (k: string) => number) => boolean; props: { id: string; label: string; kind: PropKind; get: (s: Record<string, number>) => number }[] }[] = [
  {
    role: "QB",
    test: (avg) => avg("passing.passingAttempts") >= 15,
    props: [
      { id: "passYds", label: "Yardas de pase", kind: "yards", get: (s) => s["passing.passingYards"] ?? 0 },
      { id: "passTD", label: "TD de pase", kind: "count", get: (s) => s["passing.passingTouchdowns"] ?? 0 },
      { id: "passInt", label: "Intercepciones", kind: "count", get: (s) => s["passing.interceptions"] ?? 0 },
      { id: "completions", label: "Pases completos", kind: "count", get: (s) => s["passing.completions"] ?? 0 },
      { id: "qbRush", label: "Yardas terrestres", kind: "yards", get: (s) => s["rushing.rushingYards"] ?? 0 },
    ],
  },
  {
    role: "Corredor",
    test: (avg) => avg("rushing.rushingAttempts") >= 5 && avg("passing.passingAttempts") < 5,
    props: [
      { id: "rushYds", label: "Yardas terrestres", kind: "yards", get: (s) => s["rushing.rushingYards"] ?? 0 },
      { id: "rushAtt", label: "Acarreos", kind: "count", get: (s) => s["rushing.rushingAttempts"] ?? 0 },
    ],
  },
  {
    role: "Receptor",
    test: (avg) => avg("receiving.receivingTargets") >= 2.5 || avg("receiving.receptions") >= 2,
    props: [
      { id: "rec", label: "Recepciones", kind: "count", get: (s) => s["receiving.receptions"] ?? 0 },
      { id: "recYds", label: "Yardas de recepción", kind: "yards", get: (s) => s["receiving.receivingYards"] ?? 0 },
    ],
  },
  {
    role: "Anota TD",
    test: (avg) => avg("rushing.rushingAttempts") >= 5 || avg("receiving.receivingTargets") >= 2.5,
    props: [
      {
        id: "anyTD",
        label: "TD (cualquier forma)",
        kind: "count",
        get: (s) => sum(s, "rushing.rushingTouchdowns", "receiving.receivingTouchdowns", "kickReturns.kickReturnTouchdowns", "puntReturns.puntReturnTouchdowns"),
      },
    ],
  },
  {
    role: "Pateador",
    test: (avg) => avg("kicking.fieldGoalAttempts") >= 0.5,
    props: [{ id: "fg", label: "Field goals anotados", kind: "count", get: (s) => s["kicking.fieldGoalsMade"] ?? 0 }],
  },
  {
    role: "Defensa",
    test: (avg) => avg("defensive.sacks") >= 0.3 || avg("defensive.totalTackles") >= 5,
    props: [
      { id: "sacks", label: "Sacks", kind: "count", get: (s) => s["defensive.sacks"] ?? 0 },
      { id: "tackles", label: "Tacleadas totales", kind: "count", get: (s) => s["defensive.totalTackles"] ?? 0 },
    ],
  },
];

export type PlayerProps = { id: string; name: string; roles: string[]; games: number; injury?: string; props: Prop[] };
export type TeamProps = { id: string; abbr: string; name: string; logo?: string; teamProps: Prop[]; players: PlayerProps[]; gamesFound: number };
export type Injury = { team: string; name: string; status: string; detail: string };
export type NflProps =
  | { ok: true; date: string; home: TeamProps; away: TeamProps; injuries: Injury[] }
  | { ok: false; error: string };

function buildTeam(teamId: string, abbr: string, name: string, logo: string | undefined, boxes: GameBox[], injuries: Injury[]): TeamProps {
  const games = boxes.filter((b) => b.teams[teamId]);
  const oppOf = (b: GameBox) => Object.entries(b.teams).find(([id]) => id !== teamId)?.[1];
  const base = (b: GameBox): Omit<PropGame, "value"> => ({ eventId: b.eventId, date: b.date, opp: oppOf(b)?.abbr ?? "?", home: b.teams[teamId].home });

  // Equipo
  const teamProps: Prop[] = TEAM_PROPS.map((tp) => ({
    id: tp.id,
    label: tp.label,
    kind: tp.kind,
    games: games.map((b) => {
      const me = b.teams[teamId], opp = oppOf(b);
      const tds = me.players.reduce(
        (t, p) => t + sum(p.s, "rushing.rushingTouchdowns", "receiving.receivingTouchdowns", "interceptions.interceptionTouchdowns", "kickReturns.kickReturnTouchdowns", "puntReturns.puntReturnTouchdowns"),
        0,
      );
      return { ...base(b), value: tp.get(me.stats, opp?.stats ?? { points: 0 }, tds) };
    }),
  }));

  // Jugadores: solo los que jugaron en alguno de los últimos 3 partidos (así no salen los que ya no están).
  const recent = new Set(games.slice(0, 3).flatMap((b) => b.teams[teamId].players.map((p) => p.id)));
  const byPlayer = new Map<string, { name: string; rows: { b: GameBox; s: Record<string, number> }[] }>();
  for (const b of games)
    for (const p of b.teams[teamId].players) {
      if (!recent.has(p.id)) continue;
      const e = byPlayer.get(p.id) ?? { name: p.name, rows: [] };
      e.rows.push({ b, s: p.s });
      byPlayer.set(p.id, e);
    }

  const injuryOf = (n: string) => injuries.find((i) => i.team === abbr && i.name === n);
  const players: PlayerProps[] = [];
  for (const [id, { name, rows }] of byPlayer) {
    const avg = (k: string) => mean(rows.map((r) => r.s[k] ?? 0));
    const roles = ROLES.filter((r) => r.test(avg));
    if (!roles.length) continue;
    const inj = injuryOf(name);
    players.push({
      id,
      name,
      roles: roles.map((r) => r.role),
      games: rows.length,
      injury: inj ? `${inj.status}${inj.detail ? ` (${inj.detail})` : ""}` : undefined,
      props: roles.flatMap((r) =>
        r.props.map((pp) => ({ id: `${id}-${pp.id}`, label: pp.label, kind: pp.kind, games: rows.map((row) => ({ ...base(row.b), value: pp.get(row.s) })) })),
      ),
    });
  }
  // Orden: QB, luego por volumen (yardas totales de promedio).
  const volume = (p: PlayerProps) =>
    (p.roles.includes("QB") ? 1e6 : 0) + mean(p.props.filter((x) => x.kind === "yards").map((x) => mean(x.games.map((g) => g.value))));
  players.sort((a, b) => volume(b) - volume(a));

  return { id: teamId, abbr, name, logo, teamProps, players, gamesFound: games.length };
}

/** Todo lo de un partido por jugarse: props de los dos equipos y lesionados. */
export async function getNflProps(eventId: string): Promise<NflProps> {
  "use cache: remote";
  try {
    const s = await getJson(`${BASE}/summary?event=${eventId}`);
    const comp = obj(arr(obj(s.header).competitions)[0]);
    const comps = arr(comp.competitors).map(obj);
    const h = comps.find((c) => c.homeAway === "home"), a = comps.find((c) => c.homeAway === "away");
    if (!h || !a) return { ok: false, error: "No encontré ese partido en ESPN." };

    const injuries: Injury[] = arr(s.injuries).flatMap((t) => {
      const team = str(obj(obj(t).team).abbreviation);
      return arr(obj(t).injuries).map((raw) => {
        const i = obj(raw);
        const d = obj(i.details);
        return { team, name: str(obj(i.athlete).displayName), status: str(i.status), detail: [str(d.type), str(d.detail)].filter((x) => x && x !== "Not Specified").join(", ") };
      });
    });

    const team = (c: Obj) => {
      const t = obj(c.team);
      return { id: str(t.id) || str(c.id), abbr: str(t.abbreviation), name: str(t.displayName), logo: str(arr(t.logos).map(obj)[0]?.href) || str(t.logo) || undefined };
    };
    const ht = team(h), at = team(a);
    const [hb, ab] = await Promise.all([lastGames(ht.id), lastGames(at.id)]);
    cacheLife({ stale: 600, revalidate: 1800, expire: 86400 }); // lesionados cambian: cada ~30 min
    return {
      ok: true,
      date: str(comp.date),
      home: buildTeam(ht.id, ht.abbr, ht.name, ht.logo, hb, injuries),
      away: buildTeam(at.id, at.abbr, at.name, at.logo, ab, injuries),
      injuries,
    };
  } catch (err) {
    console.error("[props nfl]", err);
    cacheLife({ stale: 30, revalidate: 60, expire: 300 });
    return { ok: false, error: "No se pudieron cargar los datos de ESPN en este momento." };
  }
}
