import { getLeagueLogos } from "@/lib/espn";
import { getLeague, type League } from "@/lib/leagues";
import { LeagueLogoImg } from "./league-logo-img";

// Logo oficial de la liga, tal como lo da la API de ESPN (no subimos imágenes a mano).
// Se usa a la izquierda del nombre de cada liga. Recibe la liga o su id ("pl", "nhl"…).
export async function LeagueLogo({ league, size = 18 }: { league: League | string; size?: number }) {
  const l = typeof league === "string" ? getLeague(league) : league;
  if (!l) return null;
  const logos = await getLeagueLogos();
  return <LeagueLogoImg src={logos[l.id]} name={l.name} size={size} />;
}

/** Logo + nombre de la liga, en línea. */
export async function LeagueName({ league, size = 16 }: { league: League | string; size?: number }) {
  const l = typeof league === "string" ? getLeague(league) : league;
  if (!l) return <>{String(league)}</>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <LeagueLogo league={l} size={size} />
      {l.name}
    </span>
  );
}
