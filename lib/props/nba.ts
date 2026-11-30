import "server-only";
import type { RoleDef, SportConfig, Stats, TeamPropDef, TeamSide } from "./espn";

// Props de la NBA: qué números sacar del boxscore de ESPN para cada prop.
// El motor que descarga y arma todo está en lib/props/espn.ts.
// Nota: ESPN da los puntos por cuarto del EQUIPO, pero no de cada jugador,
// así que las mitades solo están para equipos.

const v = (s: Stats, k: string) => s[k] ?? 0;
/** Puntos de los cuartos indicados (0 = 1er cuarto). Sin tiempo extra. */
const q = (t: TeamSide, ...idx: number[]) => idx.reduce((sum, i) => sum + (t.periods[i] ?? 0), 0);

/** Doble-doble: 10 o más en al menos dos de puntos, rebotes, asistencias, robos y bloqueos. */
const doubleDouble = (s: Stats) => (["points", "rebounds", "assists", "steals", "blocks"].filter((k) => v(s, k) >= 10).length >= 2 ? 1 : 0);

// Los puntos de un equipo varían ~10 %, no 35 % como las yardas: curva más angosta.
const TEAM = { kind: "yards" as const, step: 2, minCv: 0.08 };
const HALF = { kind: "yards" as const, step: 1, minCv: 0.1 };

const TEAM_PROPS: TeamPropDef[] = [
  { id: "points", label: "Puntos del equipo", ...TEAM, get: (m) => m.stats.points },
  { id: "total", label: "Puntos totales del partido", ...TEAM, get: (m, o) => m.stats.points + o.stats.points },
  { id: "h1", label: "Puntos 1ra mitad", ...HALF, get: (m) => q(m, 0, 1) },
  { id: "h2", label: "Puntos 2da mitad (sin tiempo extra)", ...HALF, get: (m) => q(m, 2, 3) },
  { id: "h1total", label: "Total 1ra mitad (los dos equipos)", ...HALF, get: (m, o) => q(m, 0, 1) + q(o, 0, 1) },
  { id: "q1", label: "Puntos 1er cuarto", ...HALF, minCv: 0.15, get: (m) => q(m, 0) },
  { id: "reb", label: "Rebotes del equipo", kind: "count", get: (m) => v(m.stats, "totalRebounds") },
  { id: "ast", label: "Asistencias del equipo", kind: "count", get: (m) => v(m.stats, "assists") },
  { id: "threes", label: "Triples anotados", kind: "count", get: (m) => v(m.stats, "threePointFieldGoalsMade") },
  { id: "pointsAllowed", label: "Puntos permitidos", ...TEAM, get: (_m, o) => o.stats.points },
];

const PTS = { kind: "yards" as const, step: 1, minCv: 0.25 };

const ROLES: RoleDef[] = [
  {
    role: "Jugador",
    test: (avg) => avg("minutes") >= 12, // solo los que juegan minutos de verdad
    props: [
      { id: "pts", label: "Puntos", ...PTS, get: (s) => v(s, "points") },
      { id: "reb", label: "Rebotes", kind: "count", get: (s) => v(s, "rebounds") },
      { id: "ast", label: "Asistencias", kind: "count", get: (s) => v(s, "assists") },
      { id: "threes", label: "Triples", kind: "count", get: (s) => v(s, "threePointFieldGoalsMade") },
      { id: "stl", label: "Robos", kind: "count", get: (s) => v(s, "steals") },
      { id: "blk", label: "Bloqueos", kind: "count", get: (s) => v(s, "blocks") },
      { id: "pra", label: "Pts + Reb + Ast", ...PTS, get: (s) => v(s, "points") + v(s, "rebounds") + v(s, "assists") },
      { id: "pr", label: "Pts + Reb", ...PTS, get: (s) => v(s, "points") + v(s, "rebounds") },
      { id: "pa", label: "Pts + Ast", ...PTS, get: (s) => v(s, "points") + v(s, "assists") },
      { id: "ra", label: "Reb + Ast", kind: "count", get: (s) => v(s, "rebounds") + v(s, "assists") },
      { id: "dd", label: "Doble-doble", kind: "yesno", get: doubleDouble },
    ],
  },
];

export const NBA: SportConfig = {
  path: "basketball/nba",
  teamProps: TEAM_PROPS,
  roles: ROLES,
  tag: (_roles, avg, pos) => [pos, `${Math.round(avg("minutes"))} min`, `${avg("points").toFixed(1)} pts`].filter(Boolean).join(" · "),
  rank: (_roles, avg) => avg("points"),
};
