import "server-only";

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
  /** Momios de DraftKings que ESPN publica gratis (moneyline, hándicap y total), si hay */
  lines?: EspnLines;
  /** En vivo: periodo (tiempo, cuarto o periodo: 1, 2, 3…) y reloj de ESPN ("67'", "4:32") */
  period?: number;
  clock?: string;
  /** Pronóstico del clima (sobre todo NFL), p. ej. { text: "Rain", tempF: 38 } */
  weather?: { text: string; tempF?: number };
};

/** Un momio americano (-155, +130) con su línea (-3.5, 214.5). */
export type LineOdds = { line: number; odds: number };

/** Momios del partido. Los números son momios americanos ("+140" → 140). */
export type EspnLines = {
  provider: string;
  ml?: { home: number; away: number; draw?: number };
  spread?: { home: LineOdds; away: LineOdds };
  total?: { over: LineOdds; under: LineOdds };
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
      lines: parseLines(obj(arr(comp.odds)[0])),
      weather: parseWeather(obj(e.weather)),
      period: Number(status.period) || undefined,
      clock: str(status.displayClock) || undefined,
    });
  }
  return events;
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
