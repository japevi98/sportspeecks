import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getPropStats, type MarketStats } from "@/lib/props/tracker";
import { PageHeader } from "../../_components/page-header";
import { LoadingTable, Private } from "../../_components/private";

export const metadata: Metadata = { title: "Aciertos de props · Sports Peecks" };

// Tracker de props por mercado (plan v0.5.2, punto 7): cuántos pegaron y si el %
// que dijimos se cumple (calibración: "dijimos 60 %, ¿pegó el 60 %?").
// Los datos los guarda y califica el cron (lib/props/tracker.ts).

const SPORT_LABEL: Record<string, string> = { football: "🏈 NFL", basketball: "🏀 NBA", hockey: "🏒 NHL", soccer: "⚽ Fútbol", todos: "Todos" };

export default function PropsAciertos() {
  return (
    <div className="mx-auto max-w-[1400px] p-4 md:p-6">
      <Link href="/props" className="text-sm text-muted hover:underline">
        ← Props del día
      </Link>
      <PageHeader title="🎯 Aciertos de props" subtitle="Cada prop de &quot;Props del día&quot; se guarda antes del partido y se califica al terminar." />
      <Suspense fallback={<LoadingTable />}>
        <Private>
          <Content />
        </Private>
      </Suspense>
    </div>
  );
}

const fmt = (x: number) => `${Math.round(x)}%`;

/** Verde si lo real queda a 5 pts o menos de lo predicho; ámbar si a 10; rojo si más. */
function calTone(pred: number, real: number, n: number) {
  if (n < 10) return "text-muted";
  const d = Math.abs(real - pred);
  return d <= 5 ? "text-brand" : d <= 10 ? "text-warn" : "text-danger";
}

async function Content() {
  const { markets, pending, total } = await getPropStats();
  if (!total)
    return (
      <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">
        Todavía no hay props calificados. Se empiezan a guardar hoy ({pending} esperando resultado); en unos días aquí sale si el modelo atina por mercado.
      </p>
    );
  return (
    <div className="space-y-6">
      <p className="text-xs text-muted">
        {total.n} props calificados · {pending} esperando resultado. <b>Brier</b>: más bajo = mejor (0.25 = tirar una moneda). <b>Calibración</b>: en cada
        rango, el % que dijimos contra el % que pegó de verdad. <span className="text-brand">Verde</span> = a 5 pts o menos (con 10+ props).
      </p>
      <Table title="Resumen por mercado" rows={[total, ...markets]} />
      <section className="grid gap-4 lg:grid-cols-2">
        {[total, ...markets].map((m) => (
          <Calibration key={`${m.sport}-${m.market}`} m={m} />
        ))}
      </section>
    </div>
  );
}

function Table({ title, rows }: { title: string; rows: MarketStats[] }) {
  return (
    <section>
      <h2 className="mb-2 text-sm font-bold">{title}</h2>
      <div className="glass overflow-x-auto rounded-2xl border border-line">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] text-muted uppercase">
              <th className="px-3 py-2">Mercado</th>
              <th className="px-2 py-2 text-right">Props</th>
              <th className="px-2 py-2 text-right">Pegaron</th>
              <th className="px-2 py-2 text-right">Dijimos</th>
              <th className="px-2 py-2 text-right">Brier</th>
              <th className="px-3 py-2 text-right" title="Solo los que tenían momio: ganancia por cada $1 apostado">ROI (con momio)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={`${m.sport}-${m.market}`} className="border-t border-line">
                <td className="px-3 py-1.5">
                  <span className="text-muted">{SPORT_LABEL[m.sport] ?? m.sport}</span> · <b>{m.market}</b>
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{m.n}</td>
                <td className={`px-2 py-1.5 text-right tabular-nums ${calTone(m.predicted, (m.hits / m.n) * 100, m.n)}`}>{fmt((m.hits / m.n) * 100)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmt(m.predicted)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{m.brier.toFixed(3)}</td>
                <td className={`px-3 py-1.5 text-right tabular-nums ${m.roi === undefined ? "text-muted" : m.roi >= 0 ? "text-brand" : "text-danger"}`}>
                  {m.roi === undefined ? "—" : `${m.roi >= 0 ? "+" : ""}${(m.roi * 100).toFixed(1)}% (${m.withOdds})`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Calibration({ m }: { m: MarketStats }) {
  return (
    <div className="glass rounded-2xl border border-line p-3">
      <h3 className="mb-2 text-xs font-bold">
        <span className="text-muted">{SPORT_LABEL[m.sport] ?? m.sport}</span> · {m.market} <span className="font-normal text-muted">({m.n})</span>
      </h3>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-[10px] text-muted uppercase">
            <th className="py-1">Dijimos</th>
            <th className="py-1 text-right">Props</th>
            <th className="py-1 text-right">Promedio dicho</th>
            <th className="py-1 text-right">Pegó de verdad</th>
          </tr>
        </thead>
        <tbody>
          {m.bins.map((b) => (
            <tr key={b.label} className="border-t border-line/60">
              <td className="py-1">{b.label}</td>
              <td className="py-1 text-right tabular-nums">{b.n}</td>
              <td className="py-1 text-right tabular-nums">{b.n ? fmt(b.predicted) : "—"}</td>
              <td className={`py-1 text-right font-semibold tabular-nums ${calTone(b.predicted, b.actual, b.n)}`}>{b.n ? fmt(b.actual) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
