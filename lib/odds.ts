// Matemática de apuestas. Funciones puras: las usan el servidor y la
// calculadora en el navegador.

/**
 * Convierte lo que escribes a cuota decimal.
 *  - Americana: "+200" → 3.00, "-150" → 1.667 (si empieza con + o -, o si es ≥ 100)
 *  - Decimal:   "1.85" → 1.85 (también acepta coma: "1,85")
 * Regresa null si no se entiende.
 */
export function parseOdds(input: string): number | null {
  const t = input.trim().replace(",", ".");
  if (!/^[+-]?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  if (t.startsWith("+") || t.startsWith("-") || Math.abs(n) >= 100) {
    if (Math.abs(n) < 100) return null; // americana válida: +100 o más, -100 o menos
    return n > 0 ? 1 + n / 100 : 1 + 100 / Math.abs(n);
  }
  return n > 1 ? n : null;
}

/** Cuota decimal → americana, solo para mostrarla. */
export function toAmerican(decimal: number) {
  return decimal >= 2 ? `+${Math.round((decimal - 1) * 100)}` : `${Math.round(-100 / (decimal - 1))}`;
}

/** Probabilidad implícita de la cuota (0–1). Incluye el margen de la casa. */
export function impliedProbability(decimal: number) {
  return 1 / decimal;
}

/**
 * Valor esperado por cada $1 apostado.
 * EV = prob × cuota − 1. Positivo = a la larga ganas; negativo = pierdes.
 */
export function expectedValue(prob: number, decimal: number) {
  return prob * decimal - 1;
}

/**
 * Criterio de Kelly: qué fracción de tu banca apostar.
 * Kelly = (prob × cuota − 1) / (cuota − 1). Si sale negativo, no se apuesta.
 */
export function kellyFraction(prob: number, decimal: number) {
  return Math.max(0, (prob * decimal - 1) / (decimal - 1));
}

/** Usamos ¼ de Kelly: crece más lento pero aguanta mucho mejor las rachas malas. */
export const KELLY_FRACTION = 0.25;

/** Ganancia de una apuesta ya resuelta. */
export function profitOf(status: string, stake: number, decimal: number) {
  if (status === "ganada") return stake * (decimal - 1);
  if (status === "perdida") return -stake;
  return 0; // pendiente o nula
}
