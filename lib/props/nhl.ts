import "server-only";
import type { RoleDef, SportConfig, Stats, TeamPropDef, TeamSide } from "./espn";

// Props de la NHL: qué números sacar del boxscore de ESPN para cada prop.
// El motor que descarga y arma todo está en lib/props/espn.ts.
// ESPN separa a los jugadores en delanteros, defensas y porteros.

/** Un número de un jugador de campo, venga de "forwards" o de "defenses". */
const sk = (s: Stats, k: string) => (s[`forwards.${k}`] ?? 0) + (s[`defenses.${k}`] ?? 0) + (s[`skaters.${k}`] ?? 0);
const v = (s: Stats, k: string) => s[k] ?? 0;
const goals = (t: TeamSide) => t.stats.points; // el marcador (incluye tiempo extra; el shootout cuenta 1)
const firstPeriod = (t: TeamSide) => t.periods[0] ?? 0;

const SHOTS = { kind: "yards" as const, step: 1, minCv: 0.15 };

const TEAM_PROPS: TeamPropDef[] = [
  { id: "goals", label: "Goles del equipo", kind: "count", get: (m) => goals(m) },
  { id: "total", label: "Goles totales del partido", kind: "count", get: (m, o) => goals(m) + goals(o) },
  { id: "allowed", label: "Goles recibidos", kind: "count", get: (_m, o) => goals(o) },
  { id: "p1total", label: "Goles 1er periodo (los dos)", kind: "count", get: (m, o) => firstPeriod(m) + firstPeriod(o) },
  { id: "shots", label: "Tiros a gol", ...SHOTS, get: (m) => v(m.stats, "shotsTotal") },
  { id: "shotsAllowed", label: "Tiros a gol permitidos", ...SHOTS, get: (_m, o) => v(o.stats, "shotsTotal") },
  { id: "ppGoals", label: "Goles en power play", kind: "count", get: (m) => v(m.stats, "powerPlayGoals") },
  { id: "penalties", label: "Faltas (penalizaciones)", kind: "count", get: (m) => v(m.stats, "penalties") },
  { id: "hits", label: "Golpes (hits)", ...SHOTS, minCv: 0.2, get: (m) => v(m.stats, "hits") },
  { id: "blocks", label: "Tiros bloqueados", ...SHOTS, minCv: 0.2, get: (m) => v(m.stats, "blockedShots") },
];

const ROLES: RoleDef[] = [
  {
    role: "Jugador",
    // Delanteros y defensas que juegan al menos 8 minutos por partido.
    test: (avg) => avg("forwards.timeOnIce") + avg("defenses.timeOnIce") + avg("skaters.timeOnIce") >= 8,
    props: [
      { id: "pts", label: "Puntos (gol + asistencia)", kind: "count", get: (s) => sk(s, "goals") + sk(s, "assists") },
      { id: "goals", label: "Goles", kind: "count", get: (s) => sk(s, "goals") },
      { id: "ast", label: "Asistencias", kind: "count", get: (s) => sk(s, "assists") },
      { id: "sog", label: "Tiros a gol", kind: "count", get: (s) => sk(s, "shotsTotal") },
      { id: "pen", label: "Faltas (penalizaciones)", kind: "count", get: (s) => sk(s, "penalties") },
      { id: "hits", label: "Golpes (hits)", kind: "count", get: (s) => sk(s, "hits") },
      { id: "blk", label: "Tiros bloqueados", kind: "count", get: (s) => sk(s, "blockedShots") },
    ],
  },
  {
    role: "Portero",
    test: (avg) => avg("goalies.shotsAgainst") >= 5,
    props: [
      { id: "saves", label: "Atajadas", kind: "yards", step: 1, minCv: 0.2, get: (s) => v(s, "goalies.saves") },
      { id: "ga", label: "Goles en contra", kind: "count", get: (s) => v(s, "goalies.goalsAgainst") },
    ],
  },
];

const toi = (avg: (k: string) => number) => avg("forwards.timeOnIce") + avg("defenses.timeOnIce") + avg("skaters.timeOnIce");

export const NHL: SportConfig = {
  teamProps: TEAM_PROPS,
  roles: ROLES,
  tag: (roles, avg) => {
    if (roles.includes("Portero")) return `Portero · ${avg("goalies.saves").toFixed(1)} atajadas`;
    const pos = avg("defenses.timeOnIce") > avg("forwards.timeOnIce") ? "Defensa" : "Delantero";
    const pts = avg("forwards.goals") + avg("defenses.goals") + avg("forwards.assists") + avg("defenses.assists");
    return `${pos} · ${Math.round(toi(avg))} min · ${pts.toFixed(2)} pts`;
  },
  // Primero los que más producen; el portero titular después de los 6 mejores.
  rank: (roles, avg) =>
    roles.includes("Portero")
      ? 1.5 + avg("goalies.shotsAgainst") / 100
      : 4 * (avg("forwards.goals") + avg("defenses.goals")) + 2 * (avg("forwards.assists") + avg("defenses.assists")) + (avg("forwards.shotsTotal") + avg("defenses.shotsTotal")) / 3,
};
