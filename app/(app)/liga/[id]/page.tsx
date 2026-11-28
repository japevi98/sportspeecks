import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { ALL_LEAGUES, getFinished, getLeague, getUpcoming } from "@/lib/picks";
import { ConfidenceLegend, PicksGroup, ResultsGroup } from "../../_components/picks-table";
import { PageHeader } from "../../_components/page-header";
import { LoadingTable, Private } from "../../_components/private";

// Una página por liga: /liga/pl, /liga/ll, /liga/nba, etc.
// generateStaticParams le dice a Next.js qué ligas existen para que las
// prepare de antemano (y Cache Components lo exige en rutas con [id]).
export function generateStaticParams() {
  return ALL_LEAGUES.map((l) => ({ id: l.id }));
}

export async function generateMetadata({ params }: PageProps<"/liga/[id]">): Promise<Metadata> {
  const league = getLeague((await params).id);
  return { title: league ? `${league.name} · Sports Peecks` : "Sports Peecks" };
}

// La página no "espera" el [id] directamente: se lo pasa a LeagueContent
// dentro de <Suspense>. Así Next.js puede mostrar el marco al instante al
// navegar y rellenar la tabla en cuanto la tiene.
export default function LeaguePage({ params }: PageProps<"/liga/[id]">) {
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <Suspense fallback={<LoadingTable />}>
        <LeagueContent params={params} />
      </Suspense>
    </div>
  );
}

async function LeagueContent({ params }: { params: PageProps<"/liga/[id]">["params"] }) {
  const { id } = await params;
  const league = getLeague(id);
  if (!league) notFound();

  return (
    <>
      <PageHeader title={`${league.flag} ${league.name}`} subtitle="Datos de ejemplo · los reales llegan en la Fase 2">
        <ConfidenceLegend />
      </PageHeader>
      <Private>
        <PicksGroup league={league} matches={getUpcoming(id)} />
        <ResultsGroup matches={getFinished(id)} />
      </Private>
    </>
  );
}
