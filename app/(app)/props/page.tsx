import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { TIME_ZONE } from "@/lib/leagues";
import { getDayProps } from "@/lib/props/day";
import { PageHeader } from "../_components/page-header";
import { LoadingTable, Private } from "../_components/private";
import { DayTable } from "./day-table";

export const metadata: Metadata = { title: "Props del día · Sports Peecks" };

// Props del día (plan v0.5.2, punto 6): todos los props de los partidos de hoy
// en una tabla con filtros. Los datos salen de lib/props/day.ts (caché 15 min).
export default function PropsDelDia() {
  return (
    <div className="mx-auto max-w-[1800px] p-4 md:p-6">
      <PageHeader title="🎯 Props del día" subtitle="Todos los partidos de hoy (hora de Mérida) que todavía no empiezan, de todas las ligas con props.">
        <Link href="/props/aciertos" className="text-sm font-semibold text-brand hover:underline">
          📈 Aciertos de props por mercado →
        </Link>
      </PageHeader>
      <Suspense fallback={<Loading />}>
        <Private>
          <Content />
        </Private>
      </Suspense>
    </div>
  );
}

function Loading() {
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">Juntando los props de todos los partidos de hoy… la primera vez del día puede tardar un poco.</p>
      <LoadingTable />
    </div>
  );
}

const timeFmt = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit" });

async function Content() {
  const day = await getDayProps();
  if (!day.games) return <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">Hoy ya no quedan partidos por empezar con props.</p>;
  return (
    <>
      <p className="mb-3 text-xs text-muted">
        {day.games} partidos · datos de las {timeFmt.format(Date.parse(day.updatedAt))} (se actualiza cada ~15 min)
        {day.failed > 0 && <> · ⚠️ {day.failed} partidos no cargaron (ESPN no respondió)</>}. NFL: aquí sale la línea sin momio para no gastar tu cuota de The
        Odds API; abre el partido para ver el momio.
      </p>
      <DayTable rows={day.rows} />
    </>
  );
}
