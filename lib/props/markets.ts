// Props por MERCADO (punto 3 del plan v0.5): pestañas por mercado, edge, "vale si",
// las 5 mejores del partido y el SGP (parlay del mismo partido) con simulación.
// Funciones puras: las usa la página de props en el servidor.
//
// Definiciones (acordadas con Arturo, 8 dic 2026):
// - Edge = % del modelo − % que paga el momio, SIN el margen de la casa (cuando hay
//   Over y Under; si solo hay un lado, se usa el % con margen, que es más exigente).
// - "Vale si" = el momio a partir del cual el prop ya tiene edge de +3.
// - Solo con momios de DraftKings (vía ESPN). Sin momio: proyección y %, sin edge.
// - v0.5.1: con momio, el % es 50 % modelo + 50 % casa sin margen (como el 1X2), y
//   un edge de más de +12 sale "⚠️ revisar" y no entra a Mejores props ni al SGP.

import type { DefenseRanks, DefenseStat } from "./defense";
import type { TeamProps } from "./espn";
import { blendProb, defaultLine, MAX_SANE_EDGE, MODEL_WEIGHT, ONE_SIDE_MARGIN, overProbability, venueWeights, type Prop } from "./stats";

export type MarketDef = {
  id: string;
  label: string;
  /** Props de jugador (ids de lib/props/nfl.ts, nba.ts, nhl.ts, futbol.ts) */
  props: string[];
  /** Fútbol: props de equipo (un renglón por equipo) y del partido (un renglón, con la historia de los dos) */
  team?: string[];
  match?: string[];
  /** Props que solo se apuestan al "Sí" (anota gol, recibe tarjeta) */
  yesOnly?: string[];
  /** Props de jugador que en la casa solo vienen como "X o más" (tiros en fútbol): solo Over */
  overOnly?: boolean;
  defense?: DefenseStat;
  unit: string;
};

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
  // Todas las ligas de fútbol. Sin momios gratis de props: tú escribes el de Playdoit
  // y la app calcula el edge. La defensa rival = goles que recibe por partido (tabla de ESPN).
  soccer: [
    { id: "goles", label: "Goles", props: [], match: ["total", "btts", "h1total"], team: ["goals"], defense: "goals", unit: "goles recibidos" },
    { id: "corners", label: "Corners", props: [], match: ["cornersTotal"], team: ["corners"], unit: "corners" },
    { id: "tarjetas", label: "Tarjetas", props: ["card"], match: ["cardsTotal"], team: ["cards"], yesOnly: ["card"], unit: "tarjetas" },
    { id: "tiros", label: "Tiros", props: ["shots"], team: ["shots"], overOnly: true, defense: "goals", unit: "goles recibidos" },
    { id: "sot", label: "Tiros a puerta", props: ["sot"], team: ["sot"], overOnly: true, defense: "goals", unit: "goles recibidos" },
    { id: "gol", label: "Anota gol", props: ["goal"], yesOnly: ["goal"], defense: "goals", unit: "goles recibidos" },
    { id: "ga", label: "Gol o asistencia", props: ["ga"], yesOnly: ["ga"], defense: "goals", unit: "goles recibidos" },
  ],
};

/** Las pestañas de una liga: las de fútbol son las mismas para todas. */
export function marketDefsFor(liga: string, kind: string) {
  return kind === "soccer" ? MARKET_DEFS.soccer : MARKET_DEFS[liga];
}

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
  /** Renglones de equipo o del partido: qué prop es ("Goles del equipo") */
  sub?: string;
  team: string;
  teamId: string;
  home: boolean;
  /** Lesión según ESPN ("Out", "Questionable (Ankle)") */
  injury?: string;
  /** Proyección ajustada por la alineación de hoy (lib/props/lineup.ts) */
  adjusted?: string;
  out: boolean;
  line: number;
  side: "over" | "under";
  /** true = solo existe el "Sí" (TD anytime): se muestra "Sí" en vez de "Over 0.5" */
  yesOnly: boolean;
  /** true = prop de sí/no (ambos anotan): se muestra "Sí" / "No" */
  yesNo?: boolean;
  odds?: number;
  /** Proyección del modelo (promedio con más peso a lo reciente) */
  projection: number;
  /** % final de que pegue este lado: 50 % modelo + 50 % casa sin margen (si hay momio; si no, solo el modelo) */
  prob: number;
  /** % del modelo solo (para recalcular con el momio que escribas tú) */
  modelProb: number;
  /** ⚠️ Edge de más de +12: sospechoso, revisar antes de apostar */
  review?: boolean;
  /** "¿Por qué?" (v0.5.2): 1 a 3 razones con los datos que usamos */
  why: string[];
  /** Cuántas de esas razones respaldan el lado (0 + edge positivo = "Edge sin razón clara: revisar") */
  whyStrong: number;
  /** % del modelo − % del momio sin margen, en puntos (solo con momio) */
  edge?: number;
  /** Momio a partir del cual hay edge de +3 */
  valeSi?: number;
  /** Veces que pasó la línea (en este lado) en sus últimos 5 */
  last5: { hits: number; of: number };
  /** Props del día (v0.5.2): acierto de este lado en sus últimos 10, en la temporada (hasta 20) y contra este rival */
  last10: { hits: number; of: number };
  season?: { hits: number; of: number };
  vsRival?: { hits: number; of: number };
  /** Rival de hoy (abreviatura) */
  rival?: string;
  /** Sus últimos 10 valores, del más reciente al más viejo (mini-gráfica) */
  values: number[];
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
function valeSiFor(model: number) {
  // Con la mezcla (v0.5.1) y un solo momio: edge = 0.5·modelo + 0.5·(i/margen) − i ≥ 3 pts
  // → i ≤ (0.5·modelo − 0.03) / (1 − 0.5/margen), donde i = % que paga el momio.
  const p = (MODEL_WEIGHT * model - VALE_SI_EDGE) / (1 - (1 - MODEL_WEIGHT) / ONE_SIDE_MARGIN);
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
    // Fútbol: un renglón por equipo (goles, corners, tarjetas, tiros del equipo).
    for (const id of def.team ?? []) {
      const prop = team.teamProps.find((p) => p.id === id);
      if (!prop) continue;
      const row = buildRow(def, prop, { id: `team-${team.id}-${id}`, name: team.name, tag: "", games: 0, props: [] }, team, rival, isHome, ranks);
      if (row) rows.push({ ...row, sub: prop.label });
    }
  }
  // Fútbol: props del partido (goles totales, ambos anotan…) con la historia de los dos equipos intercalada.
  for (const id of def.match ?? []) {
    const h = home.teamProps.find((p) => p.id === id), a = away.teamProps.find((p) => p.id === id);
    if (!h || !a) continue;
    const games: Prop["games"] = [], mult: number[] = [];
    const wh = venueWeights(h.games, true), wa = venueWeights(a.games, false);
    for (let i = 0; i < Math.max(h.games.length, a.games.length); i++) {
      if (h.games[i]) {
        games.push(h.games[i]);
        mult.push(wh[i]);
      }
      if (a.games[i]) {
        games.push(a.games[i]);
        mult.push(wa[i]);
      }
    }
    const prop: Prop = { ...h, id: `match-${id}`, games };
    const pl = { id: `match-${id}`, name: "Partido", tag: "", games: 0, props: [] };
    const row = buildRow(def, prop, pl, { ...home, abbr: "" }, null, true, null, h.venue ? mult : undefined);
    if (row) rows.push({ ...row, teamId: "match", sub: prop.label.replace(/ del partido$/, "") });
  }
  // Jugadores Out: al final, en gris y sin edge (no juegan hoy).
  return rows
    .map((r) => (r.out ? { ...r, edge: undefined } : r))
    .sort((a, b) => Number(a.out) - Number(b.out) || (b.edge ?? -999) - (a.edge ?? -999) || b.prob - a.prob);
}

function buildRow(
  def: MarketDef,
  prop: Prop,
  pl: TeamProps["players"][number],
  team: TeamProps,
  rival: TeamProps | null,
  isHome: boolean,
  ranks: DefenseRanks | null,
  mult?: number[],
): MarketRow | null {
  const values = prop.games.map((g) => g.value); // del más reciente al más viejo
  if (values.length < 3) return null;
  // Córners del equipo: los partidos en la misma condición (local/visita) pesan el doble.
  const w = mult ?? (prop.venue ? venueWeights(prop.games, isHome) : undefined);
  const pOver = (line: number) => overProbability(values, line, prop.kind, prop.minCv, w)!;
  const b = prop.book;

  // Opciones con momio: Over/Under principal (con margen quitado) y líneas alternas de Over.
  // fair = % de la casa contra el que se mide el edge; noVig = sin margen (para la mezcla).
  type Opt = { line: number; side: "over" | "under"; odds: number; fair: number; noVig: number };
  const opts: Opt[] = [];
  if (b?.line !== undefined && b.over !== undefined && b.under !== undefined) {
    const io = 1 / toDecimal(b.over), iu = 1 / toDecimal(b.under);
    opts.push({ line: b.line, side: "over", odds: b.over, fair: io / (io + iu), noVig: io / (io + iu) });
    opts.push({ line: b.line, side: "under", odds: b.under, fair: iu / (io + iu), noVig: iu / (io + iu) });
  }
  const yesOnly = def.id === "anyTD" || (def.yesOnly ?? []).some((id) => prop.id.endsWith(`-${id}`));
  const yesNo = prop.kind === "yesno" && !yesOnly;
  if (b && (yesOnly || !opts.length)) {
    // Solo hay "Over" (TD anytime o milestones): el % con margen (más exigente).
    for (const a of b.alts) {
      const implied = 1 / toDecimal(a.odds);
      opts.push({ line: a.line, side: "over", odds: a.odds, fair: implied, noVig: implied / ONE_SIDE_MARGIN });
    }
  }

  let pick: { line: number; side: "over" | "under"; odds?: number; prob: number; model: number; edge?: number };
  const scored = opts.map((o) => {
    const model = o.side === "over" ? pOver(o.line) : 1 - pOver(o.line);
    const prob = blendProb(model, o.noVig);
    return { ...o, model, prob, edge: prob - o.fair };
  });
  // La línea principal manda; para "Sí" (TD) la de 0.5.
  const main = yesOnly ? scored.filter((o) => o.line === 0.5) : scored.filter((o) => o.line === b?.line);
  const pool = main.length ? main : scored;
  if (pool.length) {
    const best = pool.sort((x, y) => y.edge - x.edge)[0];
    pick = { line: best.line, side: best.side, odds: best.odds, prob: best.prob, model: best.model, edge: best.edge };
  } else {
    // Sin momio: línea de la casa si ya la puso, si no la del modelo; el lado más probable.
    // Tiros de un jugador de fútbol: solo "Over" (un defensa con "Under 0.5 tiros" al 99 % no sirve de nada).
    const overOnly = def.overOnly && !pl.id.startsWith("team-") && !pl.id.startsWith("match-");
    const line = b?.line ?? (yesOnly || prop.kind === "yesno" ? 0.5 : Math.max(overOnly ? 0.5 : -Infinity, defaultLine(values)));
    const po = pOver(line);
    pick = po >= 0.5 || yesOnly || overOnly ? { line, side: "over", prob: po, model: po } : { line, side: "under", prob: 1 - po, model: 1 - po };
  }

  const hit = (v: number) => (pick.side === "over" ? v > pick.line : v < pick.line);
  const count = (xs: number[]) => ({ hits: xs.filter(hit).length, of: xs.length });
  const last = values.slice(0, 5);
  const hits = last.filter(hit).length;
  const d = def.defense && rival ? ranks?.stats[def.defense]?.[rival.id] : undefined;
  const injury = pl.injury;
  const why = propWhy({ ...pick, projection: projection(values), hits, of: last.length, rival: rival?.abbr, defense: d && ranks ? { ...d, teams: ranks.teams, unit: def.unit } : undefined, adjusted: pl.adjusted?.[prop.id.slice(pl.id.length + 1)], yes: yesOnly || prop.kind === "yesno" });
  return {
    key: `${def.id}-${pl.id}|${prop.id}`,
    market: def.id,
    marketLabel: def.label,
    playerId: pl.id,
    player: pl.name,
    team: team.abbr,
    teamId: team.id,
    home: isHome,
    injury,
    adjusted: pl.adjusted?.[prop.id.slice(pl.id.length + 1)],
    out: Boolean(injury && /^(out|injured reserve|suspen|inactive|no es el portero)/i.test(injury)),
    line: pick.line,
    side: pick.side,
    yesOnly,
    yesNo,
    odds: pick.odds,
    projection: Math.round(projection(values) * 10) / 10,
    prob: Math.round(pick.prob * 100),
    modelProb: Math.round(pick.model * 1000) / 10,
    edge: pick.edge !== undefined ? Math.round(pick.edge * 1000) / 10 : undefined,
    review: pick.edge !== undefined && pick.edge * 100 > MAX_SANE_EDGE,
    valeSi: valeSiFor(pick.model),
    last5: { hits, of: last.length },
    last10: { hits: values.filter(hit).length, of: values.length },
    season: prop.season?.length ? count(prop.season.map((x) => x.v)) : undefined,
    vsRival: rival && prop.season?.some((x) => x.opp === rival.abbr) ? count(prop.season.filter((x) => x.opp === rival.abbr).map((x) => x.v)) : undefined,
    rival: rival?.abbr || undefined,
    values,
    defense: d && ranks ? { rank: d.rank, teams: ranks.teams, perGame: d.perGame, unit: def.unit } : undefined,
    games: values.length,
    why: why.lines,
    whyStrong: why.strong,
  };
}

/**
 * "¿Por qué?" de un prop: plantillas con lo que ya calculamos (últimos 5, proyección,
 * defensa del rival, ajuste por bajas). Las más fuertes primero, máximo 3.
 */
function propWhy(x: {
  line: number;
  side: "over" | "under";
  projection: number;
  hits: number;
  of: number;
  rival?: string;
  defense?: { rank: number; perGame: number; teams: number; unit: string };
  adjusted?: string;
  yes: boolean;
}) {
  const r: { text: string; strong: boolean; w: number }[] = [];
  const what = x.yes ? "lo logró" : `pasó el ${x.side === "over" ? "Over" : "Under"} ${x.line}`;
  if (x.of >= 3) r.push({ text: `${what[0].toUpperCase()}${what.slice(1)} en ${x.hits} de sus últimos ${x.of}`, strong: x.hits / x.of >= 0.8, w: x.hits / x.of });
  if (!x.yes) {
    const gap = (x.projection - x.line) / Math.max(Math.abs(x.line), 1);
    const good = x.side === "over" ? gap >= 0.15 : gap <= -0.15;
    r.push({ text: `Proyecta ${Math.round(x.projection * 10) / 10} (línea ${x.line})`, strong: good, w: Math.abs(gap) * 3 });
  }
  if (x.defense && x.rival) {
    const { rank, teams, perGame, unit } = x.defense;
    const weak = rank > (teams * 2) / 3, tough = rank <= teams / 3;
    const good = x.side === "over" ? weak : tough;
    if (good || (x.side === "over" ? tough : weak))
      r.push({ text: `${x.rival} permite ${perGame} ${unit} por partido (${rank}º de ${teams}${weak ? ", de las peores" : ", de las mejores"})`, strong: good, w: good ? 1.5 : 0.5 });
  }
  // El ajuste por bajas respalda el Over si subió su carga, el Under si bajó.
  if (x.adjusted) {
    const helps = /\+\d/.test(x.adjusted) === (x.side === "over");
    r.push({ text: `🔄 ${x.adjusted}${helps ? "" : ` (va en contra del ${x.side === "over" ? "Over" : "Under"})`}`, strong: helps, w: helps ? 2 : 1 });
  }
  const top = r.sort((a, b) => Number(b.strong) - Number(a.strong) || b.w - a.w).slice(0, 3);
  return { lines: top.map((t) => t.text), strong: r.filter((t) => t.strong).length };
}

/** Las 5 mejores del partido por edge (con momio razonable y sin lesionados fuera). */
export function bestProps(all: MarketRow[], n = 5) {
  return all
    .filter((r) => r.edge !== undefined && r.odds !== undefined && Math.abs(r.odds) <= MAX_ABS_ODDS && !r.out && !r.review && r.games >= 5)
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
  if (liga === "soccer" && (a.teamId === "match" || b.teamId === "match")) return a.market === b.market ? 0.5 : 0.15;
  if (a.teamId !== b.teamId) return 0.08;
  if (liga === "nfl") {
    const pair = new Set([a.market, b.market]);
    if (pair.has("passYds") && (pair.has("rec") || pair.has("recYds") || pair.has("anyTD"))) return 0.45;
    if (pair.has("anyTD")) return 0.25;
  }
  if (liga === "nba" && a.market === "pts" && b.market === "pts") return -0.05;
  if (liga === "soccer") {
    // El partido (goles totales, corners totales) sube junto con lo del mismo rubro de cada equipo.
    if (a.market === b.market) return 0.4;
    // Ataque del mismo equipo: tiros, tiros a puerta y goles van de la mano.
    const attack = new Set(["goles", "tiros", "sot", "gol", "ga"]);
    if (attack.has(a.market) && attack.has(b.market)) return 0.3;
  }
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
    (r) => r.edge !== undefined && r.edge >= EDGE_MIN_SGP && r.prob >= PROB_MIN_SGP && r.odds !== undefined && Math.abs(r.odds) <= MAX_ABS_ODDS && !r.out && !r.review && r.games >= 5,
  );
  const build = (side: "over" | "under") => {
    const legs: MarketRow[] = [];
    for (const r of ok.filter((x) => x.side === side).sort((a, b) => b.edge! - a.edge!)) {
      if (legs.length >= MAX_LEGS) break;
      if (legs.some((l) => l.playerId === r.playerId)) continue;
      // Fútbol: máximo 1 pierna del partido por rubro (Under 4.5 goles y Under 2.5 del 1er tiempo dicen casi lo mismo).
      if (r.teamId === "match" && legs.some((l) => l.teamId === "match" && l.market === r.market)) continue;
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
