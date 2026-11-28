import { Suspense } from "react";
import { ALL_LEAGUES, getUpcoming } from "@/lib/picks";
import { ConfidenceLegend, PicksGroup } from "./_components/picks-table";
import { PageHeader } from "./_components/page-header";
import { LoadingTable, Private } from "./_components/private";

// Página de inicio: todos los picks próximos, agrupados por liga.
export default function Home() {
  const leagues = ALL_LEAGUES.filter((l) => getUpcoming(l.id).length > 0);
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <PageHeader title="Todos los picks" subtitle="Datos de ejemplo · los reales llegan en la Fase 2">
        <ConfidenceLegend />
      </PageHeader>
      <Suspense fallback={<LoadingTable />}>
        <Private>
          {leagues.map((league) => (
            <PicksGroup key={league.id} league={league} matches={getUpcoming(league.id)} showLeagueLink />
          ))}
        </Private>
      </Suspense>
    </div>
  );
}
