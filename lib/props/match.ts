import "server-only";
import { cacheLife } from "next/cache";
import { buildMatchProps, type MatchProps, type SportConfig } from "./espn";
import { NBA } from "./nba";
import { NFL } from "./nfl";

// Punto de entrada de la página de props: elige la liga y guarda el resultado
// en caché (~30 min, porque los lesionados cambian).

const SPORTS: Record<string, SportConfig> = { nfl: NFL, nba: NBA };

export async function getMatchProps(liga: string, eventId: string): Promise<MatchProps> {
  "use cache: remote";
  const cfg = SPORTS[liga];
  if (!cfg) return { ok: false, error: "Esta liga todavía no tiene props." };
  try {
    const data = await buildMatchProps(cfg, eventId);
    cacheLife(data.ok ? { stale: 600, revalidate: 1800, expire: 86400 } : { stale: 30, revalidate: 60, expire: 300 });
    return data;
  } catch (err) {
    console.error(`[props ${liga}]`, err);
    cacheLife({ stale: 30, revalidate: 60, expire: 300 });
    return { ok: false, error: "No se pudieron cargar los datos de ESPN en este momento." };
  }
}
