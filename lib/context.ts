// 🧭 Capa de contexto (plan v0.5, punto 4). Funciones puras: las usan la app
// (lib/context-data.ts), el parche diario y scripts/backtest-context.mjs.
//
// Idea: además del Elo, hay cosas medibles que pueden mover un partido
// (descanso, back-to-back, localía de esta temporada, motivación…). Cada una es
// un "factor" con un número x (positivo = ayuda al LOCAL, negativo = a la visita).
// El ajuste se suma a la diferencia de Elo:  Δ = Σ peso × x  (en puntos de Elo).
//
// Los pesos NO se inventan: se APRENDEN con partidos pasados, por deporte (y por
// liga en fútbol). La prueba usa el 70 % más viejo para buscar el peso y el 30 %
// más nuevo para comprobarlo. Si el factor no baja el Brier en esa comprobación
// (o no hay muestra suficiente), su peso queda en 0: se muestra en la nota como
// información, pero no mueve la probabilidad.


/** Igual que en lib/club-elo.ts (qué tanto cambia la diferencia de Elo los goles esperados). */
export const SOCCER_SLOPE = 0.6;
/** Corrección de empates (Dixon-Coles), igual que en lib/club-elo.ts. */
export const SOCCER_RHO = -0.1;

export type CtxSport = "soccer" | "nba" | "nhl" | "nfl";

export type FactorId = "rest" | "b2b" | "venue" | "streak" | "motivation" | "travel" | "h2h" | "europe";

export const FACTOR_LABEL: Record<FactorId, string> = {
  rest: "Descanso",
  b2b: "Back-to-back",
  venue: "Local/visita esta temporada",
  streak: "Racha (últimos 5)",
  motivation: "Motivación",
  travel: "Viaje",
  h2h: "Historial H2H",
  europe: "Rotación por Europa",
};

/** Qué factores se calculan (y se prueban) en cada deporte. */
export const SPORT_FACTORS: Record<CtxSport, FactorId[]> = {
  nba: ["rest", "b2b", "venue"],
  nhl: ["b2b"],
  nfl: ["rest", "motivation", "travel"],
  soccer: ["rest", "europe", "venue", "streak", "motivation", "h2h"],
};

export function sportOf(espnPath: string): CtxSport {
  if (espnPath.startsWith("soccer/")) return "soccer";
  if (espnPath === "basketball/nba") return "nba";
  if (espnPath === "hockey/nhl") return "nhl";
  return "nfl";
}

/** Un partido del historial (o por jugarse: sin marcador). */
export type CtxGame = {
  /** Ruta de ESPN, p. ej. "soccer/eng.1" o "basketball/nba" */
  league: string;
  date: string;
  homeId: string;
  awayId: string;
  hs?: number;
  as?: number;
  neutral?: boolean;
  /** Temporada (NBA/NHL/NFL la da ESPN; en fútbol se calcula con la fecha) */
  season?: number | string;
};

export type FactorValue = { id: FactorId; x: number; text: string };

const DAY = 86_400_000;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ── NFL: divisiones y zona horaria (ids de ESPN) ─────────
const NFL_DIVISION: Record<string, string> = {};
for (const [div, ids] of Object.entries({
  "AFC Este": ["2", "15", "17", "20"],
  "AFC Norte": ["4", "5", "23", "33"],
  "AFC Sur": ["10", "11", "30", "34"],
  "AFC Oeste": ["7", "12", "13", "24"],
  "NFC Este": ["6", "19", "21", "28"],
  "NFC Norte": ["3", "8", "9", "16"],
  "NFC Sur": ["1", "18", "27", "29"],
  "NFC Oeste": ["14", "22", "25", "26"],
}))
  for (const id of ids) NFL_DIVISION[id] = div;

/** Horas respecto a UTC (horario estándar) de la ciudad de cada equipo de la NFL. */
const NFL_TZ: Record<string, number> = {};
for (const [tz, ids] of [
  [-5, ["2", "15", "17", "20", "4", "5", "23", "33", "11", "30", "19", "21", "28", "8", "1", "27", "29"]],
  [-6, ["10", "34", "12", "6", "3", "9", "16", "18"]],
  [-7, ["7", "22"]],
  [-8, ["13", "24", "14", "25", "26"]],
] as const)
  for (const id of ids) NFL_TZ[id] = tz;

/** Ligas de fútbol donde la tabla larga hace que la motivación cuente (sin liguilla/playoffs). */
const LONG_TABLE = new Set(["soccer/eng.1", "soccer/esp.1", "soccer/ger.1", "soccer/ita.1", "soccer/fra.1"]);
const isUefa = (league: string) => league.startsWith("soccer/uefa.");

/** Temporada de un partido de fútbol: Europa jul–jun, Liga MX Apertura/Clausura, MLS año calendario. */
function soccerSeason(league: string, date: string) {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7));
  if (league === "soccer/usa.1") return String(y);
  if (league === "soccer/mex.1") return `${y}${m >= 7 ? "A" : "C"}`;
  return String(m >= 7 ? y : y - 1);
}
const seasonOf = (g: CtxGame) => String(g.season ?? (g.league.startsWith("soccer/") ? soccerSeason(g.league, g.date) : g.date.slice(0, 4)));

/** NFL: los playoffs empiezan a mediados de enero (no hay "motivación de tabla" ahí). */
function nflPostseason(date: string) {
  const m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
  return (m === 1 && d >= 10) || m === 2;
}

type Rec = { n: number; pts: number };
type TeamState = {
  last?: number;
  lastUefa?: number;
  /** Últimos resultados de liga (puntos 0/1/3 en fútbol; 1/0 en NBA/NHL/NFL), el más nuevo al final */
  recent: number[];
};

/**
 * Recorre el historial en orden y lleva lo necesario para calcular los factores
 * de cualquier partido "antes de jugarse". Uso: features(partido) y luego add(partido).
 */
export class ContextTracker {
  private teams = new Map<string, TeamState>();
  /** `${liga}|${temporada}|${equipo}` → récord en casa, de visita y total */
  private season = new Map<string, { home: Rec; away: Rec; all: Rec }>();
  /** `${liga}|${temporada}` → puntos de cada equipo (tabla reconstruida) */
  private tables = new Map<string, Map<string, Rec>>();
  /** Enfrentamientos: `${idMenor}|${idMayor}` → resultados (desde el punto de vista del id menor: 1, 0.5, 0) y sede */
  private h2h = new Map<string, { r: number; homeId: string; date: string }[]>();

  private sport: CtxSport;

  constructor(sport: CtxSport) {
    this.sport = sport;
  }

  private team(id: string) {
    let t = this.teams.get(id);
    if (!t) this.teams.set(id, (t = { recent: [] }));
    return t;
  }

  private rec(key: string) {
    let r = this.season.get(key);
    if (!r) this.season.set(key, (r = { home: { n: 0, pts: 0 }, away: { n: 0, pts: 0 }, all: { n: 0, pts: 0 } }));
    return r;
  }

  /** Agrega un partido ya jugado. */
  add(g: CtxGame) {
    if (g.hs === undefined || g.as === undefined) return;
    const t = Date.parse(g.date);
    const soccer = this.sport === "soccer";
    const resH = g.hs > g.as ? 1 : g.hs === g.as ? 0.5 : 0;
    const ptsOf = (r: number) => (soccer ? (r === 1 ? 3 : r === 0.5 ? 1 : 0) : r);
    const season = seasonOf(g);
    const leagueGame = !isUefa(g.league);
    for (const [id, r, home] of [
      [g.homeId, resH, true],
      [g.awayId, 1 - resH, false],
    ] as const) {
      const st = this.team(id);
      st.last = t;
      if (isUefa(g.league)) st.lastUefa = t;
      if (leagueGame) {
        st.recent.push(ptsOf(r));
        if (st.recent.length > 5) st.recent.shift();
        const rc = this.rec(`${g.league}|${season}|${id}`);
        for (const x of [home && !g.neutral ? rc.home : !home && !g.neutral ? rc.away : null, rc.all]) {
          if (!x) continue;
          x.n++;
          x.pts += ptsOf(r);
        }
        const tk = `${g.league}|${season}`;
        const table = this.tables.get(tk) ?? new Map<string, Rec>();
        const row = table.get(id) ?? { n: 0, pts: 0 };
        row.n++;
        row.pts += ptsOf(r);
        table.set(id, row);
        this.tables.set(tk, table);
      }
    }
    const [lo, hi] = g.homeId < g.awayId ? [g.homeId, g.awayId] : [g.awayId, g.homeId];
    const list = this.h2h.get(`${lo}|${hi}`) ?? [];
    list.push({ r: lo === g.homeId ? resH : 1 - resH, homeId: g.homeId, date: g.date });
    if (list.length > 8) list.shift();
    this.h2h.set(`${lo}|${hi}`, list);
  }

  /** Factores del partido con lo que se sabía ANTES de jugarse. Solo regresa los que aplican (x ≠ 0 o con info). */
  features(g: CtxGame): FactorValue[] {
    const out: FactorValue[] = [];
    const t = Date.parse(g.date);
    const H = this.team(g.homeId), A = this.team(g.awayId);
    const days = (s: TeamState) => (s.last !== undefined ? (t - s.last) / DAY : undefined);
    const dh = days(H), da = days(A);
    const season = seasonOf(g);
    const sport = this.sport;

    // Descanso
    if (dh !== undefined && da !== undefined && dh < 30 && da < 30) {
      if (sport === "soccer") {
        const x = clamp((Math.min(dh, 7) - Math.min(da, 7)) / 3, -1.5, 1.5);
        if (Math.abs(x) >= 0.5) out.push({ id: "rest", x, text: `local ${Math.round(dh)} días, visita ${Math.round(da)} días desde su último partido` });
      } else if (sport === "nba") {
        const rh = clamp(Math.round(dh) - 1, 0, 3), ra = clamp(Math.round(da) - 1, 0, 3);
        if (rh !== ra) out.push({ id: "rest", x: (rh - ra) / 2, text: `días de descanso: local ${rh}, visita ${ra}` });
      } else if (sport === "nfl") {
        const x = clamp((Math.min(dh, 14) - Math.min(da, 14)) / 7, -1, 1);
        const tag = (d: number) => (d <= 5.5 ? `semana corta (${Math.round(d)} días)` : d >= 12 ? "viene de bye" : `${Math.round(d)} días`);
        if (Math.abs(x) >= 0.25) out.push({ id: "rest", x, text: `local ${tag(dh)}, visita ${tag(da)}` });
      }
    }

    // Back-to-back (jugó ayer)
    if (sport === "nba" || sport === "nhl") {
      const bh = dh !== undefined && dh < 1.6 ? 1 : 0, ba = da !== undefined && da < 1.6 ? 1 : 0;
      if (bh !== ba) out.push({ id: "b2b", x: ba - bh, text: `${bh ? "el local" : "la visita"} jugó ayer` });
    }

    // Localía de ESTA temporada (cuánto mejor juega en casa / peor de visita que en general)
    if (sport === "nba" || (sport === "soccer" && !isUefa(g.league))) {
      const rh = this.season.get(`${g.league}|${season}|${g.homeId}`), ra = this.season.get(`${g.league}|${season}|${g.awayId}`);
      const scale = sport === "soccer" ? 3 : 1;
      if (rh && ra && rh.home.n >= 3 && ra.away.n >= 3) {
        const homeBoost = (rh.home.pts / rh.home.n - rh.all.pts / rh.all.n) / scale;
        const awayDrop = (ra.all.pts / ra.all.n - ra.away.pts / ra.away.n) / scale;
        const x = homeBoost * (rh.home.n / (rh.home.n + 10)) + awayDrop * (ra.away.n / (ra.away.n + 10));
        const f = (r: Rec) => (sport === "soccer" ? `${(r.pts / r.n).toFixed(1)} pts/partido` : `${Math.round((r.pts / r.n) * 100)} % ganados`);
        if (Math.abs(x) >= 0.02)
          out.push({
            id: "venue",
            x: x * 4,
            text: `el local saca ${f(rh.home)} en casa (${f(rh.all)} en general); la visita ${f(ra.away)} fuera (${f(ra.all)} en general)`,
          });
      }
    }

    // Racha actual (últimos 5 de liga)
    if (sport === "soccer" && H.recent.length >= 3 && A.recent.length >= 3) {
      const ph = H.recent.reduce((s, x) => s + x, 0) / H.recent.length, pa = A.recent.reduce((s, x) => s + x, 0) / A.recent.length;
      const x = (ph - pa) / 3;
      if (Math.abs(x) >= 0.15) out.push({ id: "streak", x, text: `local ${ph.toFixed(1)} pts/partido, visita ${pa.toFixed(1)} en sus últimos 5` });
    }

    // Motivación
    if (sport === "soccer" && LONG_TABLE.has(g.league)) {
      const m = this.soccerMotivation(g, season);
      if (m) out.push(m);
    } else if (sport === "nfl" && !nflPostseason(g.date)) {
      const m = this.nflMotivation(g, season);
      if (m) out.push(m);
    }

    // Viaje (NFL): horas de diferencia que cruzó la visita
    if (sport === "nfl" && !g.neutral) {
      const th = NFL_TZ[g.homeId], ta = NFL_TZ[g.awayId];
      if (th !== undefined && ta !== undefined && Math.abs(th - ta) >= 2) {
        const hrs = Math.abs(th - ta);
        out.push({ id: "travel", x: hrs / 3, text: `la visita cruza ${hrs} husos horarios (${ta < th ? "hacia el este" : "hacia el oeste"})` });
      }
    }

    // Rotación por Europa: jugó Champions/Europa/Conference hace 4 días o menos
    if (sport === "soccer" && !isUefa(g.league)) {
      const eh = H.lastUefa !== undefined && (t - H.lastUefa) / DAY <= 4 ? 1 : 0;
      const ea = A.lastUefa !== undefined && (t - A.lastUefa) / DAY <= 4 ? 1 : 0;
      if (eh !== ea) out.push({ id: "europe", x: ea - eh, text: `${eh ? "el local" : "la visita"} jugó en Europa hace ${Math.round(((t - (eh ? H.lastUefa! : A.lastUefa!)) / DAY) * 10) / 10} días` });
    }

    // H2H (fútbol: se prueba; NFL: solo información del cruce divisional)
    const [lo, hi] = g.homeId < g.awayId ? [g.homeId, g.awayId] : [g.awayId, g.homeId];
    const meet = (this.h2h.get(`${lo}|${hi}`) ?? []).slice(sport === "nfl" ? -8 : -6);
    const homeView = meet.map((x) => (lo === g.homeId ? x.r : 1 - x.r));
    const w = homeView.filter((r) => r === 1).length, d = homeView.filter((r) => r === 0.5).length, l = homeView.filter((r) => r === 0).length;
    if (sport === "soccer" && meet.length >= 3) {
      out.push({ id: "h2h", x: (w - l) / meet.length, text: `últimos ${meet.length} entre ellos: local ${w} G, ${d} E, ${l} P` });
    } else if (sport === "nfl" && NFL_DIVISION[g.homeId] && NFL_DIVISION[g.homeId] === NFL_DIVISION[g.awayId]) {
      const here = meet.filter((x) => x.homeId === g.homeId).map((x) => (lo === g.homeId ? x.r : 1 - x.r));
      out.push({
        id: "h2h",
        x: 0, // solo información (el plan lo pide así; sin momios históricos no hay ATS)
        text: `rival divisional (${NFL_DIVISION[g.homeId]}): local ${w}-${l}${d ? `-${d}` : ""} en los últimos ${meet.length} cruces, ${here.filter((r) => r === 1).length}-${here.filter((r) => r === 0).length} en esta sede`,
      });
    }
    return out;
  }

  /** 1 = pelea algo (título, Europa, descenso); 0 = no se juega nada. Solo con 2/3 de la temporada jugada. */
  private soccerMotivation(g: CtxGame, season: string): FactorValue | null {
    const table = this.tables.get(`${g.league}|${season}`);
    if (!table || table.size < 16) return null;
    const n = table.size, total = 2 * (n - 1);
    const rows = [...table.entries()].sort((a, b) => b[1].pts - a[1].pts);
    const played = Math.min(table.get(g.homeId)?.n ?? 0, table.get(g.awayId)?.n ?? 0);
    if (played < (total * 2) / 3) return null;
    const ptsAt = (pos: number) => rows[Math.min(pos, n) - 1][1].pts;
    const why = (id: string) => {
      const row = table.get(id);
      if (!row) return null;
      const pos = rows.findIndex(([x]) => x === id) + 1;
      const left = (total - row.n) * 3;
      if (ptsAt(1) - row.pts <= Math.min(6, left)) return "pelea el título";
      if (pos >= n - 4 && row.pts - ptsAt(n - 2) <= Math.min(6, left)) return "pelea no descender";
      if (pos >= 3 && pos <= 8 && Math.abs(row.pts - ptsAt(6)) <= Math.min(4, left)) return "pelea puestos europeos";
      return null;
    };
    const wh = why(g.homeId), wa = why(g.awayId);
    if (Boolean(wh) === Boolean(wa)) return null;
    return { id: "motivation", x: wh ? 1 : -1, text: wh ? `el local ${wh}; la visita no se juega nada` : `la visita ${wa}; el local no se juega nada` };
  }

  /** NFL con 11+ partidos: eliminado de hecho (≤ 30 % ganados) o ya muy arriba al final (descanso de titulares) = sin motivación. */
  private nflMotivation(g: CtxGame, season: string): FactorValue | null {
    const table = this.tables.get(`${g.league}|${season}`);
    const state = (id: string) => {
      const r = table?.get(id);
      if (!r || r.n < 11) return null;
      const pct = r.pts / r.n;
      if (pct <= 0.3) return "prácticamente eliminado";
      if (pct >= 0.8 && r.n >= 15) return "ya clasificado (puede descansar titulares)";
      return "en la pelea";
    };
    const sh = state(g.homeId), sa = state(g.awayId);
    if (!sh || !sa) return null;
    const mh = sh === "en la pelea" ? 1 : 0, ma = sa === "en la pelea" ? 1 : 0;
    if (mh === ma) return null;
    return { id: "motivation", x: mh - ma, text: `local ${sh}; visita ${sa}` };
  }
}

// ── Aprender los pesos (backtest) ───────────────────────

/** Un partido de la prueba: el Elo de antes, el resultado y sus factores. */
export type Sample =
  | { kind: "us"; diff: number; y: number; x: Partial<Record<FactorId, number>> }
  | { kind: "soccer"; xgH: number; xgA: number; res: 0 | 1 | 2; x: Partial<Record<FactorId, number>> };

export type FactorWeight = {
  /** Peso en puntos de Elo por unidad de x (0 = solo información) */
  w: number;
  /** Partidos con el factor activo en la parte de prueba y en la de comprobación */
  nTrain: number;
  nVal: number;
  /** Cuánto bajó el Brier (por partido) en la comprobación al usar el factor (positivo = mejoró) */
  gain: number;
  /** Peso que salió aunque no haya pasado la comprobación (para las notas) */
  tried: number;
  /** Qué tan clara fue la mejora (errores estándar; se pide ≥ T_MIN) */
  t?: number;
  /** De dónde viene: "propio" (esta liga/deporte) o "fútbol general" */
  source?: string;
};
export type ContextWeights = Partial<Record<FactorId, FactorWeight>>;

/** Mínimo de partidos con el factor activo: 30 en la comprobación (igual que el parche) y 100 en la prueba. */
export const MIN_VAL = 30;
export const MIN_TRAIN = 100;
/**
 * Qué tan clara tiene que ser la mejora (errores estándar) para aceptar un factor.
 * 2.33 = 99 % de una cola. Se pide tanto porque se prueban ~50 factores a la vez
 * (6 por liga × 10 ligas + NBA/NHL/NFL): con 95 % saldrían 2 o 3 "buenos" solo por suerte.
 */
export const T_MIN = 2.33;
const MAX_DELTA = 120;

const brierUs = (diff: number, y: number) => {
  const p = 1 / (1 + 10 ** (-diff / 400));
  return (p - y) ** 2;
};

/**
 * % de local, empate y visita con Poisson + Dixon-Coles (lo mismo que predictFromGoals
 * de lib/elo.ts, pero solo el 1X2 y mucho más rápido: la prueba lo llama millones de veces).
 */
export function fast1x2(xgH: number, xgA: number, rho = SOCCER_RHO): [number, number, number] {
  const N = 10;
  const ph = new Array<number>(N + 1), pa = new Array<number>(N + 1);
  ph[0] = Math.exp(-xgH);
  pa[0] = Math.exp(-xgA);
  for (let i = 1; i <= N; i++) {
    ph[i] = (ph[i - 1] * xgH) / i;
    pa[i] = (pa[i - 1] * xgA) / i;
  }
  let home = 0, draw = 0, away = 0;
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++) {
      let p = ph[i] * pa[j];
      if (i === 0 && j === 0) p *= 1 - xgH * xgA * rho;
      else if (i === 0 && j === 1) p *= 1 + xgH * rho;
      else if (i === 1 && j === 0) p *= 1 + xgA * rho;
      else if (i === 1 && j === 1) p *= 1 - rho;
      if (i > j) home += p;
      else if (i === j) draw += p;
      else away += p;
    }
  const t = home + draw + away;
  return [home / t, draw / t, away / t];
}

const brierSoccer = (xgH: number, xgA: number, delta: number, res: 0 | 1 | 2) => {
  const k = Math.exp((SOCCER_SLOPE * delta) / 400);
  const v = fast1x2(xgH * k, xgA / k);
  return v.reduce((s, x, i) => s + (x - (i === res ? 1 : 0)) ** 2, 0);
};

function sampleBrier(s: Sample, delta: number) {
  return s.kind === "us" ? brierUs(s.diff + delta, s.y) : brierSoccer(s.xgH, s.xgA, delta, s.res);
}

export function deltaOf(x: Partial<Record<FactorId, number>>, weights: ContextWeights) {
  let d = 0;
  for (const [f, v] of Object.entries(x) as [FactorId, number][]) d += (weights[f]?.w ?? 0) * v;
  return clamp(d, -MAX_DELTA, MAX_DELTA);
}

/**
 * Aprende el peso de cada factor. `samples` en orden de fecha (del más viejo al más nuevo).
 * 1) Con el 70 % más viejo busca el peso (de −100 a 100 puntos de Elo) que menos se equivoca.
 * 2) Con el 30 % más nuevo comprueba: si quitar el factor se equivoca igual o menos, peso 0.
 */
export function learnWeights(samples: Sample[], factors: FactorId[]): ContextWeights {
  const cut = Math.floor(samples.length * 0.7);
  const train = samples.slice(0, cut), val = samples.slice(cut);
  const w: Record<string, number> = Object.fromEntries(factors.map((f) => [f, 0]));
  const asWeights = (ws: Record<string, number>): ContextWeights =>
    Object.fromEntries(Object.entries(ws).map(([f, v]) => [f, { w: v, nTrain: 0, nVal: 0, gain: 0, tried: v }]));

  for (let pass = 0; pass < 2; pass++)
    for (const f of factors) {
      const active = train.filter((s) => (s.x[f] ?? 0) !== 0);
      if (active.length < MIN_TRAIN) {
        w[f] = 0;
        continue;
      }
      let best = 0, bestErr = Infinity;
      for (let c = -100; c <= 100; c += 5) {
        const ws = asWeights({ ...w, [f]: c });
        let err = 0;
        for (const s of active) err += sampleBrier(s, deltaOf(s.x, ws));
        if (err < bestErr - 1e-12) [best, bestErr] = [c, err];
      }
      w[f] = best;
    }

  const out: ContextWeights = {};
  const full = asWeights(w);
  for (const f of factors) {
    const nTrain = train.filter((s) => (s.x[f] ?? 0) !== 0).length;
    const activeVal = val.filter((s) => (s.x[f] ?? 0) !== 0);
    const without = asWeights({ ...w, [f]: 0 });
    // Diferencia partido por partido (sin el factor − con el factor): positiva = el factor ayudó.
    const diffs = activeVal.map((s) => sampleBrier(s, deltaOf(s.x, without)) - sampleBrier(s, deltaOf(s.x, full)));
    const n = diffs.length;
    const gain = n ? diffs.reduce((a, b) => a + b, 0) / n : 0;
    const sd = n > 1 ? Math.sqrt(diffs.reduce((a, d) => a + (d - gain) ** 2, 0) / (n - 1)) : 0;
    // "Mejora el Brier" de verdad: la mejora tiene que ser más grande que el ruido
    // (prueba t de una cola al 99 %: mejora ≥ 2.33 errores estándar). Si no, puede ser suerte.
    const t = sd > 0 ? gain / (sd / Math.sqrt(n)) : 0;
    const passes = w[f] !== 0 && nTrain >= MIN_TRAIN && n >= MIN_VAL && gain > 0 && t >= T_MIN;
    out[f] = { w: passes ? w[f] : 0, nTrain, nVal: n, gain: Math.round(gain * 1e5) / 1e5, tried: w[f], t: Math.round(t * 100) / 100 };
  }
  return out;
}

/** Fútbol: si a la liga le faltó muestra para un factor, usa el peso del fútbol en general (si ese sí pasó). */
export function withFallback(own: ContextWeights, general: ContextWeights | undefined): ContextWeights {
  if (!general) return own;
  const out: ContextWeights = { ...own };
  for (const [f, g] of Object.entries(general) as [FactorId, FactorWeight][]) {
    const o = own[f];
    const short = !o || o.nTrain < MIN_TRAIN || o.nVal < MIN_VAL;
    if (short && g.w !== 0) out[f] = { ...g, source: "fútbol general" };
  }
  return out;
}

/** Cambio en el % del local (puntos) que provoca un ajuste de Elo, para la nota. */
export function homePctShift(base: { kind: "us"; diff: number } | { kind: "soccer"; xgH: number; xgA: number }, delta: number) {
  if (base.kind === "us") {
    const p = (d: number) => 1 / (1 + 10 ** (-d / 400));
    return (p(base.diff + delta) - p(base.diff)) * 100;
  }
  const k = Math.exp((SOCCER_SLOPE * delta) / 400);
  return (fast1x2(base.xgH * k, base.xgA / k)[0] - fast1x2(base.xgH, base.xgA)[0]) * 100;
}

export type CtxBase = { kind: "us"; diff: number } | { kind: "soccer"; xgH: number; xgA: number };

/**
 * Arma los partidos de la prueba. `games` en orden de fecha; `baseOf` da el Elo de ANTES
 * de cada partido (o null si algún equipo tenía pocos partidos: ese no entra a la prueba).
 * Regresa los partidos de la prueba agrupados por liga.
 */
export function collectSamples(sport: CtxSport, games: CtxGame[], baseOf: (g: CtxGame) => CtxBase | null): Map<string, Sample[]> {
  const tracker = new ContextTracker(sport);
  const out = new Map<string, Sample[]>();
  for (const g of games) {
    const base = g.hs !== undefined && g.as !== undefined ? baseOf(g) : null;
    if (base) {
      const x: Partial<Record<FactorId, number>> = {};
      for (const f of tracker.features(g)) if (f.x !== 0 && SPORT_FACTORS[sport].includes(f.id)) x[f.id] = f.x;
      const s: Sample =
        base.kind === "us"
          ? { kind: "us", diff: base.diff, y: g.hs! > g.as! ? 1 : g.hs! === g.as! ? 0.5 : 0, x }
          : { kind: "soccer", xgH: base.xgH, xgA: base.xgA, res: g.hs! > g.as! ? 0 : g.hs! === g.as! ? 1 : 2, x };
      if (!(s.kind === "us" && s.y === 0.5)) {
        const list = out.get(g.league) ?? [];
        list.push(s);
        out.set(g.league, list);
      }
    }
    tracker.add(g);
  }
  return out;
}

/** Pesos de todo un deporte: NBA/NHL/NFL uno solo; fútbol uno por liga (con el general de respaldo). */
export function learnSport(sport: CtxSport, byLeague: Map<string, Sample[]>): Record<string, ContextWeights> {
  const factors = SPORT_FACTORS[sport];
  if (sport !== "soccer") {
    const all = [...byLeague.values()].flat();
    return { [sport]: learnWeights(all, factors) };
  }
  // Fútbol general: todas las ligas juntas (en orden de fecha no hace falta exacto: cada liga ya va en orden,
  // y la comprobación se hace con el 30 % más nuevo de cada liga).
  const train: Sample[] = [], val: Sample[] = [];
  for (const list of byLeague.values()) {
    const cut = Math.floor(list.length * 0.7);
    train.push(...list.slice(0, cut));
    val.push(...list.slice(cut));
  }
  const general = learnWeights([...train, ...val], factors);
  const out: Record<string, ContextWeights> = { soccer: general };
  for (const [league, list] of byLeague) out[league] = withFallback(learnWeights(list, factors), general);
  return out;
}
