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
// 3) A cada opción le ponemos una etiqueta (ver gradeLeg) con la probabilidad
//    FINAL (50 % modelo + 50 % Pinnacle) y el momio actual:
//      🟢 Derecha          momio ≥ -170 y prob ≥ 66 %
//      🟢 Pierna de parlay momio ≥ -250 y prob ≥ 74 %
//      🟡 Seguro pero caro prob ≥ 66 % pero el momio no la paga ("vale si …")
//      🔴 No recomendado   todo lo demás
// 4) Pick principal: el 🟢 con mejor EV; si no hay, el 🟡 más probable.
//    Un 🔴 NUNCA es pick principal (se muestra como "sin pick").

import type { EspnLines } from "./espn";

/** Etiqueta de una apuesta (ver gradeLeg). */
export type PickGrade = "derecha" | "parlay" | "caro" | "no";

/** Una apuesta concreta con lo que opina el modelo. */
export type PickLeg = {
  /** "Chelsea -1.5", "Charlotte (ML)", "Más de 2.5" */
  label: string;
  /** % de que gane (probabilidad final; sin contar el empate de la línea, si lo hay) */
  prob: number;
  /** Momio americano de la casa (-155, +130), si hay */
  odds?: number;
  /** % que le da la casa, ya sin su margen */
  marketProb?: number;
  /** Valor esperado por cada $1 (0.08 = +8 %) */
  ev?: number;
  /** "valor" = EV ≥ 5 % y cerca del mercado. "radar" = EV alto pero lejos del mercado (poco fiable). */
  tag?: "valor" | "radar";
  /** 🟢 derecha / 🟢 parlay / 🟡 caro / 🔴 no. Solo si hay momio. */
  grade?: PickGrade;
  /** Solo en 🟡: el momio americano a partir del cual sí valdría (p. ej. -170) */
  valeSi?: number;
  /** Tipo de apuesta: moneyline, hándicap o total */
  market?: "ml" | "spread" | "total";
  /** De qué equipo es (ML y hándicap) */
  team?: "home" | "away";
  /** La línea (-1.5, +6.5, 214.5) */
  line?: number;
  /** Si una regla la bloquea: el porqué (nunca sale como pick ni en el parlay) */
  blocked?: string;
  /** % antes del ajuste del parche diario (si hubo ajuste); lo usa el parche para medirse */
  rawProb?: number;
};

export type MatchPick = {
  /** Pick principal de resultado (ML o hándicap): solo 🟢 o 🟡, o sin momio. Si no hay, undefined. */
  side?: PickLeg;
  /** Over/under: solo 🟢 o 🟡 (o sin momio, informativo) */
  total?: PickLeg;
  /** Si no hubo pick: la opción más probable, solo como dato (es 🔴) */
  noPick?: PickLeg;
  /** Igual, para el over/under */
  totalNoPick?: PickLeg;
  /** Todas las opciones con momio y su etiqueta (las usa el parlay del día) */
  options: PickLeg[];
  /**
   * El hándicap que tomaría el modelo (el lado más probable de la línea de la casa),
   * aunque no llegue a 🟢. Solo informativo: en NBA/NFL la casa pone la línea para
   * que quede ~50/50, así que casi nunca llega a 66 %.
   */
  spread?: PickLeg;
  /** Total de goles/puntos que espera el modelo */
  projTotal?: number;
  /** De dónde salen los momios ("DraftKings") */
  provider?: string;
};

/** Probabilidad de cada valor entero (diferencia de marcador o total). */
type Dist = Map<number, number>;

const MIN_VALUE_EV = 0.05;
/** EV de más de +12 % en un moneyline = sospechoso (ver applyRules). */
const MAX_SANE_EV = 0.12;
const MAX_MODEL_GAP = 8; // igual que el radar 🔭 de lib/picks.ts

// ── Etiquetas 🟢🟡🔴 ────────────────────────────────────
// Un -170 necesita ganar 63 % para no perder dinero; pedir 66 % deja ~3 puntos
// de colchón. Un -250 necesita 71 %; pedir 74 % deja el mismo colchón.
export const STRAIGHT = { odds: -170, prob: 66 };
export const PARLAY_LEG = { odds: -250, prob: 74 };

/** ¿El momio americano `a` paga igual o más que `b`? (-150 paga más que -170; +120 más que -150) */
export const paysAtLeast = (a: number, b: number) => toDecimalOdds(a) >= toDecimalOdds(b) - 1e-9;

/** Etiqueta de una apuesta con su probabilidad (%) y su momio americano. */
export function gradeLeg(prob: number, odds: number): { grade: PickGrade; valeSi?: number } {
  if (prob >= STRAIGHT.prob && paysAtLeast(odds, STRAIGHT.odds)) return { grade: "derecha" };
  if (prob >= PARLAY_LEG.prob && paysAtLeast(odds, PARLAY_LEG.odds)) return { grade: "parlay" };
  if (prob >= STRAIGHT.prob) return { grade: "caro", valeSi: prob >= PARLAY_LEG.prob ? PARLAY_LEG.odds : STRAIGHT.odds };
  return { grade: "no" };
}

const isGreen = (l: PickLeg) => l.grade === "derecha" || l.grade === "parlay";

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

/** Para el cálculo en vivo: ventaja esperada del local (en puntos) y qué tanto varía el marcador. */
export function usSpreadParams(espnPath: string, pHome: number) {
  const cfg = US_SPREAD[espnPath] ?? { margin: 12, total: 15 };
  const p = Math.min(Math.max(pHome, 0.02), 0.98);
  return { mean: cfg.margin * probit(p), sd: cfg.margin, totalSd: cfg.total };
}

export { normalCdf, poissonPmf };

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
function toDecimalOdds(american: number) {
  return american > 0 ? 1 + american / 100 : 1 + 100 / Math.abs(american);
}
const decimal = toDecimalOdds;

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
    Object.assign(out, gradeLeg(out.prob, odds));
    if (marketProb !== undefined) {
      out.marketProb = Math.round(marketProb * 100);
      const gap = prob - marketProb * 100;
      if (out.ev >= MIN_VALUE_EV) out.tag = Math.abs(gap) <= MAX_MODEL_GAP ? "valor" : "radar";
    }
  }
  return out;
}

/**
 * Parche diario: si el modelo se ha estado quedando corto (o pasado) en los
 * hándicaps u over/unders de esta liga, mueve el % unos puntos y vuelve a
 * ponerle etiqueta. Guarda el % original en rawProb para seguir midiéndose.
 */
function applyShift(l: PickLeg, shift: number | undefined) {
  l.rawProb = l.prob;
  if (!shift) return;
  // El parche mide al lado que el modelo favorece (≥ 50 %): si se quedaba corto,
  // ese lado sube y el contrario baja lo mismo (los dos siguen sumando 100).
  const dir = l.prob >= 50 ? 1 : -1;
  l.prob = Math.min(99, Math.max(1, Math.round(l.prob + dir * shift)));
  if (l.odds === undefined) return;
  const p = l.prob / 100;
  l.ev = p * (decimal(l.odds) - 1) - (1 - p);
  delete l.grade;
  delete l.valeSi;
  Object.assign(l, gradeLeg(l.prob, l.odds));
  delete l.tag;
  if (l.marketProb !== undefined && l.ev >= MIN_VALUE_EV)
    l.tag = Math.abs(l.prob - l.marketProb) <= MAX_MODEL_GAP ? "valor" : "radar";
}

/** % de la casa sin su margen: 1/cuota de cada opción, escalado a que sumen 1. */
function devig(...americans: number[]) {
  const inv = americans.map((a) => 1 / decimal(a));
  const s = inv.reduce((x, y) => x + y, 0);
  return inv.map((x) => x / s);
}

const fmtLine = (l: number) => (l > 0 ? `+${l}` : `${l}`);

/**
 * El pick principal de una lista de opciones con momio:
 * 🟢 con mejor EV (si empatan en EV, la Derecha antes que la de parlay);
 * si no hay 🟢, el 🟡 más probable. Nunca un 🔴.
 */
function choose(all: PickLeg[], includeBlocked = false): PickLeg | undefined {
  const options = includeBlocked ? all : all.filter((o) => !o.blocked); // las reglas de Arturo mandan
  const greens = options.filter(isGreen).sort((a, b) => b.ev! - a.ev!);
  if (greens.length) return greens[0];
  return options.filter((o) => o.grade === "caro").sort((a, b) => b.prob - a.prob)[0];
}

export type PickInput = {
  home: string;
  away: string;
  /** % final (suman 100; empate 0 en NBA/NHL/NFL) */
  hp: number;
  dp: number;
  ap: number;
  dists: { margin: Dist; total?: Dist; projTotal?: number };
  lines?: EspnLines;
  /** Línea de over/under por defecto cuando no hay momios (2.5 en fútbol) */
  defaultTotal?: number;
  /** % de ganar que da el mercado (Pinnacle sin margen), para saber quién es "grande" */
  marketWin?: { home: number; away: number };
  /** Reglas extra de cada liga (ver applyRules) */
  rules?: PickRules;
  /** Ajuste del parche diario, en puntos de %, para hándicaps y over/under (ver lib/patch.ts) */
  shifts?: { spread?: number; total?: number };
};

export type PickRules = {
  /** NFL: ML de un underdog solo con seguridad (prob. final ≥ 66 %), nunca solo por EV */
  noUnderdogMl?: boolean;
  /** NBA: totales solo con confianza Alta (este % o más) */
  totalMinProb?: number;
  /** Fútbol: +hándicap contra un grande (≥ 65 % en el mercado) solo con alineaciones confirmadas */
  bigFavNeedsLineup?: boolean;
  /** ¿Ya salieron las alineaciones de los dos equipos? */
  lineupConfirmed?: boolean;
};

/** "Grande" = el mercado le da 65 % o más de ganar (definición de Arturo). */
export const BIG_FAVORITE = 65;

/**
 * Reglas de Arturo. No borran la opción: la marcan como bloqueada (con el
 * porqué) para que nunca salga como pick ni en el parlay.
 */
function applyRules(legs: PickLeg[], m: PickInput, win: { home: number; away: number } | undefined) {
  const r = m.rules ?? {};
  for (const l of legs) {
    // Un underdog SÍ puede salir si tiene seguridad (prob. final ≥ 66 %, la de 🟢/🟡);
    // lo que no vale es recomendarlo solo porque el EV/edge del modelo se ve bonito.
    if (r.noUnderdogMl && l.market === "ml" && l.team && win && win[l.team] < 50 && l.prob < STRAIGHT.prob)
      l.blocked = "NFL: ML de underdog solo con seguridad (≥ 66 %), no por EV";
    // v0.5.1: un ML con EV de más de +12 % casi siempre es error (de datos o del modelo): revisar, nunca pick.
    if (l.market === "ml" && l.ev !== undefined && l.ev > MAX_SANE_EV)
      l.blocked = `⚠️ revisar: EV de +${Math.round(l.ev * 100)} % es sospechoso (más de +12 %)`;
    if (r.totalMinProb !== undefined && l.market === "total" && l.prob < r.totalMinProb)
      l.blocked = `Totales de NBA solo con confianza Alta (${r.totalMinProb} % o más)`;
    if (r.bigFavNeedsLineup && !r.lineupConfirmed && l.market === "spread" && l.team && (l.line ?? 0) > 0 && win) {
      const rival = l.team === "home" ? win.away : win.home;
      if (rival >= BIG_FAVORITE) l.blocked = "+hándicap contra un grande: espera a que salgan las alineaciones";
    }
  }
}

export function buildPick(m: PickInput): MatchPick {
  const { lines, dists } = m;
  const sides: PickLeg[] = [];
  // Quién es grande: el % de Pinnacle; si no hay, el de DraftKings sin margen.
  let win = m.marketWin;

  if (lines?.ml) {
    const { home, away, draw } = lines.ml;
    const [fh, fa, fd] = draw !== undefined ? devig(home, away, draw) : devig(home, away);
    win ??= { home: fh * 100, away: fa * 100 };
    const asLeg = (label: string, p: number, odds: number, market: number, team?: "home" | "away") => {
      const r = { win: p / 100, push: 0, lose: 1 - p / 100 };
      return { ...leg(label, r, odds, market), market: "ml" as const, team };
    };
    sides.push(asLeg(`${m.home} (ML)`, m.hp, home, fh, "home"), asLeg(`${m.away} (ML)`, m.ap, away, fa, "away"));
    if (draw !== undefined && fd !== undefined && m.dp > 0) sides.push(asLeg("Empate", m.dp, draw, fd));
  }
  if (lines?.spread) {
    const { home, away } = lines.spread;
    const [fh, fa] = devig(home.odds, away.odds);
    sides.push(
      { ...leg(`${m.home} ${fmtLine(home.line)}`, settle(dists.margin, home.line, 1), home.odds, fh), market: "spread", team: "home", line: home.line },
      { ...leg(`${m.away} ${fmtLine(away.line)}`, settle(dists.margin, away.line, -1), away.odds, fa), market: "spread", team: "away", line: away.line },
    );
    for (const l of sides) if (l.market === "spread") applyShift(l, m.shifts?.spread);
  }
  applyRules(sides, m, win);

  // Lo más probable según la probabilidad final (por si no hay pick).
  const likeliest: PickLeg =
    m.hp >= m.ap && m.hp >= m.dp
      ? { label: `${m.home} (ML)`, prob: m.hp, market: "ml", team: "home" }
      : m.ap >= m.dp
        ? { label: `${m.away} (ML)`, prob: m.ap, market: "ml", team: "away" }
        : { label: "Empate", prob: m.dp, market: "ml" };

  let side: PickLeg | undefined;
  let noPick: PickLeg | undefined;
  if (sides.length === 0) side = likeliest; // sin momios: solo informativo (sin etiqueta)
  else {
    side = choose(sides);
    // Sin pick: si una regla bloqueó el que hubiera salido, mostramos ese (con el porqué); si no, lo más probable.
    if (!side) noPick = choose(sides, true) ?? sides.find((s) => s.label === likeliest.label) ?? [...sides].sort((a, b) => b.prob - a.prob)[0];
  }

  const options = [...sides];
  let total: PickLeg | undefined;
  let totalNoPick: PickLeg | undefined;
  if (dists.total && lines?.total) {
    const { over, under } = lines.total;
    const [fo, fu] = devig(over.odds, under.odds);
    const ou: PickLeg[] = [
      { ...leg(`Más de ${over.line}`, settle(dists.total, -over.line, 1), over.odds, fo), market: "total", line: over.line },
      { ...leg(`Menos de ${under.line}`, settle(dists.total, under.line, -1), under.odds, fu), market: "total", line: under.line },
    ];
    for (const l of ou) applyShift(l, m.shifts?.total);
    applyRules(ou, m, win);
    options.push(...ou);
    total = choose(ou);
    if (!total) totalNoPick = choose(ou, true) ?? [...ou].sort((a, b) => b.prob - a.prob)[0];
  } else if (dists.total && m.defaultTotal !== undefined) {
    const o: PickLeg = { ...leg(`Más de ${m.defaultTotal}`, settle(dists.total, -m.defaultTotal, 1)), market: "total", line: m.defaultTotal };
    const u: PickLeg = { ...leg(`Menos de ${m.defaultTotal}`, settle(dists.total, m.defaultTotal, -1)), market: "total", line: m.defaultTotal };
    total = o.prob >= u.prob ? o : u; // sin momio: solo informativo
  }

  const spread = sides.filter((l) => l.market === "spread").sort((a, b) => b.prob - a.prob)[0];
  return { side, total, noPick, totalNoPick, options, spread, projTotal: dists.projTotal, provider: lines?.provider };
}
