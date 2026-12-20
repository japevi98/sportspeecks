import "server-only";
import { cacheLife } from "next/cache";
import { getScoreboard, type EspnEvent } from "@/lib/espn";
import { getLeague, TIME_ZONE, type League } from "@/lib/leagues";
import { getBookProps } from "./book";
import { getDefenseRanks } from "./defense";
import type { TeamProps } from "./espn";
import { applyLineup, getLineup } from "./lineup";
import { marketDefsFor, marketRows, type MarketRow } from "./markets";
import { getMatchProps } from "./match";
import { PROPS_LEAGUES, type BookLine } from "./stats";

// "Props del día" (plan v0.5.2, punto 6): todos los props de los partidos de HOY
// (hora de Mérida) de todas las ligas con props, en una sola lista.
//
// Cuidado con ESPN (ya nos bloqueó una vez por pedir mucho):
//  - Cada partido usa lo mismo que su página de props (todo en caché: los boxscores
//    para siempre, el resumen 30 min, los momios 15 min, la alineación 10–30 min).
//  - Los partidos se procesan de 3 en 3, no todos a la vez.
//  - La lista completa se guarda 15 min.
//  - NFL: aquí NO se piden momios a The Odds API (gastaría ~5 consultas por partido
//    cada vez); los props de NFL salen con línea pero sin momio. Para el momio, abre
//    la página del partido.

export type DayRow = MarketRow & {
  sport: string;
  leagueId: string;
  leagueName: string;
  gameId: string;
  /** "NYJ @ ARI" */
  game: string;
  kickoff: string;
};

export type DayProps = { rows: DayRow[]; games: number; failed: number; updatedAt: string };

const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const ymd = (d: Date) => dayKey.format(d).replaceAll("-", "");

function withBook(team: TeamProps, book: Record<string, BookLine>): TeamProps {
  return { ...team, players: team.players.map((pl) => ({ ...pl, props: pl.props.map((p) => (book[p.id] ? { ...p, book: book[p.id] } : p)) })) };
}

async function gameRows(league: League, ev: EspnEvent): Promise<DayRow[]> {
  const [data, book, ranks] = await Promise.all([getMatchProps(league.id, ev.id), getBookProps(league.espn, ev.id), getDefenseRanks(league.espn)]);
  if (!data.ok) return [];
  const sport = league.kind === "soccer" ? "soccer" : league.espn.split("/")[0];
  const lineup = await getLineup(league.espn, ev.id, data.date || ev.date, [data.home.id, data.away.id]);
  const home = withBook(lineup ? applyLineup(data.home, lineup, sport).team : data.home, book);
  const away = withBook(lineup ? applyLineup(data.away, lineup, sport).team : data.away, book);
  const defs = marketDefsFor(league.id, league.kind) ?? [];
  const game = `${away.abbr} @ ${home.abbr}`;
  return defs.flatMap((def) =>
    marketRows(def, home, away, ranks)
      // Solo lo que sirve: jugadores que sí juegan, con 5+ partidos y el lado de 50 % o más.
      .filter((r) => !r.out && r.games >= 5 && r.prob >= 50)
      .map((r) => ({ ...r, sport, leagueId: league.id, leagueName: league.name, gameId: ev.id, game, kickoff: ev.date })),
  );
}

/** Todos los props de hoy. */
export async function getDayProps(): Promise<DayProps> {
  "use cache: remote";
  cacheLife({ stale: 300, revalidate: 900, expire: 3 * 3600 });
  const now = new Date();
  const today = ymd(now);
  // ESPN agrupa por su propia fecha: pedimos hoy y mañana y nos quedamos con lo que es "hoy" en Mérida.
  const tomorrow = ymd(new Date(now.getTime() + 24 * 3600 * 1000));
  const games: { league: League; ev: EspnEvent }[] = [];
  for (const id of PROPS_LEAGUES) {
    const league = getLeague(id);
    if (!league) continue;
    const evs = (await Promise.all([today, tomorrow].map((d) => getScoreboard(league.espn, d).catch(() => [])))).flat();
    const seen = new Set<string>();
    for (const ev of evs) {
      if (seen.has(ev.id) || ev.state !== "pre" || ymd(new Date(ev.date)) !== today) continue;
      seen.add(ev.id);
      games.push({ league, ev });
    }
  }

  const rows: DayRow[] = [];
  let failed = 0;
  for (let i = 0; i < games.length; i += 3) {
    const batch = await Promise.allSettled(games.slice(i, i + 3).map((g) => gameRows(g.league, g.ev)));
    for (const b of batch) {
      if (b.status === "fulfilled") rows.push(...b.value);
      else {
        failed++;
        console.error("[props del día]", b.reason);
      }
    }
  }
  return { rows, games: games.length, failed, updatedAt: now.toISOString() };
}
