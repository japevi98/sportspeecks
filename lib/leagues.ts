// Lista de deportes y ligas que muestra la app.
// Este archivo NO descarga nada: solo dice qué ligas hay y dónde buscarlas en
// ESPN. Lo usan tanto el sidebar (en el navegador) como el servidor.

/** "soccer" = fútbol (hay empate, modelo Poisson). "us" = NBA/NHL/NFL (sin empate). */
export type LeagueKind = "soccer" | "us";

export type League = {
  id: string;
  name: string;
  kind: LeagueKind;
  /** Ruta de la liga en los endpoints públicos de ESPN, p. ej. "soccer/eng.1" */
  espn: string;
  /**
   * Modo observación: guarda y califica todo, pero NO recomienda nada (ni Pick,
   * ni SPA, ni derecha/parlay) hasta que tú la actives con el botón de Inicio,
   * que aparece cuando el parche diario ve que ya está calibrada (lib/patch.ts).
   */
  observe?: boolean;
  /**
   * SPA "en calibración": solo se recomienda si la prueba con temporadas pasadas
   * tiene 100+ partidos y queda a ±3 puntos (lib/spa.ts → spaReady). Para ligas nuevas.
   */
  spaCalibrate?: boolean;
  /** Usar ClubElo de respaldo para equipos que nuestro Elo no conoce bien (lib/clubelo.ts) */
  clubElo?: boolean;
};

export type Sport = { id: string; name: string; emoji: string; leagues: League[] };

export const SPORTS: Sport[] = [
  {
    id: "soccer",
    name: "Fútbol",
    emoji: "⚽",
    // Orden pedido por Arturo (3 dic 2026): Premier, La Liga, Bundesliga, Serie A, Ligue 1,
    // Liga MX, MLS, Champions, Europa League, Conference League.
    leagues: [
      { id: "pl", name: "Premier League", kind: "soccer", espn: "soccer/eng.1" },
      { id: "ll", name: "La Liga", kind: "soccer", espn: "soccer/esp.1" },
      { id: "bl", name: "Bundesliga", kind: "soccer", espn: "soccer/ger.1" },
      { id: "sa", name: "Serie A", kind: "soccer", espn: "soccer/ita.1" },
      { id: "l1", name: "Ligue 1", kind: "soccer", espn: "soccer/fra.1", spaCalibrate: true },
      { id: "mx", name: "Liga MX", kind: "soccer", espn: "soccer/mex.1" },
      { id: "mls", name: "MLS", kind: "soccer", espn: "soccer/usa.1" },
      { id: "ucl", name: "Champions League", kind: "soccer", espn: "soccer/uefa.champions" },
      { id: "uel", name: "Europa League", kind: "soccer", espn: "soccer/uefa.europa", spaCalibrate: true },
      { id: "uecl", name: "Conference League", kind: "soccer", espn: "soccer/uefa.europa.conf", observe: true, clubElo: true, spaCalibrate: true },
    ],
  },
  {
    id: "basketball",
    name: "Basketball",
    emoji: "🏀",
    leagues: [{ id: "nba", name: "NBA", kind: "us", espn: "basketball/nba" }],
  },
  {
    id: "hockey",
    name: "Hockey",
    emoji: "🏒",
    leagues: [{ id: "nhl", name: "NHL", kind: "us", espn: "hockey/nhl" }],
  },
  {
    id: "american",
    name: "Americano",
    emoji: "🏈",
    leagues: [{ id: "nfl", name: "NFL", kind: "us", espn: "football/nfl" }],
  },
];

export const ALL_LEAGUES: League[] = SPORTS.flatMap((s) => s.leagues);

export function getLeague(id: string) {
  return ALL_LEAGUES.find((l) => l.id === id);
}

/** Zona horaria en la que se muestran las fechas de los partidos. */
export const TIME_ZONE = "America/Merida"; // Arturo vive en Mérida (misma hora que CDMX, UTC-6)
