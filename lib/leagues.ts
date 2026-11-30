// Lista de deportes y ligas que muestra la app.
// Este archivo NO descarga nada: solo dice qué ligas hay y dónde buscarlas en
// ESPN. Lo usan tanto el sidebar (en el navegador) como el servidor.

/** "soccer" = fútbol (hay empate, modelo Poisson). "us" = NBA/NHL/NFL (sin empate). */
export type LeagueKind = "soccer" | "us";

export type League = {
  id: string;
  name: string;
  flag: string;
  kind: LeagueKind;
  /** Ruta de la liga en los endpoints públicos de ESPN, p. ej. "soccer/eng.1" */
  espn: string;
};

export type Sport = { id: string; name: string; emoji: string; leagues: League[] };

export const SPORTS: Sport[] = [
  {
    id: "soccer",
    name: "Fútbol",
    emoji: "⚽",
    leagues: [
      { id: "pl", name: "Premier League", flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿", kind: "soccer", espn: "soccer/eng.1" },
      { id: "ll", name: "La Liga", flag: "🇪🇸", kind: "soccer", espn: "soccer/esp.1" },
      { id: "bl", name: "Bundesliga", flag: "🇩🇪", kind: "soccer", espn: "soccer/ger.1" },
      { id: "sa", name: "Serie A", flag: "🇮🇹", kind: "soccer", espn: "soccer/ita.1" },
      { id: "ucl", name: "Champions League", flag: "🇪🇺", kind: "soccer", espn: "soccer/uefa.champions" },
      { id: "mx", name: "Liga MX", flag: "🇲🇽", kind: "soccer", espn: "soccer/mex.1" },
      { id: "mls", name: "MLS", flag: "🇺🇸", kind: "soccer", espn: "soccer/usa.1" },
    ],
  },
  {
    id: "basketball",
    name: "Basketball",
    emoji: "🏀",
    leagues: [{ id: "nba", name: "NBA", flag: "🏀", kind: "us", espn: "basketball/nba" }],
  },
  {
    id: "hockey",
    name: "Hockey",
    emoji: "🏒",
    leagues: [{ id: "nhl", name: "NHL", flag: "🏒", kind: "us", espn: "hockey/nhl" }],
  },
  {
    id: "american",
    name: "Americano",
    emoji: "🏈",
    leagues: [{ id: "nfl", name: "NFL", flag: "🏈", kind: "us", espn: "football/nfl" }],
  },
];

export const ALL_LEAGUES: League[] = SPORTS.flatMap((s) => s.leagues);

export function getLeague(id: string) {
  return ALL_LEAGUES.find((l) => l.id === id);
}

/** Zona horaria en la que se muestran las fechas de los partidos. */
export const TIME_ZONE = "America/Merida"; // Arturo vive en Mérida (misma hora que CDMX, UTC-6)
