// Los "modelos" que convierten estadísticas de la tabla en probabilidades.
// Son funciones puras: reciben números y regresan números (no descargan nada).

// ── Fútbol: modelo Poisson ─────────────────────────────
//
// Idea: cada equipo tiene una "fuerza de ataque" (cuántos goles mete comparado
// con el promedio de la liga) y una "fuerza de defensa" (cuántos recibe).
// Con eso estimamos cuántos goles esperamos de cada lado (λ, "lambda") y la
// distribución de Poisson nos da la probabilidad de cada marcador: 0-0, 1-0, 2-1...
// Sumando los marcadores sale la probabilidad de Local / Empate / Visita.

export type TeamGoals = { gp: number; gf: number; ga: number };

/** Partidos "imaginarios" de promedio que sumamos a cada equipo para que, a
 * inicio de temporada, 3 partidos buenos no lo vuelvan invencible. */
const SHRINK_GAMES = 4;
/** Ventaja de jugar en casa (más goles de local, menos de visita). */
const HOME_BOOST = 1.12;
const AWAY_PENALTY = 0.9;
const MAX_GOALS = 10;

export type SoccerPrediction = {
  home: number; // probabilidad 0–1
  draw: number;
  away: number;
  xgHome: number; // goles esperados
  xgAway: number;
  over25: number; // probabilidad de más de 2.5 goles
};

export function leagueGoalAverage(teams: TeamGoals[]) {
  const gp = teams.reduce((s, t) => s + t.gp, 0);
  const gf = teams.reduce((s, t) => s + t.gf, 0);
  return gp > 0 ? gf / gp : 1.35; // 1.35 goles por equipo por partido es un promedio típico
}

function strength(goals: number, gp: number, avg: number) {
  // (goles + avg × partidos imaginarios) / (partidos + partidos imaginarios) / avg
  return (goals + avg * SHRINK_GAMES) / (gp + SHRINK_GAMES) / avg;
}

function poissonPmf(lambda: number, k: number) {
  let p = Math.exp(-lambda);
  for (let i = 1; i <= k; i++) p *= lambda / i;
  return p;
}

export function predictSoccer(home: TeamGoals | undefined, away: TeamGoals | undefined, avg: number): SoccerPrediction {
  const h = home ?? { gp: 0, gf: 0, ga: 0 };
  const a = away ?? { gp: 0, gf: 0, ga: 0 };
  const xgHome = avg * strength(h.gf, h.gp, avg) * strength(a.ga, a.gp, avg) * HOME_BOOST;
  const xgAway = avg * strength(a.gf, a.gp, avg) * strength(h.ga, h.gp, avg) * AWAY_PENALTY;

  let pH = 0, pD = 0, pA = 0, under = 0;
  for (let i = 0; i <= MAX_GOALS; i++) {
    for (let j = 0; j <= MAX_GOALS; j++) {
      const p = poissonPmf(xgHome, i) * poissonPmf(xgAway, j);
      if (i > j) pH += p;
      else if (i === j) pD += p;
      else pA += p;
      if (i + j <= 2) under += p;
    }
  }
  const total = pH + pD + pA;
  return { home: pH / total, draw: pD / total, away: pA / total, xgHome, xgAway, over25: 1 - under / total };
}

// ── NBA / NHL / NFL: Pitágoras + log5 ──────────────────
//
// 1) "Expectativa pitagórica": con los puntos a favor y en contra estimamos
//    qué tan bueno es un equipo de verdad (mejor que solo ver ganados/perdidos).
// 2) "log5": compara a los dos equipos y da la probabilidad de que gane uno.
// 3) Le sumamos una pequeña ventaja al local.

export type TeamPoints = { gp: number; pf: number; pa: number };

const US_PARAMS = {
  // exponente pitagórico típico, partidos imaginarios de .500, ventaja de local (en log-odds)
  "basketball/nba": { exp: 14, shrink: 6, home: 0.25 },
  "hockey/nhl": { exp: 2.05, shrink: 6, home: 0.15 },
  "football/nfl": { exp: 2.37, shrink: 3, home: 0.2 },
} as const;

function pythag(t: TeamPoints | undefined, exp: number, shrink: number) {
  if (!t || t.gp === 0 || t.pf + t.pa === 0) return 0.5;
  const raw = t.pf ** exp / (t.pf ** exp + t.pa ** exp);
  return (raw * t.gp + 0.5 * shrink) / (t.gp + shrink);
}

/** Probabilidad (0–1) de que gane el local. */
export function predictUs(espnPath: string, home: TeamPoints | undefined, away: TeamPoints | undefined) {
  const prm = US_PARAMS[espnPath as keyof typeof US_PARAMS] ?? { exp: 2, shrink: 5, home: 0.15 };
  const ph = pythag(home, prm.exp, prm.shrink);
  const pa = pythag(away, prm.exp, prm.shrink);
  const log5 = (ph - ph * pa) / (ph + pa - 2 * ph * pa);
  const logit = Math.log(log5 / (1 - log5)) + prm.home;
  return 1 / (1 + Math.exp(-logit));
}

/** Redondea porcentajes para que siempre sumen exactamente 100. */
export function toPercents(probs: number[]): number[] {
  const raw = probs.map((p) => p * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((s, x) => s + x, 0);
  const order = raw.map((r, i) => [r - floors[i], i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    floors[i]++;
    left--;
  }
  return floors;
}
