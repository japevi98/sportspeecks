import "server-only";
import type { RoleDef, SportConfig, Stats, TeamPropDef, TeamSide } from "./espn";

// Props de fútbol (todas las ligas): qué números sacar de ESPN para cada prop.
// El motor que descarga y arma todo está en lib/props/espn.ts.
// Ojo: el calendario de ESPN es por liga, así que solo cuentan los partidos
// de esa liga (no copas ni Champions, salvo en la página de la Champions).

const v = (s: Stats, k: string) => s[k] ?? 0;
const goals = (t: TeamSide) => t.stats.points; // en fútbol los "puntos" del marcador son goles
const cards = (t: TeamSide) => v(t.stats, "yellowCards") + v(t.stats, "redCards");
/** Goles del 1er tiempo (ESPN da el marcador por tiempo). */
const firstHalf = (t: TeamSide) => t.periods[0] ?? 0;

const TEAM_PROPS: TeamPropDef[] = [
  { id: "goals", label: "Goles del equipo", kind: "count", get: (m) => goals(m) },
  { id: "total", label: "Goles totales del partido", kind: "count", get: (m, o) => goals(m) + goals(o) },
  { id: "allowed", label: "Goles recibidos", kind: "count", get: (_m, o) => goals(o) },
  { id: "btts", label: "Ambos anotan", kind: "yesno", get: (m, o) => (goals(m) > 0 && goals(o) > 0 ? 1 : 0) },
  { id: "h1total", label: "Goles 1er tiempo (los dos)", kind: "count", get: (m, o) => firstHalf(m) + firstHalf(o) },
  // venue: los córners cambian mucho de local a visita, así que los partidos en
  // la misma condición (local o visita) pesan el doble (ver venueWeights).
  { id: "corners", label: "Corners del equipo", kind: "count", venue: true, get: (m) => v(m.stats, "wonCorners") },
  { id: "cornersTotal", label: "Corners totales del partido", kind: "count", venue: true, get: (m, o) => v(m.stats, "wonCorners") + v(o.stats, "wonCorners") },
  { id: "shots", label: "Tiros (remates)", kind: "count", get: (m) => v(m.stats, "totalShots") },
  { id: "sot", label: "Tiros a puerta", kind: "count", get: (m) => v(m.stats, "shotsOnTarget") },
  { id: "shotsAllowed", label: "Tiros permitidos", kind: "count", get: (_m, o) => v(o.stats, "totalShots") },
  { id: "sotAllowed", label: "Tiros a puerta permitidos", kind: "count", get: (_m, o) => v(o.stats, "shotsOnTarget") },
  { id: "offsides", label: "Fueras de lugar", kind: "count", get: (m) => v(m.stats, "offsides") },
  { id: "cards", label: "Tarjetas del equipo", kind: "count", get: (m) => cards(m) },
  { id: "cardsTotal", label: "Tarjetas totales del partido", kind: "count", get: (m, o) => cards(m) + cards(o) },
  { id: "fouls", label: "Faltas cometidas", kind: "count", get: (m) => v(m.stats, "foulsCommitted") },
];

const ROLES: RoleDef[] = [
  {
    role: "Jugador",
    // De campo (no porteros) y que haya tirado alguna vez o sea titular seguido.
    test: (avg) => avg("goalkeeper") < 0.5 && (avg("totalShots") >= 0.4 || avg("starter") >= 0.5),
    props: [
      { id: "shots", label: "Tiros", kind: "count", get: (s) => v(s, "totalShots") },
      { id: "sot", label: "Tiros a puerta", kind: "count", get: (s) => v(s, "shotsOnTarget") },
      { id: "goal", label: "Anota gol", kind: "count", get: (s) => v(s, "totalGoals") },
      { id: "ast", label: "Asistencias", kind: "count", get: (s) => v(s, "goalAssists") },
      { id: "ga", label: "Gol o asistencia", kind: "count", get: (s) => v(s, "totalGoals") + v(s, "goalAssists") },
      { id: "card", label: "Recibe tarjeta", kind: "yesno", get: (s) => (v(s, "yellowCards") + v(s, "redCards") > 0 ? 1 : 0) },
      { id: "fouls", label: "Faltas cometidas", kind: "count", get: (s) => v(s, "foulsCommitted") },
    ],
  },
];

export const FUTBOL: SportConfig = {
  // Al empezar la temporada (agosto) completa con la temporada pasada de la misma liga.
  fallbacks: (year) => [{ query: `?season=${year - 1}`, old: true }],
  teamProps: TEAM_PROPS,
  roles: ROLES,
  tag: (_roles, avg, pos) => [pos === "SUB" ? "suplente" : pos, `titular ${Math.round(avg("starter") * 100)}%`, `${avg("totalShots").toFixed(1)} tiros`].filter(Boolean).join(" · "),
  // Primero los que más tiran y anotan.
  rank: (_roles, avg) => avg("totalShots") + 3 * avg("totalGoals") + avg("starter"),
};
