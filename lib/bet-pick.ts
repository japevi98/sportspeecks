// "Pick recomendado" de cada partido: la mejor apuesta de resultado
// (moneyline o hándicap) y el mejor over/under, con su % según el modelo.
// Funciones puras: reciben números y regresan números (no descargan nada).
//
// Cómo funciona, en corto:
// 1) Del modelo sacamos una "distribución": qué tan probable es cada diferencia
//    de marcador (para el hándicap) y cada total de goles/puntos (para el over/under).
//    - Fútbol: goles esperados de cada equipo + Poisson (como en lib/model.ts).
//    - NBA/NFL/NHL: el % de victoria del Elo se convierte en una ventaja de
//      puntos esperada (curva normal). El total sale de los puntos a favor y en
//      contra de la tabla.
// 2) Con esa distribución calculamos el % de cada línea que publica DraftKings
//    (ESPN la da gratis) y el EV contra su momio.
// 3) Elegimos: entre las opciones con al menos 50 % (seguridad), la de mejor EV
//    (momio). Solo cuenta si el modelo no se aleja más de 10 puntos del mercado
//    (la misma regla del aviso 💰 de lib/picks.ts).

import type { EspnLines } from "./espn";

/** Una apuesta concreta con lo que opina el modelo. */
export type PickLeg = {
  /** "Chelsea -1.5", "Charlotte (ML)", "Más de 2.5" */
  label: string;
  /** % de que gane según el modelo (sin contar el empate de la línea, si lo hay) */
  prob: number;
  /** Momio americano de la casa (-155, +130), si hay */
  odds?: number;
  /** % que le da la casa, ya sin su margen */
  marketProb?: number;
  /** Valor esperado por cada $1 (0.08 = +8 %) */
  ev?: number;
  /** "valor" = EV ≥ 5 % y cerca del mercado. "radar" = EV alto pero lejos del mercado (poco fiable). */
  tag?: "valor" | "radar";
};

export type MatchPick = {
  /** Mejor apuesta de resultado (moneyline o hándicap) */
  side: PickLeg;
  /** Mejor over/under, si hay de dónde sacarlo */
  total?: PickLeg;
  /** Total de goles/puntos que espera el modelo */
  projTotal?: number;
  /** De dónde salen los momios ("DraftKings") */
  provider?: string;
};

/** Probabilidad de cada valor entero (diferencia de marcador o total). */
type Dist = Map<number, number>;

const MIN_SAFE = 50; // % mínimo para recomendar algo (seguridad)
const MIN_SAFE_TOTAL = 45; // en over/under casi todo anda cerca de 50 %: ahí manda más el momio
const MIN_VALUE_EV = 0.05;
const MAX_MODEL_GAP = 10;

// ── Distribuciones ──────────────────────────────────────

function poissonPmf(lambda: number, k: number) {
  let p = Math.exp(-lambda);
  for (let i = 1; i <= k; i++) p *= lambda / i;
  return p;
}

function normalCdf(z: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/** Al revés que normalCdf: qué z da esa probabilidad (por bisección, sobra precisión). */
function probit(p: number) {
  let lo = -8, hi = 8;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (normalCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Curva normal "en escalones" (los marcadores son números enteros). */
function discreteNormal(mean: number, sd: number, min = -Infinity): Dist {
  const d: Dist = new Map();
  const from = Math.max(min, Math.floor(mean - 6 * sd)), to = Math.ceil(mean + 6 * sd);
  for (let k = from; k <= to; k++) {
    const p = normalCdf((k + 0.5 - mean) / sd) - normalCdf((k - 0.5 - mean) / sd);
    if (p > 1e-9) d.set(k, p);
  }
  return normalize(d);
}

function normalize(d: Dist): Dist {
  const total = [...d.values()].reduce((s, x) => s + x, 0);
  return new Map([...d].map(([k, p]) => [k, p / total]));
}

/**
 * Fútbol: marcadores con Poisson a partir de los goles esperados. Luego se
 * ajustan para que Local/Empate/Visita den exactamente lo mismo que la tabla
 * (el Elo ya trae la corrección de empates, y así todo cuadra).
 */
export function soccerDists(xgHome: number, xgAway: number, hp: number, dp: number, ap: number) {
  const cells: [number, number, number][] = [];
  const zone = [0, 0, 0]; // local, empate, visita
  for (let i = 0; i <= 10; i++)
    for (let j = 0; j <= 10; j++) {
      const p = poissonPmf(xgHome, i) * poissonPmf(xgAway, j);
      cells.push([i, j, p]);
      zone[i > j ? 0 : i === j ? 1 : 2] += p;
    }
  const target = [hp / 100, dp / 100, ap / 100];
  const margin: Dist = new Map(), total: Dist = new Map();
  for (const [i, j, p] of cells) {
    const z = i > j ? 0 : i === j ? 1 : 2;
    const q = zone[z] > 0 ? (p * target[z]) / zone[z] : 0;
    margin.set(i - j, (margin.get(i - j) ?? 0) + q);
    total.set(i + j, (total.get(i + j) ?? 0) + q);
  }
  return { margin: normalize(margin), total: normalize(total), projTotal: xgHome + xgAway };
}

/** Qué tanto varía el marcador en cada deporte (desviación típica, de datos históricos). */
const US_SPREAD: Record<string, { margin: number; total: number | "poisson" }> = {
  "basketball/nba": { margin: 12.5, total: 18.5 },
  "football/nfl": { margin: 13.5, total: 13.5 },
  "hockey/nhl": { margin: 2.25, total: "poisson" },
};

/**
 * NBA/NFL/NHL: del % de victoria del local sale la ventaja esperada en puntos.
 * En estos deportes no hay empate (hay tiempo extra): el "empate" de la curva
 * se reparte como victoria por 1 para que el moneyline cuadre con el modelo.
 */
export function usDists(espnPath: string, pHome: number, projTotal: number | undefined) {
  const cfg = US_SPREAD[espnPath] ?? { margin: 12, total: 15 };
  const p = Math.min(Math.max(pHome, 0.02), 0.98);
  const margin = discreteNormal(cfg.margin * probit(p), cfg.margin);
  const tie = margin.get(0) ?? 0;
  margin.delete(0);
  const above = [...margin].reduce((s, [k, x]) => s + (k > 0 ? x : 0), 0);
  const toHome = Math.min(Math.max(p - above, 0), tie);
  margin.set(1, (margin.get(1) ?? 0) + toHome);
  margin.set(-1, (margin.get(-1) ?? 0) + tie - toHome);

  let total: Dist | undefined;
  if (projTotal && projTotal > 0) {
    if (cfg.total === "poisson") {
      total = new Map();
      for (let k = 0; k <= 20; k++) total.set(k, poissonPmf(projTotal, k));
      total = normalize(total);
    } else total = discreteNormal(projTotal, cfg.total, 0);
  }
  return { margin: normalize(margin), total, projTotal };
}

// ── Líneas ──────────────────────────────────────────────

/** Momio americano → cuota decimal */
const decimal = (american: number) => (american > 0 ? 1 + american / 100 : 1 + 100 / Math.abs(american));

/**
 * Gana / empata (se devuelve) / pierde una apuesta que gana si X + línea > 0.
 * Líneas de cuarto (-0.25, -0.75) son media apuesta en cada línea vecina.
 */
type Outcome = { win: number; push: number; lose: number };

function settle(d: Dist, line: number, sign: 1 | -1): Outcome {
  if (Math.abs(line * 4 - Math.round(line * 4)) < 1e-9 && Math.round(line * 4) % 2 !== 0) {
    const a = settle(d, line - 0.25, sign), b = settle(d, line + 0.25, sign);
    return { win: (a.win + b.win) / 2, push: (a.push + b.push) / 2, lose: (a.lose + b.lose) / 2 };
  }
  let win = 0, push = 0, lose = 0;
  for (const [k, p] of d) {
    const v = sign * k + line;
    if (Math.abs(v) < 1e-9) push += p;
    else if (v > 0) win += p;
    else lose += p;
  }
  return { win, push, lose };
}

function leg(label: string, r: { win: number; push: number; lose: number }, odds?: number, marketProb?: number): PickLeg {
  const decided = r.win + r.lose;
  const prob = decided > 0 ? (r.win / decided) * 100 : 0;
  const out: PickLeg = { label, prob: Math.round(prob) };
  if (odds !== undefined) {
    out.odds = odds;
    out.ev = r.win * (decimal(odds) - 1) - r.lose;
    if (marketProb !== undefined) {
      out.marketProb = Math.round(marketProb * 100);
      const gap = prob - marketProb * 100;
      if (out.ev >= MIN_VALUE_EV) out.tag = Math.abs(gap) <= MAX_MODEL_GAP ? "valor" : "radar";
    }
  }
  return out;
}

/** % de la casa sin su margen: 1/cuota de cada opción, escalado a que sumen 1. */
function devig(...americans: number[]) {
  const inv = americans.map((a) => 1 / decimal(a));
  const s = inv.reduce((x, y) => x + y, 0);
  return inv.map((x) => x / s);
}

const fmtLine = (l: number) => (l > 0 ? `+${l}` : `${l}`);
const near = (l: PickLeg) => l.marketProb === undefined || Math.abs(l.prob - l.marketProb) <= MAX_MODEL_GAP;

/** De varias opciones: las seguras (≥ min %) y cerca del mercado, la de mejor EV. */
function best(options: PickLeg[], min = MIN_SAFE): PickLeg | undefined {
  const priced = options.filter((o) => o.ev !== undefined);
  const safe = priced.filter((o) => o.prob >= min);
  const pool = safe.filter(near).length ? safe.filter(near) : safe;
  return pool.sort((a, b) => b.ev! - a.ev!)[0];
}

export type PickInput = {
  home: string;
  away: string;
  /** % del modelo (suman 100; empate 0 en NBA/NHL/NFL) */
  hp: number;
  dp: number;
  ap: number;
  dists: { margin: Dist; total?: Dist; projTotal?: number };
  lines?: EspnLines;
  /** Línea de over/under por defecto cuando no hay momios (2.5 en fútbol) */
  defaultTotal?: number;
};

export function buildPick(m: PickInput): MatchPick {
  const { lines, dists } = m;
  const sides: PickLeg[] = [];

  if (lines?.ml) {
    const { home, away, draw } = lines.ml;
    const [fh, fa, fd] = draw !== undefined ? devig(home, away, draw) : devig(home, away);
    const asLeg = (label: string, p: number, odds: number, market: number) => {
      const r = { win: p / 100, push: 0, lose: 1 - p / 100 };
      return leg(label, r, odds, market);
    };
    sides.push(asLeg(`${m.home} (ML)`, m.hp, home, fh), asLeg(`${m.away} (ML)`, m.ap, away, fa));
    if (draw !== undefined && fd !== undefined && m.dp > 0) sides.push(asLeg("Empate", m.dp, draw, fd));
  }
  if (lines?.spread) {
    const { home, away } = lines.spread;
    const [fh, fa] = devig(home.odds, away.odds);
    sides.push(
      leg(`${m.home} ${fmtLine(home.line)}`, settle(dists.margin, home.line, 1), home.odds, fh),
      leg(`${m.away} ${fmtLine(away.line)}`, settle(dists.margin, away.line, -1), away.odds, fa),
    );
  }

  // Sin momios: lo que dice el modelo, sin EV.
  const fallbackSide: PickLeg =
    m.hp >= m.ap && m.hp >= m.dp
      ? { label: `${m.home} (ML)`, prob: m.hp }
      : m.ap >= m.dp
        ? { label: `${m.away} (ML)`, prob: m.ap }
        : { label: "Empate", prob: m.dp };
  // Si nada llega a 50 %, el resultado más probable del modelo (con su momio si hay).
  const side = best(sides) ?? sides.find((s) => s.label === fallbackSide.label) ?? fallbackSide;

  let total: PickLeg | undefined;
  if (dists.total && lines?.total) {
    const { over, under } = lines.total;
    const [fo, fu] = devig(over.odds, under.odds);
    const options = [
      leg(`Más de ${over.line}`, settle(dists.total, -over.line, 1), over.odds, fo),
      leg(`Menos de ${under.line}`, settle(dists.total, under.line, -1), under.odds, fu),
    ];
    total = best(options, MIN_SAFE_TOTAL) ?? options.sort((a, b) => b.prob - a.prob)[0];
  } else if (dists.total && m.defaultTotal !== undefined) {
    const o = leg(`Más de ${m.defaultTotal}`, settle(dists.total, -m.defaultTotal, 1));
    const u = leg(`Menos de ${m.defaultTotal}`, settle(dists.total, m.defaultTotal, -1));
    total = o.prob >= u.prob ? o : u;
  }

  return { side, total, projTotal: dists.projTotal, provider: lines?.provider };
}
