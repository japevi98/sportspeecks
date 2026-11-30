import "server-only";
import { cacheLife } from "next/cache";

// Alertas de alineación y bajas.
// El modelo solo ve estadísticas del equipo, NO quién juega. Estas alertas
// avisan cuando un partido puede ser muy distinto a lo que dicen los números:
//  - Fútbol: cuando sale la alineación (~1 h antes), comparamos los titulares
//    con los que el equipo usó en sus últimos 5 partidos (rotación).
//  - NBA / NHL / NFL: si uno de los líderes del equipo (máximo anotador,
//    asistidor, QB, etc.) está lesionado o en duda.
// No cambian el % del modelo: solo te avisan que no confíes ciegamente en él.

const BASE = "https://site.api.espn.com/apis/site/v2/sports";

export type Alert = {
  side: "home" | "away";
  /** "alta" = baja/rotación importante; "media" = duda */
  level: "alta" | "media";
  text: string;
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

async function fetchSummary(espnPath: string, eventId: string): Promise<Obj> {
  const res = await fetch(`${BASE}/${espnPath}/summary?event=${eventId}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`ESPN summary ${res.status}`);
  return obj(await res.json());
}

// ── Fútbol: rotación ───────────────────────────────────

/** Minutos antes del partido en que empezamos a buscar la alineación. */
const LINEUP_WINDOW_MIN = 120;
/** Cuántos titulares habituales tienen que faltar para avisar. */
const ROTATION_ALTA = 4;
const ROTATION_MEDIA = 2;

type Starter = { id: string; name: string };

/** Titulares de un equipo en un partido. Partidos ya jugados: no cambian, caché larga. */
async function startersIn(eventId: string, teamId: string, finished: boolean): Promise<Starter[]> {
  "use cache";
  if (finished) cacheLife("weeks");
  else cacheLife({ stale: 120, revalidate: 300, expire: 1800 }); // la alineación de hoy puede salir en cualquier momento
  const s = await fetchSummary("soccer/all", eventId);
  const roster = arr(s.rosters).map(obj).find((r) => str(obj(r.team).id) === teamId);
  return arr(roster?.roster)
    .map(obj)
    .filter((p) => p.starter === true)
    .map((p) => ({ id: str(obj(p.athlete).id), name: str(obj(p.athlete).shortName) || str(obj(p.athlete).displayName) }));
}

/** Ids de los últimos partidos de un equipo (cualquier competencia), sacados del resumen del partido de hoy. */
async function lastGamesOf(eventId: string, teamId: string): Promise<string[]> {
  "use cache";
  cacheLife("hours");
  const s = await fetchSummary("soccer/all", eventId);
  const entry = arr(s.lastFiveGames).map(obj).find((g) => str(obj(g.team).id) === teamId);
  return arr(entry?.events).map((e) => str(obj(e).id)).filter(Boolean);
}

async function soccerSide(eventId: string, teamId: string, side: "home" | "away"): Promise<Alert | null> {
  const today = await startersIn(eventId, teamId, false);
  if (today.length < 11) return null; // todavía no sale la alineación

  const history = await Promise.all((await lastGamesOf(eventId, teamId)).map((id) => startersIn(id, teamId, true).catch(() => [])));
  const played = history.filter((h) => h.length >= 11);
  if (played.length < 3) return null; // poca historia para comparar

  // "Habitual" = fue titular en al menos 3 de sus últimos partidos.
  const count = new Map<string, Starter & { n: number }>();
  for (const game of played) for (const p of game) count.set(p.id, { ...p, n: (count.get(p.id)?.n ?? 0) + 1 });
  const regulars = [...count.values()].filter((p) => p.n >= 3);
  const todayIds = new Set(today.map((p) => p.id));
  const missing = regulars.filter((p) => !todayIds.has(p.id));

  if (missing.length < ROTATION_MEDIA) return null;
  const names = missing.slice(0, 4).map((p) => p.name).join(", ") + (missing.length > 4 ? "…" : "");
  return {
    side,
    level: missing.length >= ROTATION_ALTA ? "alta" : "media",
    text: `Rotación: faltan ${missing.length} titulares habituales (${names})`,
  };
}

// ── NBA / NHL / NFL: bajas de líderes ──────────────────

const OUT = /^(out|injured reserve|doubtful|suspension|suspended)/i;
const DOUBT = /^(questionable|day-to-day)/i;

const CATEGORY_ES: Record<string, string> = {
  pointsPerGame: "máximo anotador",
  assistsPerGame: "líder en asistencias",
  reboundsPerGame: "líder en rebotes",
  goals: "líder en goles",
  assists: "líder en asistencias",
  points: "líder en puntos",
  passingYards: "QB, líder en pase",
  rushingYards: "líder en yardas por tierra",
  receivingYards: "líder en recepción",
  sacks: "líder en capturas",
  totalTackles: "líder en tacleadas",
};

/** Los jugadores más importantes: si uno de estos está FUERA, la alerta es "alta". */
const KEY_CATEGORIES = new Set(["pointsPerGame", "passingYards", "points", "goals"]);

async function usInjuryAlerts(espnPath: string, eventId: string, homeId: string): Promise<Alert[]> {
  "use cache";
  cacheLife({ stale: 300, revalidate: 900, expire: 3600 }); // los reportes de lesiones cambian durante el día
  const s = await fetchSummary(espnPath, eventId);

  // Líderes de cada equipo: id del jugador → qué lidera.
  const leaders = new Map<string, string[]>();
  const keyPlayers = new Set<string>();
  for (const t of arr(s.leaders).map(obj)) {
    for (const cat of arr(t.leaders).map(obj)) {
      const top = obj(arr(cat.leaders)[0]);
      const id = str(obj(top.athlete).id);
      const label = CATEGORY_ES[str(cat.name)];
      if (id && label) leaders.set(id, [...(leaders.get(id) ?? []), label]);
      if (id && KEY_CATEGORIES.has(str(cat.name))) keyPlayers.add(id);
    }
  }

  const alerts: Alert[] = [];
  for (const t of arr(s.injuries).map(obj)) {
    const side = str(obj(t.team).id) === homeId ? "home" : "away";
    for (const inj of arr(t.injuries).map(obj)) {
      const ath = obj(inj.athlete);
      const roles = leaders.get(str(ath.id));
      if (!roles) continue; // solo avisamos de jugadores clave
      const status = str(inj.status);
      const out = OUT.test(status);
      if (!out && !DOUBT.test(status)) continue;
      // Alta = jugador clave fuera. Media = otro líder fuera, o cualquier líder en duda.
      const level = out && keyPlayers.has(str(ath.id)) ? "alta" : "media";
      const statusEs = out ? "BAJA" : "en duda";
      alerts.push({ side, level, text: `${str(ath.displayName)} (${[...new Set(roles)].join(", ")}) ${statusEs}` });
    }
  }
  return alerts;
}

/**
 * Fútbol: ¿ya salieron las dos alineaciones (11 titulares cada equipo)?
 * Sale ~1 hora antes del partido. Lo usa la regla "+hándicap contra un grande
 * solo con rotación confirmada" (lib/bet-pick.ts).
 */
export async function lineupsConfirmed(args: { eventId: string; kickoff: string; homeId: string; awayId: string }) {
  if ((Date.parse(args.kickoff) - Date.now()) / 60_000 > LINEUP_WINDOW_MIN) return false;
  try {
    const [h, a] = await Promise.all([startersIn(args.eventId, args.homeId, false), startersIn(args.eventId, args.awayId, false)]);
    return h.length >= 11 && a.length >= 11;
  } catch {
    return false;
  }
}

// ── Punto de entrada ───────────────────────────────────

export async function getMatchAlerts(args: {
  kind: "soccer" | "us";
  espnPath: string;
  eventId: string;
  kickoff: string;
  homeId: string;
  awayId: string;
}): Promise<Alert[]> {
  try {
    if (args.kind === "soccer") {
      const minutesToKickoff = (Date.parse(args.kickoff) - Date.now()) / 60_000;
      if (minutesToKickoff > LINEUP_WINDOW_MIN) return []; // aún no hay alineaciones
      const sides = await Promise.all([
        soccerSide(args.eventId, args.homeId, "home"),
        soccerSide(args.eventId, args.awayId, "away"),
      ]);
      return sides.filter((a): a is Alert => a !== null);
    }
    return await usInjuryAlerts(args.espnPath, args.eventId, args.homeId);
  } catch (err) {
    console.error(`[alertas] ${args.eventId}:`, err);
    return []; // si ESPN falla, simplemente no hay alerta
  }
}
