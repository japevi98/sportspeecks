import { Suspense } from "react";
import { HomeContent } from "./_components/home";
import { ConfidenceLegend } from "./_components/picks-table";
import { PageHeader, SOURCE_NOTE } from "./_components/page-header";
import { LoadingTable, Private } from "./_components/private";

// Inicio: la derecha del día, el parlay del día, lo que está en vivo, las notas
// del parche diario del modelo y los partidos de hoy.
export default function Home() {
  return (
    <div className="mx-auto max-w-[1800px] p-4 md:p-6">
      <PageHeader title="Inicio" subtitle={SOURCE_NOTE}>
        <ConfidenceLegend />
      </PageHeader>
      <Suspense fallback={<LoadingTable />}>
        <Private>
          <HomeContent />
        </Private>
      </Suspense>
    </div>
  );
}
