// Props por MERCADO (punto 3 del plan v0.5): pestañas por mercado, edge, "vale si",
// las 5 mejores del partido y el SGP (parlay del mismo partido) con simulación.
// Funciones puras: las usa la página de props en el servidor.
//
// Definiciones (acordadas con Arturo, 8 dic 2026):
// - Edge = % del modelo − % que paga el momio, SIN el margen de la casa (cuando hay
//   Over y Under; si solo hay un lado, se usa el % con margen, que es más exigente).
// - "Vale si" = el momio a partir del cual el prop ya tiene edge de +3.
// - Solo con momios de DraftKings (vía ESPN). Sin momio: proyección y %, sin edge.

import type { DefenseRanks, DefenseStat } from "./defense";
import type { TeamProps } from "./espn";
import { defaultLine, overProbability, type Prop } from "./stats";

export type MarketDef = { id: string; label: string; props: string[]; defense: DefenseStat; unit: string };

/** Pestañas por liga. `props` = ids de los props de jugador de lib/props/nfl.ts, nba.ts, nhl.ts. */
export const MARKET_DEFS: Record<string, MarketDef[]> = {
  nfl: [
    { id: "passYds", label: "Yardas aéreas", props: ["passYds"], defense: "passYds", unit: "yds aéreas" },
    { id: "rushYds", label: "Yardas terrestres", props: ["rushYds", "qbRush"], defense: "rushYds", unit: "yds terrestres" },
    { id: "rec", label: "Recepciones", props: ["rec"], defense: "rec", unit: "recepciones" },
    // "Yardas por recepción" no existe en DraftKings: se usa yardas de recepción.
    { id: "recYds", label: "Yardas de recepción", props: ["recYds"], defense: "recYds", unit: "yds de recepción" },
    { id: "anyTD", label: "TD anytime", props: ["anyTD"], defense: "tds", unit: "TD" },
  ],
  nba: [
    { id: "pts", label: "Puntos", props: ["pts"], defense: "pts", unit: "pts" },
    { id: "reb", label: "Rebotes", props: ["reb"], defense: "reb", unit: "reb" },
    { id: "ast", label: "Asistencias", props: ["ast"], defense: "ast", unit: "ast" },
    { id: "threes", label: "Triples", props: ["threes"], defense: "threes", unit: "triples" },
    { id: "pra", label: "P+R+A", props: ["pra"], defense: "pra", unit: "P+R+A" },
  ],
  nhl: [
    { id: "sog", label: "Tiros a gol", props: ["sog"], defense: "sog", unit: "tiros" },
    { id: "pts", label: "Puntos", props: ["pts"], defense: "nhlPts", unit: "goles" },
  ],
};

/** Ligas sin piernas en el SGP (el plan pide sin NHL). */
const NO_SGP = new Set(["nhl"]);

export const EDGE_MIN_SGP = 3; // puntos
export const PROB_MIN_SGP = 60; // %
const MAX_LEGS = 4;
const VALE_SI_EDGE = 0.03;
/** Para "Mejores props" y SGP: momios muy extremos no (con 10 partidos el modelo no distingue bien un 5 % de un 1 %). */
const MAX_ABS_ODDS = 250;

export type MarketRow = {
  key: string;
  market: string;
  marketLabel: string;
  playerId: string;
  player: string;
  team: string;
  teamId: string;
  home: boolean;
  /** Lesión según ESPN ("Out", "Questionable (Ankle)") */
  injury?: string;
  out: boolean;
  line: number;
  side: "over" | "under";
  /** true = solo existe el "Sí" (TD anytime): se muestra "Sí" en vez de "Over 0.5" */
  yesOnly: boolean;
  odds?: number;
  /** Proyección del modelo (promedio con más peso a lo reciente) */
  projection: number;
  /** % del modelo de que pegue este lado */
  prob: number;
  /** % del modelo − % del momio sin margen, en puntos (solo con momio) */
  edge?: number;
  /** Momio a partir del cual hay edge de +3 */
  valeSi?: number;
  /** Veces que pasó la línea (en este lado) en sus últimos 5 */
  last5: { hits: number; of: number };
  /** Ranking de la defensa rival en este rubro (1 = la que menos permite) */
  defense?: { rank: number; teams: number; perGame: number; unit: string };
  games: number;
};

const toDecimal = (a: number) => (a > 0 ? 1 + a / 100 : 1 + 100 / Math.abs(a));
const toAmericanNum = (dec: number) => (dec >= 2 ? Math.round((dec - 1) * 100) : Math.round(-100 / (dec - 1)));

/** Promedio con el mismo peso por recencia que usa overProbability (0.93 por partido). */
export function projection(values: number[]) {
  if (!values.length) return 0;
  const w = values.map((_, i) => Math.pow(0.93, i));
  return values.reduce((s, x, i) => s + x * w[i], 0) / w.reduce((s, x) => s + x, 0);
}

/** Momio americano en el que el prop tiene edge de +3 (o undefined si nunca lo tendría). */
function valeSiFor(prob: number) {
  const p = prob - VALE_SI_EDGE;
  if (p <= 0.02) return undefined;
  return toAmericanNum(1 / p);
}

/** Todos los renglones de un mercado, de los dos equipos, ordenados por edge (sin momio al final). */
export function marketRows(def: MarketDef, home: TeamProps, away: TeamProps, ranks: DefenseRanks | null): MarketRow[] {
  const rows: MarketRow[] = [];
  for (const [team, rival, isHome] of [
    [home, away, true],
    [away, home, false],
  ] as const) {
    for (const pl of team.players) {
      // Un jugador puede tener 2 props del mismo mercado (QB con yardas terrestres): nos quedamos con el que tenga momio.
      const props = pl.props.filter((p) => def.props.some((id) => p.id === `${pl.id}-${id}`));
      const prop = props.find((p) => p.book && (p.book.over !== undefined || p.book.alts.length)) ?? props[0];
      if (!prop) continue;
      const row = buildRow(def, prop, pl, team, rival, isHome, ranks);
      if (row) rows.push(row);
    }
  }
  return rows.sort((a, b) => (b.edge ?? -999) - (a.edge ?? -999) || b.prob - a.prob);
}

function buildRow(
  def: MarketDef,
  prop: Prop,
  pl: TeamProps["players"][number],
  team: TeamProps,
  rival: TeamProps,
  isHome: boolean,
  ranks: DefenseRanks | null,
): MarketRow | null {
  const values = prop.games.map((g) => g.value); // del más reciente al más viejo
  if (values.length < 3) return null;
  const pOver = (line: number) => overProbability(values, line, prop.kind, prop.minCv)!;
  const b = prop.book;

  // Opciones con momio: Over/Under principal (con margen quitado) y líneas alternas de Over.
  type Opt = { line: number; side: "over" | "under"; odds: number; fair: number };
  const opts: Opt[] = [];
  if (b?.line !== undefined && b.over !== undefined && b.under !== undefined) {
    const io = 1 / toDecimal(b.over), iu = 1 / toDecimal(b.under);
    opts.push({ line: b.line, side: "over", odds: b.over, fair: io / (io + iu) });
    opts.push({ line: b.line, side: "under", odds: b.under, fair: iu / (io + iu) });
  }
  const yesOnly = def.id === "anyTD";
  if (b && (yesOnly || !opts.length)) {
    // Solo hay "Over" (TD anytime o milestones): el % con margen (más exigente).
    for (const a of b.alts) opts.push({ line: a.line, side: "over", odds: a.odds, fair: 1 / toDecimal(a.odds) });
  }

  let pick: { line: number; side: "over" | "under"; odds?: number; prob: number; edge?: number };
  const scored = opts.map((o) => {
    const prob = o.side === "over" ? pOver(o.line) : 1 - pOver(o.line);
    return { ...o, prob, edge: prob - o.fair };
  });
  // La línea principal manda; para "Sí" (TD) la de 0.5.
  const main = yesOnly ? scored.filter((o) => o.line === 0.5) : scored.filter((o) => o.line === b?.line);
  const pool = main.length ? main : scored;
  if (pool.length) {
    const best = pool.sort((x, y) => y.edge - x.edge)[0];
    pick = { line: best.line, side: best.side, odds: best.odds, prob: best.prob, edge: best.edge };
  } else {
    // Sin momio: línea de la casa si ya la puso, si no la del modelo; el lado más probable.
    const line = b?.line ?? (yesOnly ? 0.5 : defaultLine(values));
    const po = pOver(line);
    pick = po >= 0.5 || yesOnly ? { line, side: "over", prob: po } : { line, side: "under", prob: 1 - po };
  }

  const last = values.slice(0, 5);
  const hits = last.filter((v) => (pick.side === "over" ? v > pick.line : v < pick.line)).length;
  const d = ranks?.stats[def.defense]?.[rival.id];
  const injury = pl.injury;
  return {
    key: `${def.id}-${prop.id}`,
    market: def.id,
    marketLabel: def.label,
    playerId: pl.id,
    player: pl.name,
    team: team.abbr,
    teamId: team.id,
    home: isHome,
    injury,
    out: Boolean(injury && /^out\b/i.test(injury)),
    line: pick.line,
    side: pick.side,
    yesOnly,
    odds: pick.odds,
    projection: Math.round(projection(values) * 10) / 10,
    prob: Math.round(pick.prob * 100),
    edge: pick.edge !== undefined ? Math.round(pick.edge * 1000) / 10 : undefined,
    valeSi: valeSiFor(pick.prob),
    last5: { hits, of: last.length },
    defense: d && ranks ? { rank: d.rank, teams: ranks.teams, perGame: d.perGame, unit: def.unit } : undefined,
    games: values.length,
  };
}

/** Las 5 mejores del partido por edge (con momio razonable y sin lesionados fuera). */
export function bestProps(all: MarketRow[], n = 5) {
  return all
    .filter((r) => r.edge !== undefined && r.odds !== undefined && Math.abs(r.odds) <= MAX_ABS_ODDS && !r.out && r.games >= 5)
    .sort((a, b) => b.edge! - a.edge!)
    .slice(0, n);
}

// ── SGP (parlay del mismo partido) ─────────────────────

export type Sgp = {
  legs: MarketRow[];
  /** Guion del partido que comparten las piernas */
  script: "abierto" | "cerrado";
  /** % de que peguen todas, simulado con correlación (20,000 partidos) */
  simProb: number;
  /** % si fueran independientes (multiplicando), solo para comparar */
  naiveProb: number;
  /** Momio si se multiplicaran los momios de cada pierna (la casa suele pagar menos en un SGP) */
  parlayOdds: number;
};

/**
 * Correlación (entre −1 y 1) de que dos piernas "Over" peguen juntas. Son reglas fijas
 * por ahora (todavía no se aprenden con datos):
 * - Mismo jugador: 0.5 (no pasa: usamos 1 pierna por jugador).
 * - NFL, QB de un equipo con receptor/TD del mismo equipo: 0.45 (si el QB lanza mucho, alguien atrapa).
 * - NFL, TD con yardas del mismo equipo: 0.25.
 * - NBA, puntos de dos compañeros: −0.05 (se reparten los tiros).
 * - Mismo equipo, en general: 0.1. Equipos contrarios: 0.08 (ritmo / partido abierto).
 */
function overCorrelation(liga: string, a: MarketRow, b: MarketRow) {
  if (a.playerId === b.playerId) return 0.5;
  if (a.teamId !== b.teamId) return 0.08;
  if (liga === "nfl") {
    const pair = new Set([a.market, b.market]);
    if (pair.has("passYds") && (pair.has("rec") || pair.has("recYds") || pair.has("anyTD"))) return 0.45;
    if (pair.has("anyTD")) return 0.25;
  }
  if (liga === "nba" && a.market === "pts" && b.market === "pts") return -0.05;
  return 0.1;
}

/** Cholesky de una matriz de correlación; si no se puede (no es válida), regresa null. */
function cholesky(m: number[][]): number[][] | null {
  const n = m.length;
  const L = m.map(() => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = m[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 1e-9) return null;
        L[i][i] = Math.sqrt(s);
      } else L[i][j] = s / L[j][j];
    }
  return L;
}

/** Inversa de la normal estándar (Acklam, error ~1e-9). */
function normInv(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const q = Math.min(Math.max(p, 1e-10), 1 - 1e-10);
  if (q < 0.02425) {
    const r = Math.sqrt(-2 * Math.log(q));
    return (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1);
  }
  if (q > 1 - 0.02425) return -normInv(1 - q);
  const r = q - 0.5, s = r * r;
  return ((((((a[0] * s + a[1]) * s + a[2]) * s + a[3]) * s + a[4]) * s + a[5]) * r) / (((((b[0] * s + b[1]) * s + b[2]) * s + b[3]) * s + b[4]) * s + 1);
}

/** Números al azar repetibles (mismo partido → mismo resultado). */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/**
 * Probabilidad de que peguen TODAS las piernas, simulando 20,000 partidos con una
 * "cópula normal": cada pierna es un número al azar correlacionado con los demás
 * según overCorrelation, y pega si cae debajo de su % del modelo.
 */
export function simulateParlay(liga: string, legs: MarketRow[], sims = 20_000) {
  const n = legs.length;
  const sign = legs.map((l) => (l.side === "over" ? 1 : -1));
  let R = legs.map((a, i) => legs.map((b, j) => (i === j ? 1 : overCorrelation(liga, a, b) * sign[i] * sign[j])));
  let L = cholesky(R);
  for (let shrink = 0.5; !L && shrink > 0.01; shrink /= 2) {
    R = R.map((row, i) => row.map((x, j) => (i === j ? 1 : x * shrink)));
    L = cholesky(R);
  }
  if (!L) L = R.map((row, i) => row.map((_, j) => (i === j ? 1 : 0)));
  const cut = legs.map((l) => normInv(l.prob / 100));
  const rand = rng(legs.reduce((h, l) => (h * 31 + l.key.length * 7 + Math.round(l.prob)) | 0, 17));
  const gauss = () => {
    const u = Math.max(rand(), 1e-12), v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  let wins = 0;
  const z = new Array<number>(n);
  for (let s = 0; s < sims; s++) {
    for (let i = 0; i < n; i++) z[i] = gauss();
    let ok = true;
    for (let i = 0; i < n && ok; i++) {
      let x = 0;
      for (let k = 0; k <= i; k++) x += L[i][k] * z[k];
      if (x >= cut[i]) ok = false;
    }
    if (ok) wins++;
  }
  return wins / sims;
}

/**
 * SGP recomendado: piernas con edge ≥ +3 y % ≥ 60, máximo 4, 1 por jugador, y todas
 * con el mismo guion de partido: "abierto" (puros Over / Sí) o "cerrado" (puros Under).
 * Así nunca se mezcla algo contradictorio (p. ej. Over de yardas del QB con Under de su receptor).
 * Se queda el guion con más edge sumado. Sin NHL.
 */
export function recommendSgp(liga: string, all: MarketRow[]): Sgp | null {
  if (NO_SGP.has(liga)) return null;
  const ok = all.filter(
    (r) => r.edge !== undefined && r.edge >= EDGE_MIN_SGP && r.prob >= PROB_MIN_SGP && r.odds !== undefined && Math.abs(r.odds) <= MAX_ABS_ODDS && !r.out && r.games >= 5,
  );
  const build = (side: "over" | "under") => {
    const legs: MarketRow[] = [];
    for (const r of ok.filter((x) => x.side === side).sort((a, b) => b.edge! - a.edge!)) {
      if (legs.length >= MAX_LEGS) break;
      if (legs.some((l) => l.playerId === r.playerId)) continue;
      legs.push(r);
    }
    return legs;
  };
  const options = [build("over"), build("under")].filter((l) => l.length >= 2);
  if (!options.length) return null;
  const legs = options.sort((a, b) => b.reduce((s, l) => s + l.edge!, 0) - a.reduce((s, l) => s + l.edge!, 0))[0];
  const naive = legs.reduce((p, l) => p * (l.prob / 100), 1);
  const dec = legs.reduce((p, l) => p * toDecimal(l.odds!), 1);
  return {
    legs,
    script: legs[0].side === "over" ? "abierto" : "cerrado",
    simProb: Math.round(simulateParlay(liga, legs) * 1000) / 10,
    naiveProb: Math.round(naive * 1000) / 10,
    parlayOdds: toAmericanNum(dec),
  };
}
