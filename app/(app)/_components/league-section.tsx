import { after } from "next/server";
import type { League } from "@/lib/leagues";
import { getLeagueData } from "@/lib/picks";
import { recordLeague } from "@/lib/tracker";
import { Empty, PicksGroup, ResultsGroup } from "./picks-table";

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

  return (
    <>
      <PicksGroup league={league} matches={matches} showLeagueLink={!showResults} />
      {showResults && <ResultsGroup matches={data.finished} />}
    </>
  );
}
