import { Suspense } from "react";
import { ALL_LEAGUES } from "@/lib/leagues";
import { ConfidenceLegend } from "./_components/picks-table";
import { DailyParlay } from "./_components/daily-parlay";
import { LeagueSection } from "./_components/league-section";
import { PageHeader, SOURCE_NOTE } from "./_components/page-header";
import { LoadingTable, Private } from "./_components/private";


// Página de inicio: los picks de los próximos 3 días de todas las ligas.
// (La página de cada liga muestra 10 días de fútbol.)
// Cada liga carga por separado (su propio <Suspense>), así una liga lenta no
// frena a las demás.
export default function Home() {
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <PageHeader title="Próximos 3 días" subtitle={SOURCE_NOTE}>
        <ConfidenceLegend />
      </PageHeader>
      <Suspense fallback={<LoadingTable />}>
        <Private>
          <Suspense fallback={<LoadingTable />}>
            <DailyParlay />
          </Suspense>
          {ALL_LEAGUES.map((league) => (
            <Suspense key={league.id} fallback={<LoadingTable />}>
              <LeagueSection league={league} hideIfEmpty />
            </Suspense>
          ))}
        </Private>
      </Suspense>
    </div>
  );
}
