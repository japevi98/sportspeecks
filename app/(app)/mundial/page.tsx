import type { Metadata } from "next";
import { PageHeader } from "../_components/page-header";
import { Empty } from "../_components/picks-table";

export const metadata: Metadata = { title: "Mundial 2026 · Sports Peecks" };

export default function MundialPage() {
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <PageHeader title="🏆 Mundial 2026" subtitle="Próximamente (Fase 3)" />
      <Empty>Aquí irán los 104 partidos del Mundial con su resultado real y lo que predijo el modelo (Elo + Poisson).</Empty>
    </div>
  );
}
