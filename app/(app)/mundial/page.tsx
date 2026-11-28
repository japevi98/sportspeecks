import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getWorldCup, STAGES, teamEs, type Stage, type WcMatch } from "@/lib/worldcup";
import { PageHeader } from "../_components/page-header";
import { Empty } from "../_components/picks-table";
import { LoadingTable, Private } from "../_components/private";

export const metadata: Metadata = { title: "Mundial 2026 · Sports Peecks" };

// Pestaña del Mundial 2026: los 104 partidos reales con lo que predijo el
// modelo (Elo + Poisson) antes de cada uno, y qué tan bien le fue.
// La URL guarda lo que estás viendo: /mundial?fase=octavos&partido=81
export default function MundialPage({ searchParams }: PageProps<"/mundial">) {
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <PageHeader
        title="🏆 Mundial 2026"
        subtitle="Predicción del modelo Elo + Poisson hecha antes de cada partido vs. el resultado real"
      />
      <Suspense fallback={<LoadingTable />}>
        <Private>
          <WorldCupContent searchParams={searchParams} />
        </Private>
      </Suspense>
    </div>
  );
}

async function WorldCupContent({ searchParams }: { searchParams: PageProps<"/mundial">["searchParams"] }) {
  const [data, params] = await Promise.all([getWorldCup(), searchParams]);
  if (!data.ok) return <Empty>{`⚠️ ${data.error} Intenta de nuevo en un minuto.`}</Empty>;

  const stageParam = typeof params.fase === "string" ? params.fase : "";
  const selected = data.matches.find((m) => String(m.n) === params.partido);
  const stage: Stage = STAGES.some((s) => s.id === stageParam)
    ? (stageParam as Stage)
    : (selected?.stage ?? "grupos");
  const inStage = data.matches.filter((m) => m.stage === stage);
  const s = data.summary;

  return (
    <>
      {/* ── Resumen: qué tan bueno fue el modelo ── */}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Aciertos 1X2" value={`${pct(s.hits, s.played)}`} detail={`${s.hits} de ${s.played} partidos`} />
        <Stat
          label="Brier (menos es mejor)"
          value={s.brier.toFixed(3)}
          detail="Adivinar al azar daría 0.667"
        />
        <Stat
          label="Marcador exacto en su top 5"
          value={pct(s.exactInTop5, s.played)}
          detail={`${s.exactInTop5} de ${s.played} partidos`}
        />
        <Stat label="Campeón" value={data.champion ? `🏆 ${teamEs(data.champion)}` : "—"} detail="Final del 19 de julio" />
      </div>

      <div className="mb-6 rounded-lg border border-line bg-card p-4">
        <h2 className="mb-2 text-sm font-bold text-muted">Aciertos según la confianza del pick</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          {s.byConfidence.map((b) => (
            <div key={b.label} className="text-sm">
              <div className="flex justify-between">
                <span>{b.label}</span>
                <span className="font-semibold tabular-nums">
                  {b.hits}/{b.total} · {pct(b.hits, b.total)}
                </span>
              </div>
              <Bar value={b.total ? (b.hits / b.total) * 100 : 0} />
            </div>
          ))}
        </div>
      </div>

      {/* ── Selector de partido (funciona sin JavaScript: es un formulario GET) ── */}
      <form action="/mundial" className="mb-6 flex flex-col gap-2 sm:flex-row">
        <select
          name="partido"
          defaultValue={selected?.n ?? ""}
          className="min-w-0 flex-1 rounded-lg border border-line bg-card px-3 py-2 text-sm"
        >
          <option value="">Elige un partido…</option>
          {STAGES.map((st) => (
            <optgroup key={st.id} label={st.name}>
              {data.matches
                .filter((m) => m.stage === st.id)
                .map((m) => (
                  <option key={m.n} value={m.n}>
                    {`#${m.n} · ${teamEs(m.home)} vs ${teamEs(m.away)} (${shortDate(m.date)})`}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <button type="submit" className="rounded-lg bg-brand px-4 py-2 text-sm font-bold text-black">
          Ver detalle
        </button>
      </form>

      {selected && <MatchDetail m={selected} />}

      {/* ── Fases ── */}
      <nav className="mb-4 flex flex-wrap gap-2">
        {STAGES.map((st) => (
          <Link
            key={st.id}
            href={`/mundial?fase=${st.id}`}
            className={`rounded-full border px-3 py-1 text-sm ${
              st.id === stage ? "border-brand bg-brand/15 font-semibold text-brand" : "border-line hover:bg-card2"
            }`}
          >
            {st.name}
          </Link>
        ))}
      </nav>

      {stage === "grupos" ? (
        data.groups.map((teams, g) => (
          <MatchTable
            key={g}
            title={`Grupo de ${teams.map(teamEs).join(", ")}`}
            matches={inStage.filter((m) => m.group === g)}
            selected={selected?.n}
          />
        ))
      ) : (
        <MatchTable title={STAGES.find((x) => x.id === stage)!.name} matches={inStage} selected={selected?.n} />
      )}

      <p className="mt-6 text-xs text-muted">
        Datos: resultados internacionales de martj42 en GitHub (gratis, licencia libre). El Elo de cada selección se
        calcula con todos sus partidos desde 1872 y se usa el que tenía antes de cada juego. En eliminatorias el 1X2 se
        mide con el marcador al final del partido (los penales no cuentan como victoria).
      </p>
    </>
  );
}

function MatchTable({ title, matches, selected }: { title: string; matches: WcMatch[]; selected?: number }) {
  return (
    <section className="mb-6">
      <h3 className="mb-2 text-sm font-bold text-brand">{title}</h3>
      <div className="overflow-x-auto rounded-lg border border-line border-l-4 border-l-brand/70">
        <table className="w-full min-w-[680px] border-collapse text-sm">
          <thead>
            <tr className="bg-card2 text-xs text-muted">
              <th className="px-3 py-2 text-left font-semibold">Partido</th>
              <th className="px-3 py-2 text-left font-semibold">Fecha</th>
              <th className="px-3 py-2 font-semibold">Local %</th>
              <th className="px-3 py-2 font-semibold">Empate %</th>
              <th className="px-3 py-2 font-semibold">Visita %</th>
              <th className="px-3 py-2 font-semibold">Resultado</th>
              <th className="px-3 py-2 font-semibold">¿Acertó?</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((m) => (
              <tr key={m.n} className={`border-t border-line ${m.n === selected ? "bg-brand/10" : "bg-card hover:bg-card2"}`}>
                <td className="px-3 py-2">
                  <Link href={`/mundial?fase=${m.stage}&partido=${m.n}`} className="font-semibold hover:underline">
                    {teamEs(m.home)} <span className="font-normal text-muted">vs</span> {teamEs(m.away)}
                  </Link>
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-muted">{shortDate(m.date)}</td>
                <PctCell value={m.pct.home} chosen={m.pick === "H"} />
                <PctCell value={m.pct.draw} chosen={m.pick === "D"} />
                <PctCell value={m.pct.away} chosen={m.pick === "A"} />
                <td className="px-3 py-2 text-center font-bold whitespace-nowrap tabular-nums">
                  {scoreText(m)}
                </td>
                <td
                  className={`w-24 px-3 py-2 text-center font-bold ${m.hit ? "bg-brand text-black" : "bg-danger text-white"}`}
                >
                  {m.hit ? "✓ Sí" : "✗ No"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function MatchDetail({ m }: { m: WcMatch }) {
  const p = m.pred;
  return (
    <section className="mb-8 rounded-xl border border-brand/40 bg-card p-4 md:p-6">
      <div className="mb-1 text-xs text-muted">
        #{m.n} · {STAGES.find((s) => s.id === m.stage)!.name} · {shortDate(m.date)} · {m.city}
      </div>
      <h2 className="mb-4 text-xl font-extrabold">
        {teamEs(m.home)} {scoreText(m)} {teamEs(m.away)}
      </h2>

      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <h3 className="mb-2 text-sm font-bold text-muted">Lo que dijo el modelo antes del partido</h3>
          <Row label={`Elo ${teamEs(m.home)}`} value={String(m.eloHome)} />
          <Row label={`Elo ${teamEs(m.away)}`} value={String(m.eloAway)} />
          <Row label="Goles esperados" value={`${p.xgHome.toFixed(2)} – ${p.xgAway.toFixed(2)}`} />
          <div className="mt-3 space-y-2 text-sm">
            <Prob label={`Gana ${teamEs(m.home)}`} value={m.pct.home} real={m.result === "H"} />
            <Prob label="Empate" value={m.pct.draw} real={m.result === "D"} />
            <Prob label={`Gana ${teamEs(m.away)}`} value={m.pct.away} real={m.result === "A"} />
            <Prob label="Más de 2.5 goles" value={Math.round(p.over25 * 100)} real={m.homeGoals + m.awayGoals > 2} />
            <Prob label="Ambos anotan" value={Math.round(p.btts * 100)} real={m.homeGoals > 0 && m.awayGoals > 0} />
          </div>
          <p className="mt-2 text-xs text-muted">✓ = lo que pasó en realidad</p>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-bold text-muted">Marcadores más probables</h3>
          <ol className="space-y-1 text-sm">
            {p.topScores.map((s) => {
              const real = s.home === m.homeGoals && s.away === m.awayGoals;
              return (
                <li key={`${s.home}-${s.away}`} className={`flex justify-between rounded px-2 py-1 ${real ? "bg-brand/15 font-bold text-brand" : "bg-card2"}`}>
                  <span className="tabular-nums">
                    {s.home} - {s.away} {real && "✓"}
                  </span>
                  <span className="tabular-nums">{(s.p * 100).toFixed(1)}%</span>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </section>
  );
}

// ── Piezas pequeñas ──

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-lg border border-line bg-card p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="text-xl font-extrabold">{value}</div>
      <div className="text-xs text-muted">{detail}</div>
    </div>
  );
}

function PctCell({ value, chosen }: { value: number; chosen: boolean }) {
  return (
    <td className="px-3 py-2">
      <div className={`text-center tabular-nums ${chosen ? "font-bold text-text" : "text-muted"}`}>{value}%</div>
      <div className="mx-auto mt-1 w-16">
        <Bar value={value} strong={chosen} />
      </div>
    </td>
  );
}

function Bar({ value, strong = true }: { value: number; strong?: boolean }) {
  return (
    <div className="h-1 overflow-hidden rounded-full bg-card2">
      <div className={`h-full ${strong ? "bg-brand" : "bg-muted/50"}`} style={{ width: `${value}%` }} />
    </div>
  );
}

function Prob({ label, value, real }: { label: string; value: number; real: boolean }) {
  return (
    <div>
      <div className="flex justify-between">
        <span className={real ? "font-bold text-brand" : ""}>
          {label} {real && "✓"}
        </span>
        <span className="tabular-nums">{value}%</span>
      </div>
      <Bar value={value} strong={real} />
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between border-b border-line py-1 text-sm">
      <span className="text-muted">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </div>
  );
}

function scoreText(m: WcMatch) {
  const pens = m.shootoutWinner ? ` (pen. ${teamEs(m.shootoutWinner)})` : "";
  return `${m.homeGoals} - ${m.awayGoals}${pens}`;
}

function pct(a: number, b: number) {
  return b ? `${Math.round((a / b) * 100)}%` : "—";
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
function shortDate(iso: string) {
  const [, mo, d] = iso.split("-");
  return `${Number(d)} ${MONTHS[Number(mo) - 1]}`;
}
