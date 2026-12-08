import "server-only";
import { cacheLife } from "next/cache";

// Forma de un equipo: sus últimos 5 partidos terminados (los circulitos verde/rojo/gris
// que salen junto al nombre en la tabla de picks). SOLO se muestra: no entra al modelo.
//
// De dónde sale (endpoints públicos de ESPN, gratis):
// - Ligas (Premier, NBA, NFL…): el calendario del equipo en ESA liga.
// - Champions / Europa / Conference: el calendario de TODAS las competencias del equipo
//   ("soccer/all"), quitando los amistosos. Así se ve cómo viene de verdad.

const BASE = "https://site.api.espn.com/apis/site/v2/sports";
const TIMEOUT_MS = 10_000;
const LAST_N = 5;

/** W = ganó, L = perdió, D = empate (o, en NHL, perdió en tiempo extra / shootout). */
export type FormResult = "W" | "L" | "D";

export type FormGame = {
  r: FormResult;
  /** Rival, nombre corto (p. ej. "Liverpool") */
  opp: string;
  /** Marcador con los goles/puntos del equipo primero, p. ej. "3-1" */
  score: string;
  /** Fecha ISO (UTC) */
  date: string;
  home: boolean;
  /** Solo NHL: se fue a tiempo extra ("OT") o shootout ("SO") */
  extra?: string;
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

async function getJson(url: string): Promise<Obj> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`ESPN respondió ${res.status} en ${url}`);
  return obj(await res.json());
}

/** En el calendario el marcador a veces es un número y a veces un objeto { value }. */
const scoreOf = (c: Obj) => Number(typeof c.score === "object" ? obj(c.score).value : c.score);

/** Las copas europeas usan todos los partidos oficiales del equipo; las ligas, solo los suyos. */
function sourcePath(espnPath: string) {
  return espnPath.startsWith("soccer/uefa.") ? "soccer/all" : espnPath;
}

/** Últimos 5 partidos terminados de un equipo, el más viejo primero (el más reciente queda a la derecha). */
async function teamForm(espnPath: string, teamId: string): Promise<FormGame[]> {
  "use cache: remote";
  cacheLife({ stale: 1800, revalidate: 3 * 3600, expire: 86400 });
  const src = sourcePath(espnPath);
  const leagueSlug = espnPath.split("/")[1];
  const data = await getJson(`${BASE}/${src}/teams/${teamId}/schedule`);
  const nhl = espnPath === "hockey/nhl";

  const games: FormGame[] = [];
  for (const raw of arr(data.events)) {
    const e = obj(raw);
    if (Number(obj(e.seasonType).type) === 1) continue; // pretemporada
    const lg = obj(e.league);
    const slug = str(lg.slug);
    if (src === "soccer/all") {
      if (/friendly/i.test(slug) || /friendly/i.test(str(lg.name))) continue; // amistosos fuera
    } else if (slug && espnPath.startsWith("soccer/") && slug !== leagueSlug) continue; // solo esta liga
    const c = obj(arr(e.competitions)[0]);
    const type = obj(obj(c.status).type);
    if (str(type.state) !== "post") continue;
    const detail = `${str(type.shortDetail)} ${str(type.detail)}`;
    if (/postponed|canceled|cancelled|abandoned/i.test(detail)) continue;
    const comps = arr(c.competitors).map(obj);
    const me = comps.find((x) => str(obj(x.team).id) === teamId);
    const opp = comps.find((x) => str(obj(x.team).id) !== teamId);
    if (!me || !opp) continue;
    const a = scoreOf(me), b = scoreOf(opp);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;

    const extra = nhl ? (/\bSO\b/.test(detail) ? "SO" : /\bOT\b/.test(detail) ? "OT" : undefined) : undefined;
    let r: FormResult = a > b ? "W" : a < b ? "L" : "D";
    // NHL: perder en tiempo extra o shootout cuenta como gris (te llevas 1 punto).
    if (nhl && r === "L" && extra) r = "D";
    const t = obj(opp.team);
    games.push({
      r,
      opp: str(t.shortDisplayName) || str(t.displayName) || str(t.abbreviation),
      score: `${a}-${b}`,
      date: str(e.date),
      home: me.homeAway === "home",
      extra,
    });
  }
  return games.sort((x, y) => x.date.localeCompare(y.date)).slice(-LAST_N);
}

/**
 * Forma de varios equipos de una liga: { idEquipo: [5 partidos] }.
 * De 4 en 4 para no saturar a ESPN. Si un equipo falla, se queda sin forma (no rompe nada).
 */
export async function getTeamsForm(espnPath: string, teamIds: string[]): Promise<Record<string, FormGame[]>> {
  const ids = [...new Set(teamIds.filter(Boolean))];
  const out: Record<string, FormGame[]> = {};
  for (let i = 0; i < ids.length; i += 4) {
    const batch = ids.slice(i, i + 4);
    const res = await Promise.allSettled(batch.map((id) => teamForm(espnPath, id)));
    res.forEach((r, j) => {
      if (r.status === "fulfilled" && r.value.length) out[batch[j]] = r.value;
      else if (r.status === "rejected") console.error(`[forma] ${espnPath} ${batch[j]}:`, r.reason);
    });
  }
  return out;
}
