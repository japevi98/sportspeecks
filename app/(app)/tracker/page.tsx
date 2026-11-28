import type { Metadata } from "next";
import { PageHeader } from "../_components/page-header";
import { Empty } from "../_components/picks-table";

export const metadata: Metadata = { title: "Tracker · Sports Peecks" };

export default function TrackerPage() {
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <PageHeader title="📒 Tracker de apuestas" subtitle="Próximamente (Fase 4)" />
      <Empty>Aquí registrarás tus apuestas con la cuota de Playdoit, y verás EV, Kelly, ROI y la gráfica de tu banca.</Empty>
    </div>
  );
}
