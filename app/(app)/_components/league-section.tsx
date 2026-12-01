import { after } from "next/server";
import type { League } from "@/lib/leagues";
import { getLeagueData } from "@/lib/picks";
import { getLiveMatches } from "@/lib/live-scores";
import { getSavedPredictions, recordLeague } from "@/lib/tracker";
import { LiveGroup, ResultsGroup } from "./live-results";
import { Empty, PicksGroup } from "./picks-table";

// Descarga (o toma de la caché) los datos de una liga y dibuja sus tablas.
export async function LeagueSection({
  league,
  showResults = false,
  hideIfEmpty = false,
}: {
  league: League;
  showResults?: boolean;
  /** Modo "Todos los picks": solo próximos 3 días y se oculta si no hay partidos. */
  hideIfEmpty?: boolean;
}) {
  const data = await getLeagueData(league.id);

  // Después de mandarte la página, guarda las predicciones y resultados de
  // esta liga en el tracker de aciertos (no hace esperar a la página).
  after(() =>
    recordLeague(league.id).catch((err) => console.error(`[tracker] ${league.id}:`, err)),
  );

  if (!data.ok) {
    return (
      <section className="mb-8">
        <h2 className="mb-2 text-base font-bold text-brand">
          {league.flag} {league.name}
        </h2>
        <Empty>{`⚠️ ${data.error} Intenta de nuevo en un minuto.`}</Empty>
      </section>
    );
  }

  // En "Todos los picks" solo van los partidos de los próximos 3 días.
  const matches = hideIfEmpty ? data.upcoming.filter((m) => m.soon) : data.upcoming;
  if (hideIfEmpty && matches.length === 0) return null;

  if (!showResults) return <PicksGroup league={league} matches={matches} showLeagueLink />;

  // Página de la liga: En vivo arriba, picks en medio y resultados recientes abajo,
  // los dos con lo que predijo el modelo antes del partido.
  const [live, saved] = await Promise.all([
    getLiveMatches(league, data),
    getSavedPredictions(
      league.id,
      data.finished.filter((m) => m.status === "final").map((m) => m.id),
    ),
  ]);
  const liveIds = new Set(live.map((m) => m.id));
  return (
    <>
      <LiveGroup league={league} matches={live} />
      <PicksGroup league={league} matches={matches.filter((m) => !liveIds.has(m.id))} />
      <ResultsGroup matches={data.finished} saved={saved} />
    </>
  );
}
