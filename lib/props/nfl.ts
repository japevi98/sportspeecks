import "server-only";
import { mean } from "./stats";
import type { RoleDef, SportConfig, Stats, TeamPropDef, TeamSide } from "./espn";

// Props de la NFL: qué números sacar del boxscore de ESPN para cada prop.
// El motor que descarga y arma todo está en lib/props/espn.ts.

const sum = (s: Stats, ...keys: string[]) => keys.reduce((t, k) => t + (s[k] ?? 0), 0);

/** Touchdowns del equipo: los suma de sus jugadores (terrestres, recepción, regresos, defensa). */
const teamTds = (me: TeamSide) =>
  me.players.reduce(
    (t, p) => t + sum(p.s, "rushing.rushingTouchdowns", "receiving.receivingTouchdowns", "interceptions.interceptionTouchdowns", "kickReturns.kickReturnTouchdowns", "puntReturns.puntReturnTouchdowns"),
    0,
  );

/** Props de equipo: lo que hizo y lo que le hicieron (permitido). */
const TEAM_PROPS: TeamPropDef[] = [
  { id: "points", label: "Puntos del equipo", kind: "yards", get: (m) => m.stats.points },
  { id: "total", label: "Puntos totales del partido", kind: "yards", get: (m, o) => m.stats.points + o.stats.points },
  { id: "tds", label: "Touchdowns", kind: "count", get: (m) => teamTds(m) },
  { id: "yards", label: "Yardas totales", kind: "yards", get: (m) => m.stats.totalYards ?? 0 },
  { id: "passYds", label: "Yardas aéreas", kind: "yards", get: (m) => m.stats.netPassingYards ?? 0 },
  { id: "rushYds", label: "Yardas terrestres", kind: "yards", get: (m) => m.stats.rushingYards ?? 0 },
  { id: "intThrown", label: "Intercepciones lanzadas", kind: "count", get: (m) => m.stats.interceptions ?? 0 },
  { id: "sacksTaken", label: "Sacks recibidos", kind: "count", get: (m) => m.stats.sacksYardsLost ?? 0 },
  { id: "sacksMade", label: "Sacks hechos (defensa)", kind: "count", get: (_m, o) => o.stats.sacksYardsLost ?? 0 },
  { id: "intsMade", label: "Intercepciones hechas (defensa)", kind: "count", get: (_m, o) => o.stats.interceptions ?? 0 },
  { id: "yardsAllowed", label: "Yardas permitidas", kind: "yards", get: (_m, o) => o.stats.totalYards ?? 0 },
  { id: "pointsAllowed", label: "Puntos permitidos", kind: "yards", get: (_m, o) => o.stats.points },
];

/** Props de jugador según su rol. */
const ROLES: RoleDef[] = [
  {
    role: "QB",
    test: (avg) => avg("passing.passingAttempts") >= 15,
    props: [
      { id: "passYds", label: "Yardas de pase", kind: "yards", get: (s) => s["passing.passingYards"] ?? 0 },
      { id: "passTD", label: "TD de pase", kind: "count", get: (s) => s["passing.passingTouchdowns"] ?? 0 },
      { id: "passInt", label: "Intercepciones", kind: "count", get: (s) => s["passing.interceptions"] ?? 0 },
      { id: "completions", label: "Pases completos", kind: "count", get: (s) => s["passing.completions"] ?? 0 },
      { id: "qbRush", label: "Yardas terrestres", kind: "yards", get: (s) => s["rushing.rushingYards"] ?? 0 },
    ],
  },
  {
    role: "Corredor",
    test: (avg) => avg("rushing.rushingAttempts") >= 5 && avg("passing.passingAttempts") < 5,
    props: [
      { id: "rushYds", label: "Yardas terrestres", kind: "yards", get: (s) => s["rushing.rushingYards"] ?? 0 },
      { id: "rushAtt", label: "Acarreos", kind: "count", get: (s) => s["rushing.rushingAttempts"] ?? 0 },
    ],
  },
  {
    role: "Receptor",
    test: (avg) => avg("receiving.receivingTargets") >= 2.5 || avg("receiving.receptions") >= 2,
    props: [
      { id: "rec", label: "Recepciones", kind: "count", get: (s) => s["receiving.receptions"] ?? 0 },
      { id: "recYds", label: "Yardas de recepción", kind: "yards", get: (s) => s["receiving.receivingYards"] ?? 0 },
    ],
  },
  {
    role: "Anota TD",
    test: (avg) => avg("rushing.rushingAttempts") >= 5 || avg("receiving.receivingTargets") >= 2.5,
    props: [
      {
        id: "anyTD",
        label: "TD (cualquier forma)",
        kind: "count",
        get: (s) => sum(s, "rushing.rushingTouchdowns", "receiving.receivingTouchdowns", "kickReturns.kickReturnTouchdowns", "puntReturns.puntReturnTouchdowns"),
      },
    ],
  },
  {
    role: "Pateador",
    test: (avg) => avg("kicking.fieldGoalAttempts") >= 0.5,
    props: [{ id: "fg", label: "Field goals anotados", kind: "count", get: (s) => s["kicking.fieldGoalsMade"] ?? 0 }],
  },
  {
    role: "Defensa",
    test: (avg) => avg("defensive.sacks") >= 0.3 || avg("defensive.totalTackles") >= 5,
    props: [
      { id: "sacks", label: "Sacks", kind: "count", get: (s) => s["defensive.sacks"] ?? 0 },
      { id: "tackles", label: "Tacleadas totales", kind: "count", get: (s) => s["defensive.totalTackles"] ?? 0 },
    ],
  },
];

export const NFL: SportConfig = {
  path: "football/nfl",
  teamProps: TEAM_PROPS,
  roles: ROLES,
  tag: (roles) => roles.filter((r) => r !== "Anota TD").join(", "),
  // Orden: QB primero, luego por volumen (promedio de sus yardas).
  rank: (roles, _avg, props) =>
    (roles.includes("QB") ? 1e6 : 0) + mean(props.filter((x) => x.kind === "yards").map((x) => mean(x.games.map((g) => g.value)))),
};
