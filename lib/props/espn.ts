import "server-only";
import { cacheLife } from "next/cache";
import { mean, type Prop, type PropGame, type PropKind } from "./stats";

// Motor de props común para todas las ligas de ESPN (NFL, NBA, fútbol, NHL).
// De ESPN (gratis) sacamos el boxscore de los últimos 10 partidos de cada
// equipo: lo que hizo cada jugador y cada equipo. Cada liga solo dice qué
// props quiere (lib/props/nfl.ts, lib/props/nba.ts).
// Los partidos ya jugados no cambian, así que se guardan en caché para siempre.

const LAST_N = 10;
/**
 * Para el acierto "de temporada" y "vs este rival" (Props del día, v0.5.2) bajamos hasta
 * 20 partidos de la temporada actual. El modelo sigue usando solo los últimos 10.
 * Los boxscores se guardan para siempre, así que solo cuesta la primera vez.
 */
const SEASON_N = 20;

type Obj = Record<string, unknown>;
export const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
/** "17/29" o "1-9" → [17, 29] / [1, 9]; "198" → [198]; "+3" → [3]; "21:30" (minutos) → [21.5] */
const nums = (v: unknown) => {
  const t = str(v).trim();
  const clock = /^(\d+):(\d{2})$/.exec(t);
  if (clock) return [Number(clock[1]) + Number(clock[2]) / 60];
  return /^[-+]?\d+(\.\d+)?$/.test(t) ? [Number(t)] : t.split(/[/-]/).map((x) => Number(x));
};

export async function getJson(url: string): Promise<Obj> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`ESPN respondió ${res.status} en ${url}`);
  return obj(await res.json());
}

const base = (path: string) => `https://site.api.espn.com/apis/site/v2/sports/${path}`;

// ── Tipos que usan las ligas ────────────────────────────

export type Stats = Record<string, number>;
export type PlayerGame = { id: string; name: string; pos: string; s: Stats };
/** Un equipo en un partido: sus números, puntos por periodo y sus jugadores. */
export type TeamSide = { abbr: string; home: boolean; stats: Stats; periods: number[]; players: PlayerGame[] };
type GameBox = { eventId: string; date: string; teams: Record<string, TeamSide> };

type PropDef<A extends unknown[]> = { id: string; label: string; kind: PropKind; step?: number; minCv?: number; venue?: boolean; get: (...a: A) => number };
export type TeamPropDef = PropDef<[me: TeamSide, opp: TeamSide]>;
export type PlayerPropDef = PropDef<[s: Stats]>;
/** Un rol de jugador (QB, Receptor...). `test` decide si lo tiene, con su promedio por partido. */
export type RoleDef = { role: string; test: (avg: (k: string) => number) => boolean; props: PlayerPropDef[] };

export type SportConfig = {
  /**
   * Qué calendarios extra pedir si "ahora" no alcanza para 10 partidos.
   * Si no se pone: temporada regular de este año y la del año pasado (NFL/NBA).
   */
  fallbacks?: (year: number) => { query: string; old: boolean }[];
  teamProps: TeamPropDef[];
  roles: RoleDef[];
  /** Texto corto junto al nombre del jugador (p. ej. "QB, Corredor" o "F · 32 min") */
  tag: (roles: string[], avg: (k: string) => number, pos: string) => string;
  /** Orden de los jugadores: el número más alto sale primero */
  rank: (roles: string[], avg: (k: string) => number, props: Prop[]) => number;
};

export type PlayerProps = {
  id: string;
  name: string;
  tag: string;
  games: number;
  injury?: string;
  props: Prop[];
  /** Fútbol: de 0 a 1, qué tan seguido fue titular en sus últimos partidos */
  startRate?: number;
  /** Ajuste por alineación/lesiones de hoy (lib/props/lineup.ts): id del prop ("pts") → "+18 % por la baja de X" */
  adjusted?: Record<string, string>;
};
export type TeamProps = { id: string; abbr: string; name: string; logo?: string; teamProps: Prop[]; players: PlayerProps[]; gamesFound: number };
export type Injury = { team: string; name: string; status: string; detail: string };
export type MatchProps =
  | { ok: true; date: string; home: TeamProps; away: TeamProps; injuries: Injury[] }
  | { ok: false; error: string };

// ── Boxscore de un partido terminado ───────────────────

/** Convierte las columnas de ESPN de cada categoría en números con nombre propio. */
function playerStats(category: string, keys: string[], stats: string[]): Stats {
  const out: Stats = {};
  keys.forEach((k, i) => {
    const parts = k.split(/[/-]/), vals = nums(stats[i]);
    parts.forEach((p, j) => {
      if (Number.isFinite(vals[j])) out[category ? `${category}.${p}` : p] = vals[j];
    });
  });
  return out;
}

async function gameBox(path: string, eventId: string): Promise<GameBox> {
  "use cache: remote";
  cacheLife("max"); // un partido terminado ya no cambia
  const s = await getJson(`${base(path)}/summary?event=${eventId}`);
  const comp = obj(arr(obj(s.header).competitions)[0]);
  const teams: GameBox["teams"] = {};

  for (const c of arr(comp.competitors).map(obj)) {
    const id = str(c.id) || str(obj(c.team).id);
    teams[id] = {
      abbr: str(obj(c.team).abbreviation),
      home: c.homeAway === "home",
      stats: { points: Number(c.score) || 0 },
      periods: arr(c.linescores).map((l) => Number(str(obj(l).displayValue) || obj(l).value) || 0),
      players: [],
    };
  }
  for (const t of arr(obj(s.boxscore).teams).map(obj)) {
    const team = teams[str(obj(t.team).id)];
    if (!team) continue;
    for (const st of arr(t.statistics).map(obj)) {
      const name = str(st.name), v = nums(st.displayValue), parts = name.split("-");
      // "fieldGoalsMade-fieldGoalsAttempted" = "39-90" → dos números con su nombre
      if (parts.length > 1 && parts.length === v.length) parts.forEach((p, j) => Number.isFinite(v[j]) && (team.stats[p] = v[j]));
      else if (Number.isFinite(v[0])) team.stats[name] = v[0];
      if (name === "completionAttempts" && Number.isFinite(v[1])) team.stats.passAttempts = v[1];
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
        const stats = arr(a.stats).map(str);
        if (!id || a.didNotPlay === true || stats.length === 0) continue; // no jugó
        const pg = byId.get(id) ?? { id, name: str(ath.displayName), pos: str(obj(ath.position).abbreviation), s: {} };
        Object.assign(pg.s, playerStats(str(cat.name), keys, stats));
        byId.set(id, pg);
      }
    }
    team.players = [...byId.values()];
  }
  // Fútbol: los jugadores no vienen en boxscore.players sino en "rosters",
  // cada uno con su lista de estadísticas { name, value }.
  for (const r of arr(s.rosters).map(obj)) {
    const team = teams[str(obj(r.team).id)];
    if (!team || team.players.length) continue;
    for (const raw of arr(r.roster).map(obj)) {
      const ath = obj(raw.athlete);
      const st: Stats = {};
      for (const x of arr(raw.stats).map(obj)) {
        const n = Number(x.value);
        if (Number.isFinite(n)) st[str(x.name)] = n;
      }
      if (!str(ath.id) || !(st.appearances >= 1)) continue; // no entró a la cancha
      const pos = str(obj(raw.position).abbreviation);
      st.starter = raw.starter === true ? 1 : 0;
      st.goalkeeper = pos === "G" ? 1 : 0;
      team.players.push({ id: str(ath.id), name: str(ath.displayName), pos, s: st });
    }
  }
  return { eventId, date: str(comp.date), teams };
}

/**
 * Para calificar props (lib/props/tracker.ts): ¿ya terminó el partido? y, si sí, lo
 * que hizo cada jugador en cada prop ("idJugador-idProp" → valor). Revisa el estado
 * SIN caché antes de leer el boxscore, que sí se guarda para siempre.
 */
export async function finishedPropValues(cfg: SportConfig, path: string, eventId: string): Promise<Record<string, number> | null> {
  const s = await getJson(`${base(path)}/summary?event=${eventId}`);
  const comp = obj(arr(obj(s.header).competitions)[0]);
  const type = obj(obj(comp.status).type);
  if (str(type.state) !== "post" || type.completed === false) return null;
  const box = await gameBox(path, eventId);
  const out: Record<string, number> = {};
  for (const side of Object.values(box.teams))
    for (const p of side.players) for (const r of cfg.roles) for (const pp of r.props) out[`${p.id}-${pp.id}`] = pp.get(p.s);
  return out;
}

// ── Últimos partidos de un equipo ───────────────────────

type Schedule = { year: number; games: { id: string; date: string }[] };

/** Partidos terminados (temporada regular y playoffs) del calendario de un equipo. */
async function schedule(path: string, teamId: string, query: string, old: boolean): Promise<Schedule> {
  "use cache: remote";
  if (old) cacheLife("max");
  else cacheLife({ stale: 1800, revalidate: 3 * 3600, expire: 86400 });
  const data = await getJson(`${base(path)}/teams/${teamId}/schedule${query}`);
  const games = arr(data.events)
    .map(obj)
    .filter((e) => Number(obj(e.seasonType).type) !== 1) // sin pretemporada
    .filter((e) => str(obj(obj(obj(arr(e.competitions)[0]).status).type).state) === "post")
    .map((e) => ({ id: str(e.id), date: str(e.date) }));
  return { year: Number(obj(data.season).year) || new Date().getUTCFullYear(), games };
}

const US_FALLBACKS = (year: number) => [
  { query: `?season=${year}&seasontype=2`, old: false },
  { query: `?season=${year - 1}&seasontype=2`, old: true },
];

async function lastGames(cfg: SportConfig, path: string, teamId: string) {
  // 1) lo que ESPN considera "ahora"; 2) si no alcanza, temporadas anteriores.
  const now = await schedule(path, teamId, "", false);
  const seen = new Map(now.games.map((g) => [g.id, g]));
  for (const { query, old } of (cfg.fallbacks ?? US_FALLBACKS)(now.year)) {
    if (seen.size >= LAST_N) break;
    const s = await schedule(path, teamId, query, old).catch(() => null);
    for (const g of s?.games ?? []) seen.set(g.id, g);
  }
  const lastIds = [...seen.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, LAST_N).map((g) => g.id);
  const seasonIds = [...now.games].sort((a, b) => b.date.localeCompare(a.date)).slice(0, SEASON_N).map((g) => g.id);
  const ids = [...new Set([...lastIds, ...seasonIds])];
  const boxes: GameBox[] = [];
  for (let i = 0; i < ids.length; i += 4) {
    const batch = await Promise.allSettled(ids.slice(i, i + 4).map((id) => gameBox(path, id)));
    for (const b of batch) if (b.status === "fulfilled") boxes.push(b.value);
  }
  return { boxes: boxes.sort((a, b) => b.date.localeCompare(a.date)), seasonIds: new Set(seasonIds) };
}

// ── Armar los props ─────────────────────────────────────

const EMPTY: TeamSide = { abbr: "?", home: false, stats: { points: 0 }, periods: [], players: [] };

function buildTeam(
  cfg: SportConfig,
  teamId: string,
  abbr: string,
  name: string,
  logo: string | undefined,
  { boxes, seasonIds }: { boxes: GameBox[]; seasonIds: Set<string> },
  injuries: Injury[],
): TeamProps {
  const mine = boxes.filter((b) => b.teams[teamId]);
  const games = mine.slice(0, LAST_N); // lo que usa el modelo
  const seasonGames = mine.filter((b) => seasonIds.has(b.eventId)); // solo para los aciertos de temporada
  const oppOf = (b: GameBox) => Object.entries(b.teams).find(([id]) => id !== teamId)?.[1] ?? EMPTY;
  const info = (b: GameBox): Omit<PropGame, "value"> => ({ eventId: b.eventId, date: b.date, opp: oppOf(b).abbr, home: b.teams[teamId].home });
  const extra = (d: { step?: number; minCv?: number; venue?: boolean }) => ({
    ...(d.step ? { step: d.step } : {}),
    ...(d.minCv ? { minCv: d.minCv } : {}),
    ...(d.venue ? { venue: true } : {}),
  });

  // Equipo
  const teamProps: Prop[] = cfg.teamProps.map((tp) => ({
    id: tp.id,
    label: tp.label,
    kind: tp.kind,
    ...extra(tp),
    games: games.map((b) => ({ ...info(b), value: tp.get(b.teams[teamId], oppOf(b)) })),
  }));

  // Jugadores: solo los que jugaron en alguno de los últimos 3 partidos (así no salen los que ya no están).
  const recent = new Set(games.slice(0, 3).flatMap((b) => b.teams[teamId].players.map((p) => p.id)));
  const byPlayer = new Map<string, { name: string; pos: string; rows: { b: GameBox; s: Stats }[] }>();
  for (const b of games)
    for (const p of b.teams[teamId].players) {
      if (!recent.has(p.id)) continue;
      const e = byPlayer.get(p.id) ?? { name: p.name, pos: p.pos, rows: [] };
      if ((!e.pos || e.pos === "SUB") && p.pos && p.pos !== "SUB") e.pos = p.pos; // "SUB" = entró de cambio: mejor su posición real
      e.rows.push({ b, s: p.s });
      byPlayer.set(p.id, e);
    }

  const injuryOf = (n: string) => injuries.find((i) => i.team === abbr && i.name === n);
  const ranked: { p: PlayerProps; score: number }[] = [];
  for (const [id, { name, pos, rows }] of byPlayer) {
    const avg = (k: string) => mean(rows.map((r) => r.s[k] ?? 0));
    const roles = cfg.roles.filter((r) => r.test(avg));
    if (!roles.length) continue;
    const inj = injuryOf(name);
    // Temporada (hasta 20 partidos): lo que hizo en cada uno y contra quién.
    const seasonRows = seasonGames.flatMap((b) => {
      const pg = b.teams[teamId].players.find((x) => x.id === id);
      return pg ? [{ b, s: pg.s }] : [];
    });
    const props: Prop[] = roles.flatMap((r) =>
      r.props.map((pp) => ({
        id: `${id}-${pp.id}`,
        label: pp.label,
        kind: pp.kind,
        ...extra(pp),
        games: rows.map((row) => ({ ...info(row.b), value: pp.get(row.s) })),
        season: seasonRows.map((row) => ({ v: pp.get(row.s), opp: oppOf(row.b).abbr })),
      })),
    );
    const roleNames = roles.map((r) => r.role);
    ranked.push({
      p: {
        id,
        name,
        tag: cfg.tag(roleNames, avg, pos),
        games: rows.length,
        injury: inj ? `${inj.status}${inj.detail ? ` (${inj.detail})` : ""}` : undefined,
        props,
        ...(rows.some((r) => "starter" in r.s) ? { startRate: avg("starter") } : {}),
      },
      score: cfg.rank(roleNames, avg, props),
    });
  }
  ranked.sort((a, b) => b.score - a.score);

  return { id: teamId, abbr, name, logo, teamProps, players: ranked.map((r) => r.p), gamesFound: games.length };
}

/** Todo lo de un partido por jugarse: props de los dos equipos y lesionados. */
export async function buildMatchProps(cfg: SportConfig, path: string, eventId: string): Promise<MatchProps> {
  const s = await getJson(`${base(path)}/summary?event=${eventId}`);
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
  const [hb, ab] = await Promise.all([lastGames(cfg, path, ht.id), lastGames(cfg, path, at.id)]);
  return {
    ok: true,
    date: str(comp.date),
    home: buildTeam(cfg, ht.id, ht.abbr, ht.name, ht.logo, hb, injuries),
    away: buildTeam(cfg, at.id, at.abbr, at.name, at.logo, ab, injuries),
    injuries,
  };
}
