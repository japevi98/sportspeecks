// Matemática de los props. Funciones puras: las usa la página en el navegador
// (cuando mueves la línea) y el servidor.

/** Ligas que ya tienen página de props (las demás vienen después). */
export const PROPS_LEAGUES = ["nfl", "nba", "nhl", "pl", "ll", "bl", "sa", "ucl", "mx", "mls"];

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
  /** Últimos partidos, del más reciente al más viejo */
  games: PropGame[];
};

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
export function modelLines(values: number[], kind: PropKind, minCv = 0.35): PropPick | null {
  if (values.length < 3) return null; // con menos de 3 partidos no opinamos
  if (kind === "yesno") return { fair: 0.5, yes: Math.round((overProbability(values, 0.5, kind)! ) * 100) };
  const top = Math.ceil(Math.max(...values) * 1.5) + 1;
  let fair = 0.5, bestGap = Infinity;
  let over: PropPick["over"], under: PropPick["under"];
  for (let l = 0.5; l <= top; l += 1) {
    const p = overProbability(values, l, kind, minCv)!;
    if (Math.abs(p - 0.5) < bestGap) { bestGap = Math.abs(p - 0.5); fair = l; }
    if (p >= PROP_PICK_MIN) over = { line: l, prob: Math.round(p * 100) };
    if (!under && 1 - p >= PROP_PICK_MIN) under = { line: l, prob: Math.round((1 - p) * 100) };
  }
  return { fair, over, under };
}

/**
 * Probabilidad estimada (0–1) de que pase la línea (over).
 * - Cosas que se cuentan: distribución de Poisson con el promedio.
 * - Yardas/puntos: curva normal con promedio y desviación (con un mínimo, para
 *   que 3 partidos parecidos no den 99 %).
 * - Sí/no: cuántas veces pasó, con un empujoncito hacia 50 % si hay pocos partidos.
 * Los partidos recientes pesan un poco más.
 */
export function overProbability(values: number[], line: number, kind: PropKind, minCv = 0.35) {
  if (!values.length) return null;
  // Pesos: el más reciente vale 1, el siguiente 0.93, 0.86...
  const w = values.map((_, i) => Math.pow(0.93, i));
  const sw = w.reduce((s, x) => s + x, 0);
  if (kind === "yesno") return (values.reduce((s, x, i) => s + (x > line ? w[i] : 0), 0) + 0.5) / (sw + 1);
  const avg = values.reduce((s, x, i) => s + x * w[i], 0) / sw;
  if (kind === "count") return 1 - poissonCdf(Math.max(avg, 0.01), Math.floor(line));
  const variance = values.reduce((s, x, i) => s + w[i] * (x - avg) ** 2, 0) / sw;
  const sd = Math.max(Math.sqrt(variance), minCv * Math.abs(avg), 5);
  return 1 - normalCdf((line - avg) / sd);
}
