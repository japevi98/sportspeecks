import "server-only";
import { cacheLife } from "next/cache";
import { getLeague } from "@/lib/leagues";
import { buildMatchProps, type MatchProps, type SportConfig } from "./espn";
import { FUTBOL } from "./futbol";
import { NBA } from "./nba";
import { NFL } from "./nfl";
import { NHL } from "./nhl";
import { PROPS_LEAGUES } from "./stats";

// Punto de entrada de la página de props: elige la liga y guarda el resultado
// en caché (~30 min, porque los lesionados cambian).

export function configFor(liga: string): SportConfig | undefined {
  if (liga === "nfl") return NFL;
  if (liga === "nba") return NBA;
  if (liga === "nhl") return NHL;
  if (getLeague(liga)?.kind === "soccer") return FUTBOL;
  return undefined;
}

export async function getMatchProps(liga: string, eventId: string): Promise<MatchProps> {
  "use cache: remote";
  const league = getLeague(liga);
  const cfg = configFor(liga);
  if (!league || !cfg || !PROPS_LEAGUES.includes(liga)) return { ok: false, error: "Esta liga todavía no tiene props." };
  try {
    const data = await buildMatchProps(cfg, league.espn, eventId);
    cacheLife(data.ok ? { stale: 600, revalidate: 1800, expire: 86400 } : { stale: 30, revalidate: 60, expire: 300 });
    return data;
  } catch (err) {
    console.error(`[props ${liga}]`, err);
    cacheLife({ stale: 30, revalidate: 60, expire: 300 });
    return { ok: false, error: "No se pudieron cargar los datos de ESPN en este momento." };
  }
}
