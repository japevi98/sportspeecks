import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { hasDb } from "@/lib/db";
import { getLearning, type BrierWeek, type EdgeBucket, type SportLearning, type WeightPoint } from "@/lib/learning";
import { PageHeader } from "../../_components/page-header";
import { LoadingTable, Private } from "../../_components/private";

export const metadata: Metadata = { title: "¿El modelo aprende? · Sports Peecks" };

// Panel "¿El modelo aprende?" (plan v0.5.2, punto 8). Las cuentas están en lib/learning.ts.

export default function AprendePage() {
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <Link href="/aciertos" className="text-sm text-muted hover:underline">
        ← Aciertos del modelo
      </Link>
      <PageHeader
        title="🧠 ¿El modelo aprende?"
        subtitle="Por deporte: cuánto confía el parche en el modelo, si se equivoca menos que Pinnacle, si los edges grandes pagan y si agarramos buen precio."
      />
      <Suspense fallback={<LoadingTable />}>
        <Private>
          <Content />
        </Private>
      </Suspense>
    </div>
  );
}

async function Content() {
  if (!hasDb()) return <Box>Falta conectar la base de datos (DATABASE_URL).</Box>;
  let data: SportLearning[];
  try {
    data = await getLearning();
  } catch (err) {
    console.error("[aprende]", err);
    return <Box>⚠️ No se pudo conectar con la base de datos. Intenta de nuevo en un rato.</Box>;
  }
  const withData = data.filter((s) => s.weights.length || s.brierTotal || s.edges.some((e) => e.n) || s.clv.n);
  return (
    <div className="space-y-10">
      <Help />
      {withData.length === 0 ? (
        <Box>Todavía no hay partidos calificados con modelo y Pinnacle. Vuelve en unos días.</Box>
      ) : (
        withData.map((s) => <SportSection key={s.id} s={s} />)
      )}
    </div>
  );
}

function Help() {
  return (
    <details className="rounded-lg border border-line bg-card p-3 text-xs text-muted">
      <summary className="cursor-pointer font-semibold text-text">¿Cómo leer este panel?</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>
          <b>Mezcla</b>: el % final es una mezcla del modelo y de Pinnacle. Cada día el parche elige cuánto pesa el modelo
          (entre 30 % y 70 %). Si la línea sube, el modelo se está ganando la confianza.
        </li>
        <li>
          <b>Brier</b>: qué tanto se equivocan las probabilidades (más bajo = mejor). Si la <b>Mezcla</b> queda abajo de
          Pinnacle, mezclar sí ayuda.
        </li>
        <li>
          <b>Edge</b>: nuestro % menos el % que paga el momio. Si el modelo sabe, los edges grandes deberían ganar más y dar
          más ganancia (unidades apostando 1 a cada uno).
        </li>
        <li>
          <b>CLV</b>: si el primer momio que vimos pagaba más que el último antes del partido, el mercado se movió a
          nuestro favor. A la larga es la mejor señal de que el pick tenía valor. Se mide desde el 20 dic 2026.
        </li>
      </ul>
    </details>
  );
}

function SportSection({ s }: { s: SportLearning }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold text-brand">
        {s.emoji} {s.name}
      </h2>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="a) Mezcla modelo / Pinnacle elegida por el parche">
          <WeightChart points={s.weights} />
          {s.current.length > 1 && (
            <p className="mt-2 text-xs text-muted">
              Hoy por liga: {s.current.map((c) => `${c.name} ${Math.round(c.weight * 100)} %`).join(" · ")}
            </p>
          )}
        </Card>
        <Card title="b) Brier por semana (más bajo = mejor)">
          <BrierTable weeks={s.brier} total={s.brierTotal} />
        </Card>
        <Card title="c) Resultados por tamaño del edge">
          <EdgeTable rows={s.edges} />
        </Card>
        <Card title="d) CLV: ¿agarramos mejor precio que el cierre?">
          <Clv s={s} />
        </Card>
      </div>
    </section>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-card p-3">
      <h3 className="mb-2 text-sm font-bold">{title}</h3>
      {children}
    </div>
  );
}

function Box({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">{children}</p>;
}

const pct = (x: number) => `${Math.round(x * 100)} %`;
const shortDate = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;

function WeightChart({ points }: { points: WeightPoint[] }) {
  if (points.length === 0) return <p className="text-xs text-muted">El parche todavía no ha corrido para este deporte.</p>;
  const W = 520, H = 160, L = 34, R = 8, T = 8, B = 22;
  const x = (i: number) => (points.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (points.length - 1));
  const y = (w: number) => T + ((0.7 - w) / 0.4) * (H - T - B);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.weight).toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  const ticks = [0.3, 0.4, 0.5, 0.6, 0.7];
  const labelEvery = Math.max(1, Math.ceil(points.length / 6));
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Peso del modelo por día">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="currentColor" className="text-line" strokeDasharray={t === 0.5 ? "4 3" : undefined} />
            <text x={L - 4} y={y(t) + 3} textAnchor="end" fontSize="10" fill="currentColor" className="text-muted">
              {Math.round(t * 100)}%
            </text>
          </g>
        ))}
        <path d={path} fill="none" stroke="currentColor" strokeWidth="2" className="text-brand" />
        {points.map((p, i) => (
          <circle key={p.date} cx={x(i)} cy={y(p.weight)} r={points.length > 40 ? 0 : 2.5} fill="currentColor" className="text-brand">
            <title>{`${shortDate(p.date)}: modelo ${pct(p.weight)} / Pinnacle ${pct(1 - p.weight)}`}</title>
          </circle>
        ))}
        {points.map((p, i) =>
          i % labelEvery === 0 || i === points.length - 1 ? (
            <text key={`l-${p.date}`} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10" fill="currentColor" className="text-muted">
              {shortDate(p.date)}
            </text>
          ) : null,
        )}
      </svg>
      <p className="text-xs text-muted">
        Hoy: <b className="text-text">modelo {pct(last.weight)}</b> / Pinnacle {pct(1 - last.weight)}. La línea punteada es 50/50.
      </p>
    </>
  );
}

function BrierTable({ weeks, total }: { weeks: BrierWeek[]; total: BrierWeek | null }) {
  if (!total) return <p className="text-xs text-muted">Aún no hay partidos calificados con modelo y Pinnacle.</p>;
  const row = (w: BrierWeek, bold = false) => {
    const best = Math.min(w.model, w.pinnacle, w.blend);
    const cell = (v: number) => (
      <td className={`px-2 py-1 text-right tabular-nums ${v === best ? "font-bold text-brand" : ""}`}>{v.toFixed(3)}</td>
    );
    return (
      <tr key={w.week} className={`border-t border-line ${bold ? "font-semibold" : ""}`}>
        <td className="px-2 py-1">{w.week === "Total" ? "Total" : `Semana del ${shortDate(w.week)}`}</td>
        <td className="px-2 py-1 text-right tabular-nums text-muted">{w.n}</td>
        {cell(w.model)}
        {cell(w.pinnacle)}
        {cell(w.blend)}
      </tr>
    );
  };
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-muted">
            <th className="px-2 py-1 text-left font-semibold">Semana</th>
            <th className="px-2 py-1 text-right font-semibold">Partidos</th>
            <th className="px-2 py-1 text-right font-semibold">Modelo</th>
            <th className="px-2 py-1 text-right font-semibold">Pinnacle</th>
            <th className="px-2 py-1 text-right font-semibold">Mezcla</th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((w) => row(w))}
          {row(total, true)}
        </tbody>
      </table>
      <p className="mt-1 text-[11px] text-muted">En verde, el que menos se equivocó. Semanas con pocos partidos varían mucho.</p>
    </div>
  );
}

function EdgeTable({ rows }: { rows: EdgeBucket[] }) {
  if (!rows.some((r) => r.n)) return <p className="text-xs text-muted">Aún no hay picks calificados con momio.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-muted">
            <th className="px-2 py-1 text-left font-semibold">Edge</th>
            <th className="px-2 py-1 text-right font-semibold">Picks</th>
            <th className="px-2 py-1 text-right font-semibold">Dijimos</th>
            <th className="px-2 py-1 text-right font-semibold">Ganaron</th>
            <th className="px-2 py-1 text-right font-semibold">Ganancia</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const decided = r.n - r.pushes;
            const roi = r.n ? (r.profit / r.n) * 100 : 0;
            return (
              <tr key={r.key} className={`border-t border-line ${r.key === "lt3" ? "text-muted" : ""}`}>
                <td className="px-2 py-1">{r.label}</td>
                <td className="px-2 py-1 text-right tabular-nums">{r.n}</td>
                <td className="px-2 py-1 text-right tabular-nums">{r.n ? `${Math.round(r.predicted / r.n)} %` : "—"}</td>
                <td className="px-2 py-1 text-right tabular-nums">{decided ? `${Math.round((r.wins / decided) * 100)} %` : "—"}</td>
                <td className={`px-2 py-1 text-right tabular-nums ${r.n ? (r.profit >= 0 ? "text-brand" : "text-danger") : ""}`}>
                  {r.n ? `${r.profit >= 0 ? "+" : ""}${r.profit.toFixed(1)} u (${roi >= 0 ? "+" : ""}${Math.round(roi)} %)` : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1 text-[11px] text-muted">
        Pick de resultado y over/under (incluye los 🔴 que eran solo dato). Ganancia = unidades apostando 1 a cada uno. Con menos de ~50 picks
        por fila todavía es suerte.
      </p>
    </div>
  );
}

function Clv({ s }: { s: SportLearning }) {
  const c = s.clv;
  if (!c.n)
    return (
      <p className="text-xs text-muted">
        Empieza a medirse desde hoy (20 dic 2026): antes no guardábamos el primer momio. Aparece cuando empiecen los primeros partidos.
      </p>
    );
  const p = (x: number) => `${Math.round((x / c.n) * 100)} %`;
  return (
    <>
      <div className="grid grid-cols-3 gap-2 text-center">
        <Mini label="Mejor precio" value={p(c.better)} tone="text-brand" />
        <Mini label="Igual" value={p(c.same)} tone="text-muted" />
        <Mini label="Peor precio" value={p(c.worse)} tone="text-danger" />
      </div>
      <p className="mt-2 text-xs text-muted">
        {c.n} picks. En promedio el primer momio pagaba {c.avgPct >= 0 ? "+" : ""}
        {c.avgPct.toFixed(1)} % más que el de cierre. Ojo: las cuotas se actualizan una vez al día (para no gastar la cuota de The Odds API),
        así que muchos salen “igual”.
      </p>
    </>
  );
}

function Mini({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="rounded-md bg-card2 p-2">
      <div className={`text-lg font-bold ${tone}`}>{value}</div>
      <div className="text-[11px] text-muted">{label}</div>
    </div>
  );
}
