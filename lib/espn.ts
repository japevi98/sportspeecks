import "server-only";
import { cacheLife } from "next/cache";
import { ALL_LEAGUES } from "./leagues";

// Lectura de los endpoints públicos de ESPN (gratis, sin API key).
// ⚠️ No son oficiales: ESPN puede cambiarlos sin aviso. Por eso todo lo que
// viene de ESPN se revisa con cuidado aquí, y si algo falla se lanza un error
// que la página atrapa para mostrar un aviso en vez de romperse.

const BASE = "https://site.api.espn.com/apis";
const TIMEOUT_MS = 10_000;

export type EspnTeam = {
  id: string;
  name: string;
  short: string;
  logo?: string;
  score?: string;
  /** Solo fútbol: últimos resultados que da ESPN, p. ej. "DWWLW" (W = ganó, D = empató, L = perdió) */
  form?: string;
};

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
  /** Fase según ESPN, p. ej. "league-phase" o "round-of-16" (sirve para saber si es eliminatoria) */
  phase?: string;
  /** Momios de DraftKings que ESPN publica gratis (moneyline, hándicap y total), si hay */
  lines?: EspnLines;
  /** En vivo: periodo (tiempo, cuarto o periodo: 1, 2, 3…) y reloj de ESPN ("67'", "4:32") */
  period?: number;
  clock?: string;
  /** Pronóstico del clima (sobre todo NFL), p. ej. { text: "Rain", tempF: 38 } */
  weather?: { text: string; tempF?: number };
  /**
   * Solo fútbol: goles del tiempo regular en orden, con su minuto (1–90) y de qué lado.
   * El reposición cuenta como el minuto 45 o 90. Un autogol cuenta para el equipo
   * al que le suben el gol (así lo da ESPN). Lo usa el SPA (lib/spa.ts).
   */
  goals?: Goal[];
};

export type Goal = { min: number; side: "home" | "away" };

/** Un momio americano (-155, +130) con su línea (-3.5, 214.5). */
export type LineOdds = { line: number; odds: number };

/** Momios del partido. Los números son momios americanos ("+140" → 140). */
export type EspnLines = {
  provider: string;
  ml?: { home: number; away: number; draw?: number };
  spread?: { home: LineOdds; away: LineOdds };
  total?: { over: LineOdds; under: LineOdds };
};

/**
 * Estadísticas de tabla de un equipo: partidos jugados, a favor y en contra.
 * `pos` es la etiqueta de posición que se muestra junto al nombre: "3" (tabla general
 * de fútbol), "E3"/"O5" (conferencia Este/Oeste en MLS, NBA y NHL) o "A4"/"N2"
 * (seed de la AFC/NFC en la NFL).
 */
export type EspnStanding = { gp: number; pf: number; pa: number; pos?: string };

/** Letra de la conferencia según el nombre corto que da ESPN. */
const CONF_LETTER: Record<string, string> = { East: "E", West: "O", AFC: "A", NFC: "N" };

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`ESPN respondió ${res.status} en ${url}`);
  return res.json();
}

/**
 * Logo oficial de una liga, del scoreboard de ESPN (`leagues[0].logos`).
 * Usamos la versión para fondo oscuro si existe. Si lo encuentra se guarda
 * semanas en caché; si ESPN falla, regresa "" y lo vuelve a intentar en minutos
 * (nunca lanza error, para no romper la página ni el build).
 */
async function getLeagueLogo(espnPath: string): Promise<string> {
  "use cache: remote";
  try {
    const data = obj(await getJson(`${BASE}/site/v2/sports/${espnPath}/scoreboard`));
    const logos = arr(obj(arr(data.leagues)[0]).logos).map(obj);
    const dark = logos.find((l) => arr(l.rel).includes("dark"));
    const href = str((dark ?? logos[0])?.href);
    if (href) cacheLife("weeks");
    else cacheLife("minutes");
    return href;
  } catch (err) {
    console.error(`[logos] ${espnPath}:`, err);
    cacheLife("minutes");
    return "";
  }
}

/** Logos de todas las ligas: { pl: "https://…png", nhl: "…" }. Si una falla, esa se queda sin logo. */
export async function getLeagueLogos(): Promise<Record<string, string>> {
  const hrefs = await Promise.all(ALL_LEAGUES.map((l) => getLeagueLogo(l.espn)));
  const out: Record<string, string> = {};
  ALL_LEAGUES.forEach((l, i) => {
    if (hrefs[i]) out[l.id] = hrefs[i];
  });
  return out;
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
    form: str(c.form) || undefined,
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
    const status = obj(e.status);
    const type = obj(status.type);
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
      phase: str(obj(e.season).slug) || undefined,
      lines: parseLines(obj(arr(comp.odds)[0])),
      weather: parseWeather(obj(e.weather)),
      period: Number(status.period) || undefined,
      clock: str(status.displayClock) || undefined,
      goals: espnPath.startsWith("soccer/")
        ? parseGoals(arr(comp.details).map(obj), str(obj(home.team).id), str(obj(away.team).id))
        : undefined,
    });
  }
  return events;
}

/**
 * Goles de `competitions[0].details` (ESPN también trae ahí las tarjetas: se filtran
 * con scoringPlay). El minuto sale del texto ("16'", "45'+2'", "90'+7'") porque el
 * valor en segundos se topa en la reposición. Goles de tiempo extra (91'–120') y
 * tandas de penales no cuentan: el SPA es del tiempo regular.
 */
function parseGoals(details: Obj[], homeId: string, awayId: string): Goal[] | undefined {
  if (!details.length) return undefined;
  const goals: Goal[] = [];
  for (const d of details) {
    if (d.scoringPlay !== true) continue;
    if (/shootout/i.test(str(obj(d.type).text))) continue;
    const m = /^(\d+)'/.exec(str(obj(d.clock).displayValue).trim());
    if (!m) continue;
    const min = Number(m[1]);
    if (!(min >= 1 && min <= 90)) continue;
    const team = str(obj(d.team).id);
    const side = team === homeId ? "home" : team === awayId ? "away" : null;
    if (side) goals.push({ min, side });
  }
  return goals;
}

function parseWeather(w: Obj): EspnEvent["weather"] {
  const text = str(w.displayValue);
  if (!text) return undefined;
  const t = Number(w.temperature);
  return { text, tempF: Number.isFinite(t) ? t : undefined };
}

/** "-155" → -155, "+140" → 140, "EVEN" → 100. Cualquier otra cosa → NaN. */
function american(v: unknown) {
  const t = str(v).trim().toUpperCase();
  if (t === "EVEN") return 100;
  const n = Number(t);
  return Number.isFinite(n) && Math.abs(n) >= 100 ? n : NaN;
}

/** "o214.5" / "u214.5" / "-3.5" / "+1.5" → número */
const lineNum = (v: unknown) => (str(v).trim() ? Number(str(v).trim().replace(/^[ou]/i, "")) : NaN);

/** Precio de cierre (o de apertura si no hay) de un lado del mercado. */
function priceOf(market: Obj, key: string) {
  const s = obj(market[key]);
  const close = obj(s.close);
  return Object.keys(close).length ? close : obj(s.open);
}

/**
 * Momios que ESPN copia de DraftKings dentro del scoreboard (no cuestan nada).
 * Si alguna parte viene rara, se ignora esa parte y listo.
 */
function parseLines(o: Obj): EspnLines | undefined {
  if (!Object.keys(o).length) return undefined;
  const out: EspnLines = { provider: str(obj(o.provider).name) || "casa" };
  const ml = obj(o.moneyline), ps = obj(o.pointSpread), tt = obj(o.total);

  const mh = american(priceOf(ml, "home").odds), ma = american(priceOf(ml, "away").odds);
  if (Number.isFinite(mh) && Number.isFinite(ma)) {
    out.ml = { home: mh, away: ma };
    const md = american(priceOf(ml, "draw").odds);
    if (Number.isFinite(md)) out.ml.draw = md;
  }

  const sh = priceOf(ps, "home"), sa = priceOf(ps, "away");
  const spread = { home: { line: lineNum(sh.line), odds: american(sh.odds) }, away: { line: lineNum(sa.line), odds: american(sa.odds) } };
  if ([spread.home.line, spread.home.odds, spread.away.line, spread.away.odds].every(Number.isFinite)) out.spread = spread;

  const ov = priceOf(tt, "over"), un = priceOf(tt, "under");
  const total = { over: { line: lineNum(ov.line), odds: american(ov.odds) }, under: { line: lineNum(un.line), odds: american(un.odds) } };
  if ([total.over.line, total.over.odds, total.under.line, total.under.odds].every(Number.isFinite) && total.over.line > 0) out.total = total;

  return out.ml || out.spread || out.total ? out : undefined;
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
  // En NBA/NHL/NFL la posición es el "seed" de playoffs; en fútbol (y MLS), el lugar en la tabla.
  const us = !espnPath.startsWith("soccer/");
  const visit = (node: Obj) => {
    const letter = CONF_LETTER[str(node.abbreviation)] ?? "";
    for (const rawEntry of arr(obj(node.standings).entries)) {
      const entry = obj(rawEntry);
      const id = str(obj(entry.team).id);
      const stats: Record<string, number> = {};
      for (const s of arr(entry.stats).map(obj)) {
        if (typeof s.name === "string" && typeof s.value === "number") stats[s.name] = s.value;
      }
      const gp = stats.gamesPlayed ?? (stats.wins ?? 0) + (stats.losses ?? 0) + (stats.ties ?? 0);
      const place = us ? (stats.playoffSeed ?? stats.rank) : (stats.rank ?? stats.playoffSeed);
      const pos = place && place > 0 ? `${letter}${Math.round(place)}` : undefined;
      if (id) out.set(id, { gp, pf: stats.pointsFor ?? 0, pa: stats.pointsAgainst ?? 0, pos });
    }
    arr(node.children).map(obj).forEach(visit);
  };
  visit(data);

  if (out.size === 0) throw new Error(`ESPN no regresó tabla para ${espnPath}`);
  return out;
}
