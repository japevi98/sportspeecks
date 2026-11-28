// Datos de ejemplo de los picks (copiados de legacy/data.js).
// En la Fase 2 este archivo se cambia por datos reales (football-data.org y ESPN),
// pero la forma de los datos (los "tipos" de abajo) se mantiene igual,
// así que la tabla y el sidebar no tendrán que cambiar.

export type League = { id: string; name: string; flag: string };
export type Sport = { id: string; name: string; emoji: string; leagues: League[] };

export type Recommendation = "Local" | "Empate" | "Visitante";

type MatchBase = {
  id: number;
  home: string;
  away: string;
  date: string;
  /** Texto extra, p. ej. "🏆 Gran Final" o "Serie 2-1 DET" */
  note?: string;
};

/** Partido por jugarse: trae probabilidades (en %) y la recomendación del modelo. */
export type UpcomingMatch = MatchBase & {
  status: "scheduled";
  hp: number; // % de que gane el local
  dp: number; // % de empate (0 en deportes sin empate, como la NBA)
  ap: number; // % de que gane el visitante
  rec: Recommendation;
};

/** Partido terminado: solo trae el marcador. */
export type FinishedMatch = MatchBase & { status: "final"; score: string };

export type Match = UpcomingMatch | FinishedMatch;

export const SPORTS: Sport[] = [
  {
    id: "soccer",
    name: "Fútbol",
    emoji: "⚽",
    leagues: [
      { id: "pl", name: "Premier League", flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿" },
      { id: "ll", name: "La Liga", flag: "🇪🇸" },
      { id: "ucl", name: "Champions League", flag: "🇪🇺" },
      { id: "mx", name: "Liga MX", flag: "🇲🇽" },
      { id: "mls", name: "MLS", flag: "🇺🇸" },
    ],
  },
  { id: "basketball", name: "Basketball", emoji: "🏀", leagues: [{ id: "nba", name: "NBA", flag: "🏀" }] },
  { id: "hockey", name: "Hockey", emoji: "🏒", leagues: [{ id: "nhl", name: "NHL", flag: "🏒" }] },
  { id: "american", name: "Americano", emoji: "🏈", leagues: [{ id: "nfl", name: "NFL", flag: "🏈" }] },
];

// Atajos para escribir los datos de ejemplo sin repetir tanto texto.
const up = (
  id: number, home: string, away: string, date: string,
  hp: number, dp: number, ap: number, rec: Recommendation, note?: string,
): UpcomingMatch => ({ id, home, away, date, status: "scheduled", hp, dp, ap, rec, note });

const fin = (id: number, home: string, away: string, date: string, score: string, note?: string): FinishedMatch => ({
  id, home, away, date, status: "final", score, note,
});

export const MATCHES: Record<string, Match[]> = {
  pl: [
    up(1, "Man City", "Crystal Palace", "Mié 13:00 CST", 82, 12, 7, "Local"),
    up(2, "Aston Villa", "Liverpool", "Vie 13:00 CST", 33, 25, 43, "Visitante"),
    up(3, "Man United", "Nottm Forest", "Dom 05:30 CST", 60, 21, 19, "Local"),
    up(4, "Brentford", "Crystal Palace", "Dom 08:00 CST", 54, 24, 22, "Local"),
    up(5, "Everton", "Sunderland", "Dom 08:00 CST", 54, 25, 21, "Local"),
    up(6, "Leeds", "Brighton", "Dom 08:00 CST", 30, 26, 44, "Visitante"),
    up(7, "Wolves", "Fulham", "Dom 08:00 CST", 26, 25, 49, "Visitante"),
    up(8, "Newcastle", "West Ham", "Dom 10:30 CST", 48, 24, 28, "Local"),
    up(9, "Arsenal", "Burnley", "Lun 13:00 CST", 89, 8, 3, "Local"),
    fin(10, "Liverpool", "Chelsea", "Sáb", "1-1"),
    fin(11, "Man City", "Brentford", "Sáb", "3-0"),
    fin(12, "West Ham", "Arsenal", "Dom", "0-1"),
  ],
  ll: [
    up(20, "RC Celta", "Levante", "Mar 11:00 CST", 54, 25, 21, "Local"),
    up(21, "Real Betis", "Elche", "Mar 12:00 CST", 60, 22, 18, "Local"),
    up(22, "Osasuna", "Atlético Madrid", "Mar 13:30 CST", 39, 27, 34, "Local"),
    up(23, "Espanyol", "Athletic Bilbao", "Mié 11:00 CST", 36, 29, 35, "Empate"),
    up(24, "Villarreal", "Sevilla", "Mié 11:00 CST", 46, 28, 27, "Local"),
    up(25, "Alavés", "Barcelona", "Mié 13:30 CST", 30, 25, 44, "Visitante"),
    up(26, "Real Madrid", "Real Oviedo", "Jue 13:30 CST", 78, 14, 9, "Local"),
    fin(27, "Barcelona", "Real Madrid", "Dom", "2-0"),
    fin(28, "Athletic Bilbao", "Valencia", "Dom", "0-1"),
    fin(29, "Atlético Madrid", "RC Celta", "Sáb", "0-1"),
  ],
  ucl: [
    up(40, "PSG", "Arsenal", "30 May 10:00 CST", 43, 27, 30, "Local", "🏆 Gran Final"),
    fin(41, "Arsenal", "Atlético Madrid", "5 May", "Arsenal pasa"),
    fin(42, "Bayern", "PSG", "6 May", "PSG pasa"),
  ],
  mx: [
    up(50, "Club América", "Chivas", "Próximamente", 45, 28, 27, "Local"),
    up(51, "Cruz Azul", "Tigres UANL", "Próximamente", 40, 30, 30, "Empate"),
  ],
  mls: [
    up(70, "Inter Miami", "Orlando City", "Próximamente", 76, 14, 11, "Local"),
    up(71, "Real Salt Lake", "Portland Timbers", "Próximamente", 67, 18, 15, "Local"),
  ],
  nba: [
    up(60, "Cleveland", "Detroit", "Hoy 18:00 CST", 59, 0, 41, "Local", "Serie 2-1 DET"),
    up(61, "LA Lakers", "OKC Thunder", "Hoy 20:30 CST", 16, 0, 84, "Visitante", "Serie 3-0 OKC"),
    up(62, "San Antonio", "Minnesota", "Mar 18:00 CST", 79, 0, 21, "Local", "Serie 2-2"),
    fin(63, "OKC Thunder", "LA Lakers", "Sáb", "131-108", "OKC gana 3-0"),
    fin(64, "San Antonio", "Minnesota", "Vie", "115-108"),
  ],
  nhl: [],
  nfl: [],
};

// ── Ayudantes ──────────────────────────────────────────

export const ALL_LEAGUES: League[] = SPORTS.flatMap((s) => s.leagues);

export function getLeague(id: string) {
  return ALL_LEAGUES.find((l) => l.id === id);
}

export function getUpcoming(leagueId: string) {
  return (MATCHES[leagueId] ?? []).filter((m): m is UpcomingMatch => m.status === "scheduled");
}

export function getFinished(leagueId: string) {
  return (MATCHES[leagueId] ?? []).filter((m): m is FinishedMatch => m.status === "final");
}

/** Probabilidad (en %) de la opción que recomienda el modelo. */
export function recProbability(m: UpcomingMatch) {
  if (m.rec === "Local") return m.hp;
  if (m.rec === "Empate") return m.dp;
  return m.ap;
}

export type Confidence = "alta" | "media" | "baja";

/**
 * Confianza según la probabilidad de la recomendación (reglas del PLAN.md):
 * Alta ≥ 65 %, Media 50–64 %, Baja < 50 %.
 */
export function confidenceOf(m: UpcomingMatch): Confidence {
  const p = recProbability(m);
  if (p >= 65) return "alta";
  if (p >= 50) return "media";
  return "baja";
}
