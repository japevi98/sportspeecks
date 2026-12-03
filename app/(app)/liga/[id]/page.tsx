import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { ALL_LEAGUES, getLeague } from "@/lib/leagues";
import { ConfidenceLegend } from "../../_components/picks-table";
import { LeagueSection } from "../../_components/league-section";
import { PageHeader, SOURCE_NOTE } from "../../_components/page-header";
import { LeagueName } from "../../_components/league-logo";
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
    <div className="mx-auto max-w-[1800px] p-4 md:p-6">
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
      <PageHeader title={<LeagueName league={league} size={30} />} subtitle={SOURCE_NOTE}>
        <ConfidenceLegend />
      </PageHeader>
      <Private>
        <Suspense fallback={<LoadingTable />}>
          <LeagueSection league={league} showResults />
        </Suspense>
      </Private>
    </>
  );
}
