// Matemática de los props. Funciones puras: las usa la página en el navegador
// (cuando mueves la línea) y el servidor.

/** Ligas que ya tienen página de props (las demás vienen después). */
export const PROPS_LEAGUES = ["nfl", "nba", "nhl", "pl", "ll", "bl", "sa", "l1", "ucl", "uel", "uecl", "mx", "mls"];

/**
 * "count" = cosas que se cuentan (TDs, rebotes, asistencias).
 * "yards" = cantidades grandes que varían mucho (yardas, puntos).
 * "yesno" = pasó o no pasó (doble-doble): el valor es 1 o 0.
 */
export type PropKind = "count" | "yards" | "yesno";

/** Un partido de la historia de un prop (el valor que hizo ese día). */
export type PropGame = { eventId: string; date: string; opp: string; home: boolean; value: number };

export type Prop = {
  id: string;
  label: string;
  kind: PropKind;
  /** Cuánto mueven la línea los botones − y + (si no, 1 para "count" y 5 para "yards") */
  step?: number;
  /** Desviación mínima como fracción del promedio (si no, 0.35). Más chica = curva más angosta. */
  minCv?: number;
  /** true = los partidos en la misma condición (local/visita) que hoy pesan el doble (córners) */
  venue?: boolean;
  /** Últimos partidos, del más reciente al más viejo */
  games: PropGame[];
  /** Temporada actual (hasta 20 partidos): valor y rival, para los aciertos de "Props del día" */
  season?: { v: number; opp: string }[];
  /** Momios de DraftKings (vía ESPN), si ya salieron para este partido */
  book?: BookLine;
};

/** Momios de un prop en la casa. Los momios son americanos (-120, +150). */
export type BookLine = {
  /** Línea principal y sus momios Over/Under */
  line?: number;
  over?: number;
  under?: number;
  /** Líneas alternativas de Over ("20+" = Over 19.5) */
  alts: { line: number; odds: number }[];
};

// ── Calibración (v0.5.1, punto 4) ──────────────────────
// Igual que en el 1X2: el % final de un prop = 50 % modelo + 50 % lo que dice la
// casa SIN su margen. Con Over y Under de la misma línea se quita el margen
// exacto; si solo hay un lado (TD, líneas alternas, el momio que escribes tú)
// se divide entre ONE_SIDE_MARGIN (≈ el margen típico de un lado en props).

export const MODEL_WEIGHT = 0.5;
export const ONE_SIDE_MARGIN = 1.045;
/** Edge de más de +12 puntos = sospechoso: "⚠️ revisar", fuera de Mejores props y del SGP. */
export const MAX_SANE_EDGE = 12;

/** % sin margen (0–1) de un lado de la casa. `other` = momio del lado contrario, si lo hay. */
export function noVigProb(odds: number, other?: number) {
  const p = 1 / toDecimal(odds);
  if (other === undefined) return p / ONE_SIDE_MARGIN;
  const q = 1 / toDecimal(other);
  return p / (p + q);
}

/** % final: mezcla del modelo con la casa sin margen (0–1). */
export function blendProb(model: number, noVig: number) {
  return MODEL_WEIGHT * model + (1 - MODEL_WEIGHT) * noVig;
}

/** Momio del lado contrario de la misma línea (para quitar el margen exacto), si lo hay. */
export function otherSide(book: BookLine | undefined, line: number, side: "over" | "under") {
  if (!book || book.line !== line) return undefined;
  return side === "over" ? book.under : book.over;
}

/** Una apuesta concreta de la casa con lo que opina el modelo. */
export type BookPick = { side: "over" | "under"; line: number; odds: number; prob: number; ev: number; value: boolean };

const toDecimal = (a: number) => (a > 0 ? 1 + a / 100 : 1 + 100 / Math.abs(a));

/**
 * Con momios: de todas las opciones de la casa (Over/Under principal y las
 * líneas alternativas de Over), las que el modelo ve con ≥ 55 %, y de esas la
 * de mejor EV. "value" = EV ≥ 5 % sin alejarse más de 12 puntos de la casa.
 */
export function bestBookPick(values: number[], kind: PropKind, book: BookLine, minCv = 0.35, mult?: number[]): BookPick | null {
  if (values.length < 3) return null;
  const options: Omit<BookPick, "prob" | "ev" | "value">[] = [];
  if (book.line !== undefined && book.over !== undefined) options.push({ side: "over", line: book.line, odds: book.over });
  if (book.line !== undefined && book.under !== undefined) options.push({ side: "under", line: book.line, odds: book.under });
  for (const a of book.alts) if (a.line !== book.line) options.push({ side: "over", line: a.line, odds: a.odds });
  // Solo momios entre -250 y +250: en los extremos el modelo es poco fiable
  // (con 10 partidos no sabe bien qué tan raro es un 5 % o un 95 %) y un -700 paga casi nada.
  const scored = options.filter((o) => Math.abs(o.odds) <= 250).map((o) => {
    const pOver = overProbability(values, o.line, kind, minCv, mult)!;
    const model = o.side === "over" ? pOver : 1 - pOver;
    const prob = blendProb(model, noVigProb(o.odds, otherSide(book, o.line, o.side)));
    const dec = toDecimal(o.odds);
    const ev = prob * dec - 1;
    return { ...o, prob: Math.round(prob * 100), ev, value: ev >= 0.05 && ev * 100 <= MAX_SANE_EDGE && Math.abs(prob - 1 / dec) <= 0.12 };
  });
  const safe = scored.filter((o) => o.prob >= 55);
  const pool = safe.filter((o) => Math.abs(o.prob / 100 - 1 / toDecimal(o.odds)) <= 0.12);
  return (pool.length ? pool : safe).sort((a, b) => b.ev - a.ev)[0] ?? null;
}

/** Momio que la casa da para esa línea y lado, si lo hay. */
export function bookOdds(book: BookLine | undefined, line: number, side: "over" | "under") {
  if (!book) return undefined;
  if (book.line === line) return side === "over" ? book.over : book.under;
  return side === "over" ? book.alts.find((a) => a.line === line)?.odds : undefined;
}

/**
 * Córners: los partidos en la misma condición que hoy (local si hoy juega de
 * local, visita si de visita) pesan el doble. Es una mezcla del promedio
 * local/visita con el general: con solo ~5 partidos de cada lado, usar nada
 * más esos sería muy ruidoso.
 */
export function venueWeights(games: PropGame[], isHome: boolean) {
  return games.map((g) => (g.home === isHome ? 2 : 1));
}

export function mean(xs: number[]) {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
}

export function median(xs: number[]) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Línea inicial: la mediana redondeada a .5 (así nunca hay "push"). */
export function defaultLine(values: number[]) {
  return Math.floor(median(values)) + 0.5;
}

/**
 * Binomial negativa: como Poisson pero con más varianza (los jugadores tienen
 * noches muy buenas y muy malas). Var = μ + μ²/r: entre más chico r, más varianza.
 */
function negBinCdf(mu: number, r: number, k: number) {
  if (!Number.isFinite(r)) return poissonCdf(mu, k);
  const q = mu / (r + mu);
  let p = Math.pow(1 - q, r), sum = p;
  for (let i = 1; i <= k; i++) {
    p *= ((i - 1 + r) / i) * q;
    sum += p;
  }
  return Math.min(1, sum);
}

/** r máximo: aunque los últimos partidos se vean parejos, siempre dejamos algo de varianza extra. */
const NB_MAX_R = 8;

function poissonCdf(lambda: number, k: number) {
  let p = Math.exp(-lambda), sum = p;
  for (let i = 1; i <= k; i++) {
    p *= lambda / i;
    sum += p;
  }
  return sum;
}

function normalCdf(z: number) {
  // Aproximación de Abramowitz-Stegun (error < 0.0001), suficiente aquí.
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/** % mínimo para que el modelo sugiera Over o Under en un prop. */
export const PROP_PICK_MIN = 0.65;

export type PropPick = {
  /** Línea donde el modelo ve 50/50 (la "justa") */
  fair: number;
  /** Línea más alta donde el Over llega a ≥ 65 % (si hay) */
  over?: { line: number; prob: number };
  /** Línea más baja donde el Under llega a ≥ 65 % (si hay) */
  under?: { line: number; prob: number };
  /** Solo sí/no: % de que pase */
  yes?: number;
};

/**
 * El pick del modelo en un prop. No tenemos la línea de la casa (no hay fuente
 * gratis de momios de props), así que damos: la línea justa y hasta dónde el
 * Over o el Under siguen siendo ≥ 65 %. Con eso comparas contra tu casa.
 */
export function modelLines(values: number[], kind: PropKind, minCv = 0.35, mult?: number[]): PropPick | null {
  if (values.length < 3) return null; // con menos de 3 partidos no opinamos
  if (kind === "yesno") return { fair: 0.5, yes: Math.round(overProbability(values, 0.5, kind, minCv, mult)! * 100) };
  const top = Math.ceil(Math.max(...values) * 1.5) + 1;
  let fair = 0.5, bestGap = Infinity;
  let over: PropPick["over"], under: PropPick["under"];
  for (let l = 0.5; l <= top; l += 1) {
    const p = overProbability(values, l, kind, minCv, mult)!;
    if (Math.abs(p - 0.5) < bestGap) { bestGap = Math.abs(p - 0.5); fair = l; }
    if (p >= PROP_PICK_MIN) over = { line: l, prob: Math.round(p * 100) };
    if (!under && 1 - p >= PROP_PICK_MIN) under = { line: l, prob: Math.round((1 - p) * 100) };
  }
  return { fair, over, under };
}

/**
 * Probabilidad estimada (0–1) de que pase la línea (over).
 * - Cosas que se cuentan: binomial negativa (Poisson con más varianza, v0.5.1),
 *   con la varianza que tuvo el jugador y nunca menos que r = 8.
 * - Yardas/puntos: curva normal con promedio y desviación (con un mínimo, para
 *   que 3 partidos parecidos no den 99 %).
 * - Sí/no: cuántas veces pasó, con un empujoncito hacia 50 % si hay pocos partidos.
 * Los partidos recientes pesan un poco más.
 */
export function overProbability(values: number[], line: number, kind: PropKind, minCv = 0.35, mult?: number[]) {
  if (!values.length) return null;
  // Pesos: el más reciente vale 1, el siguiente 0.93, 0.86... (× mult, si lo hay)
  const w = values.map((_, i) => Math.pow(0.93, i) * (mult?.[i] ?? 1));
  const sw = w.reduce((s, x) => s + x, 0);
  if (kind === "yesno") return (values.reduce((s, x, i) => s + (x > line ? w[i] : 0), 0) + 0.5) / (sw + 1);
  const avg = values.reduce((s, x, i) => s + x * w[i], 0) / sw;
  const variance = values.reduce((s, x, i) => s + w[i] * (x - avg) ** 2, 0) / sw;
  if (kind === "count") {
    const mu = Math.max(avg, 0.01);
    const r = Math.min(NB_MAX_R, variance > mu ? (mu * mu) / (variance - mu) : Infinity);
    return 1 - negBinCdf(mu, r, Math.floor(line));
  }
  const sd = Math.max(Math.sqrt(variance), minCv * Math.abs(avg), 5);
  return 1 - normalCdf((line - avg) / sd);
}
