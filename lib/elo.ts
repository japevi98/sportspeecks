// Modelo para selecciones: Elo + Poisson.
// Funciones puras (no descargan nada), igual que lib/model.ts.

// ── Elo ───────────────────────────────────────────────
// Cada selección tiene un "rating". Después de cada partido, el que gana le
// quita puntos al que pierde. Cuantos más puntos quita depende de:
//   - lo inesperado del resultado (ganarle a uno mucho mejor da más puntos),
//   - la importancia del torneo (K: Mundial 60 … amistoso 20),
//   - la diferencia de goles.
// Es el mismo método que usa eloratings.net.

export const START_ELO = 1500;
/** Puntos extra de Elo por jugar en casa (si el partido no es en cancha neutral). */
export const HOME_ELO = 100;

export function kFactor(tournament: string) {
  if (tournament === "FIFA World Cup") return 60;
  if (/qualification/i.test(tournament)) return 40;
  if (/UEFA Euro|Copa América|African Cup of Nations|AFC Asian Cup|Gold Cup|Confederations Cup/.test(tournament)) return 50;
  if (/Nations League/.test(tournament)) return 40;
  if (tournament === "Friendly") return 20;
  return 30;
}

/** Resultado esperado (0–1) del local, según la diferencia de Elo. */
export function expectedScore(eloDiff: number) {
  return 1 / (10 ** (-eloDiff / 400) + 1);
}

/** Cuántos puntos de Elo gana el local (negativo = pierde). */
export function eloChange(eloDiff: number, homeGoals: number, awayGoals: number, tournament: string) {
  const result = homeGoals > awayGoals ? 1 : homeGoals === awayGoals ? 0.5 : 0;
  const gd = Math.abs(homeGoals - awayGoals);
  const goalMult = gd <= 1 ? 1 : gd === 2 ? 1.5 : (11 + gd) / 8;
  return kFactor(tournament) * goalMult * (result - expectedScore(eloDiff));
}

// ── De Elo a goles (Poisson) ──────────────────────────
// Goles esperados de cada lado = BASE × e^(±SLOPE × diferencia/400).
// BASE y SLOPE los ajusté con ~17,000 partidos oficiales de 2000 a 2025
// (los valores que mejor predijeron los marcadores reales).
const BASE_GOALS = 1.2;
const SLOPE = 0.8;
const MAX_GOALS = 10;

export type MatchPrediction = {
  home: number; // probabilidades 0–1
  draw: number;
  away: number;
  xgHome: number;
  xgAway: number;
  over25: number;
  btts: number; // ambos anotan
  /** Los 5 marcadores más probables */
  topScores: { home: number; away: number; p: number }[];
};

function pmf(lambda: number, k: number) {
  let p = Math.exp(-lambda);
  for (let i = 1; i <= k; i++) p *= lambda / i;
  return p;
}

export function predictFromElo(eloDiff: number): MatchPrediction {
  const xgHome = BASE_GOALS * Math.exp((SLOPE * eloDiff) / 400);
  const xgAway = BASE_GOALS * Math.exp((-SLOPE * eloDiff) / 400);
  return predictFromGoals(xgHome, xgAway);
}

/**
 * Con los goles esperados de cada lado, Poisson da la probabilidad de cada marcador.
 * `rho` (Dixon-Coles) corrige los marcadores bajos: Poisson solo se queda corto
 * con los 0-0 y 1-1 y se pasa con los 1-0 y 0-1. Con rho = 0 no cambia nada.
 */
export function predictFromGoals(xgHome: number, xgAway: number, rho = 0): MatchPrediction {
  let home = 0, draw = 0, away = 0, under = 0, noBtts = 0, total = 0;
  const scores: { home: number; away: number; p: number }[] = [];
  for (let i = 0; i <= MAX_GOALS; i++) {
    for (let j = 0; j <= MAX_GOALS; j++) {
      let p = pmf(xgHome, i) * pmf(xgAway, j);
      if (i === 0 && j === 0) p *= 1 - xgHome * xgAway * rho;
      else if (i === 0 && j === 1) p *= 1 + xgHome * rho;
      else if (i === 1 && j === 0) p *= 1 + xgAway * rho;
      else if (i === 1 && j === 1) p *= 1 - rho;
      total += p;
      if (i > j) home += p;
      else if (i === j) draw += p;
      else away += p;
      if (i + j <= 2) under += p;
      if (i === 0 || j === 0) noBtts += p;
      scores.push({ home: i, away: j, p });
    }
  }
  scores.sort((a, b) => b.p - a.p);
  return {
    home: home / total,
    draw: draw / total,
    away: away / total,
    xgHome,
    xgAway,
    over25: 1 - under / total,
    btts: 1 - noBtts / total,
    topScores: scores.slice(0, 5).map((s) => ({ ...s, p: s.p / total })),
  };
}
