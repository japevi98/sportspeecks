// Matemática de los props. Funciones puras: las usa la página en el navegador
// (cuando mueves la línea) y el servidor.

/** Ligas que ya tienen página de props (las demás vienen después). */
export const PROPS_LEAGUES = ["nfl"];

export type PropKind = "count" | "yards";

/** Un partido de la historia de un prop (el valor que hizo ese día). */
export type PropGame = { eventId: string; date: string; opp: string; home: boolean; value: number };

export type Prop = {
  id: string;
  label: string;
  /** "count" = cosas que se cuentan (TDs, recepciones); "yards" = yardas o puntos */
  kind: PropKind;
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

/**
 * Probabilidad estimada (0–1) de que pase la línea (over).
 * - Cosas que se cuentan: distribución de Poisson con el promedio.
 * - Yardas/puntos: curva normal con promedio y desviación (con un mínimo, para
 *   que 3 partidos parecidos no den 99 %).
 * Los partidos recientes pesan un poco más.
 */
export function overProbability(values: number[], line: number, kind: PropKind) {
  if (!values.length) return null;
  // Pesos: el más reciente vale 1, el siguiente 0.93, 0.86...
  const w = values.map((_, i) => Math.pow(0.93, i));
  const sw = w.reduce((s, x) => s + x, 0);
  const avg = values.reduce((s, x, i) => s + x * w[i], 0) / sw;
  if (kind === "count") return 1 - poissonCdf(Math.max(avg, 0.01), Math.floor(line));
  const variance = values.reduce((s, x, i) => s + w[i] * (x - avg) ** 2, 0) / sw;
  const sd = Math.max(Math.sqrt(variance), 0.35 * Math.abs(avg), 5);
  return 1 - normalCdf((line - avg) / sd);
}
