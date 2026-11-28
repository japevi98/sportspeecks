import "server-only";

// Lectura de los endpoints públicos de ESPN (gratis, sin API key).
// ⚠️ No son oficiales: ESPN puede cambiarlos sin aviso. Por eso todo lo que
// viene de ESPN se revisa con cuidado aquí, y si algo falla se lanza un error
// que la página atrapa para mostrar un aviso en vez de romperse.

const BASE = "https://site.api.espn.com/apis";
const TIMEOUT_MS = 10_000;

export type EspnTeam = { id: string; name: string; short: string; logo?: string; score?: string };

export type EspnEvent = {
  id: string;
  /** Fecha y hora en formato ISO (UTC) */
  date: string;
  /** "pre" = por jugarse, "in" = en vivo, "post" = terminado */
  state: "pre" | "in" | "post";
  /** Texto de ESPN para el estado, p. ej. "FT", "2nd Half", "Postponed" */
  detail: string;
  home: EspnTeam;
  away: EspnTeam;
  /** Nota extra de ESPN, p. ej. "Quarterfinal - Leg 1" */
  note?: string;
  /** Temporada, p. ej. "2026-27", "2026" o "2026-27 Apertura" (Liga MX) */
  season: string;
};

/** Estadísticas de tabla de un equipo: partidos jugados, a favor y en contra. */
export type EspnStanding = { gp: number; pf: number; pa: number };

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`ESPN respondió ${res.status} en ${url}`);
  return res.json();
}

// Ayudantes para leer JSON "desconocido" sin que truene si falta un campo.
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

function parseTeam(c: Obj): EspnTeam {
  const t = obj(c.team);
  return {
    id: str(t.id),
    name: str(t.displayName),
    short: str(t.shortDisplayName) || str(t.displayName),
    logo: str(t.logo) || undefined,
    score: str(c.score) || undefined,
  };
}

/**
 * Partidos de una liga. `dates` puede ser un día ("20261128") o un mes ("202611").
 * (ESPN ya no acepta rangos tipo "20261128-20261205".)
 */
export async function getScoreboard(espnPath: string, dates: string): Promise<EspnEvent[]> {
  const data = obj(await getJson(`${BASE}/site/v2/sports/${espnPath}/scoreboard?dates=${dates}&limit=500`));
  const seasonInfo = obj(obj(arr(data.leagues)[0]).season);
  const events: EspnEvent[] = [];
  for (const raw of arr(data.events)) {
    const e = obj(raw);
    const comp = obj(arr(e.competitions)[0]);
    const competitors = arr(comp.competitors).map(obj);
    const home = competitors.find((c) => c.homeAway === "home");
    const away = competitors.find((c) => c.homeAway === "away");
    const type = obj(obj(e.status).type);
    const state = str(type.state);
    if (!home || !away || (state !== "pre" && state !== "in" && state !== "post")) continue;
    const note = str(obj(arr(comp.notes)[0]).headline) || undefined;
    events.push({
      id: str(e.id),
      date: str(e.date),
      state,
      detail: str(type.shortDetail) || str(type.description),
      home: parseTeam(home),
      away: parseTeam(away),
      note,
      season: seasonLabel(str(seasonInfo.displayName), str(seasonInfo.year), str(obj(e.season).slug)),
    });
  }
  return events;
}

/**
 * Etiqueta corta de temporada. ESPN da textos como "2026-27 English Premier League"
 * o "2026"; nos quedamos con el año. En Liga MX hay dos torneos por año, así que
 * agregamos Apertura o Clausura.
 */
function seasonLabel(displayName: string, year: string, slug: string) {
  const base = displayName.match(/^\d{4}(-\d{2})?/)?.[0] ?? (year || "?");
  if (/apertura/i.test(slug)) return `${base} Apertura`;
  if (/clausura/i.test(slug)) return `${base} Clausura`;
  return base;
}

/** Tabla de posiciones: un mapa de id de equipo → estadísticas. */
export async function getStandings(espnPath: string): Promise<Map<string, EspnStanding>> {
  const data = obj(await getJson(`${BASE}/v2/sports/${espnPath}/standings`));
  const out = new Map<string, EspnStanding>();

  // Las tablas pueden venir anidadas (conferencias, grupos...), así que las
  // recorremos todas.
  const visit = (node: Obj) => {
    for (const rawEntry of arr(obj(node.standings).entries)) {
      const entry = obj(rawEntry);
      const id = str(obj(entry.team).id);
      const stats: Record<string, number> = {};
      for (const s of arr(entry.stats).map(obj)) {
        if (typeof s.name === "string" && typeof s.value === "number") stats[s.name] = s.value;
      }
      const gp = stats.gamesPlayed ?? (stats.wins ?? 0) + (stats.losses ?? 0) + (stats.ties ?? 0);
      if (id) out.set(id, { gp, pf: stats.pointsFor ?? 0, pa: stats.pointsAgainst ?? 0 });
    }
    arr(node.children).map(obj).forEach(visit);
  };
  visit(data);

  if (out.size === 0) throw new Error(`ESPN no regresó tabla para ${espnPath}`);
  return out;
}
