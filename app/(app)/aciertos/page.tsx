import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { hasDb } from "@/lib/db";
import { ALL_LEAGUES, SPORTS, TIME_ZONE } from "@/lib/leagues";
import { getSpaStats, type SpaStats } from "@/lib/spa-tracker";
import { getSpaModel, spaReady, type SpaModel } from "@/lib/spa";
import {
  getTrackerStats,
  type CalibrationRow,
  type RecentPrediction,
  type SeasonStats,
  type Tally,
} from "@/lib/tracker";
import { PageHeader } from "../_components/page-header";
import { Empty } from "../_components/picks-table";
import { LegResultCell, ResultBadge } from "../_components/leg-result";
import { LoadingTable, Private } from "../_components/private";
import { LeagueName } from "../_components/league-logo";

export const metadata: Metadata = { title: "Aciertos del modelo · Sports Peecks" };

// Tracker de aciertos del modelo.
// Pestaña "Temporada actual": la temporada más reciente de cada liga.
// Pestaña "Archivo": cuando una liga empieza temporada nueva, la anterior se
// mueve aquí sola, para no mezclar datos viejos con los nuevos.
export default function AciertosPage({ searchParams }: PageProps<"/aciertos">) {
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <PageHeader
        title="🎯 Aciertos del modelo"
        subtitle="Solo cuenta predicciones guardadas antes de cada partido, desde que se activó el tracker"
      />
      <Suspense fallback={<LoadingTable />}>
        <Private>
          <Content searchParams={searchParams} />
        </Private>
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/aciertos">["searchParams"] }) {
  if (!hasDb()) return <SetupHelp />;

  const params = await searchParams;
  const tab = params.tab === "archivo" ? "archivo" : "actual";

  let stats: Awaited<ReturnType<typeof getTrackerStats>>;
  try {
    stats = await getTrackerStats();
  } catch (err) {
    console.error("[aciertos]", err);
    return <Empty>⚠️ No se pudo conectar con la base de datos. Revisa DATABASE_URL e intenta de nuevo.</Empty>;
  }

  // La temporada "actual" de cada liga es la más reciente que tenga datos.
  // ("2026-27" > "2025-26", y en Liga MX "Clausura" > "Apertura" del mismo año.)
  const latest = new Map<string, string>();
  for (const s of stats.seasons) {
    const cur = latest.get(s.leagueId);
    if (!cur || s.season > cur) latest.set(s.leagueId, s.season);
  }
  const current = stats.seasons.filter((s) => latest.get(s.leagueId) === s.season);
  const archived = stats.seasons.filter((s) => latest.get(s.leagueId) !== s.season);

  return (
    <>
      <nav className="mb-6 flex gap-2">
        <TabLink href="/aciertos" active={tab === "actual"}>
          Temporada actual
        </TabLink>
        <TabLink href="/aciertos?tab=archivo" active={tab === "archivo"}>
          {`Archivo (${new Set(archived.map((s) => s.season)).size})`}
        </TabLink>
        <Link href="/aciertos/aprende" className="ml-auto self-center text-sm text-muted hover:underline">
          🧠 ¿El modelo aprende? →
        </Link>
      </nav>

      {tab === "actual" ? (
        <>
          <CurrentTab
            seasons={current}
            recent={stats.recent}
            calibration={stats.calibration.filter((c) => latest.get(c.leagueId) === c.season)}
          />
          <Suspense fallback={<LoadingTable />}>
            <SpaSection />
          </Suspense>
        </>
      ) : (
        <ArchiveTab seasons={archived} />
      )}
    </>
  );
}

function CurrentTab({
  seasons,
  recent,
  calibration,
}: {
  seasons: SeasonStats[];
  recent: Awaited<ReturnType<typeof getTrackerStats>>["recent"];
  calibration: CalibrationRow[];
}) {
  if (seasons.length === 0) {
    return (
      <Empty>
        Todavía no hay predicciones guardadas. Se guardan solas cada vez que abres los picks y una vez al día con el
        cron de Vercel. Los aciertos aparecen cuando terminan los partidos.
      </Empty>
    );
  }

  const total = sum(seasons);
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Aciertos" value={pct(total.hits, total.settled)} detail={`${total.hits} de ${total.settled} partidos`} />
        <Stat
          label="Confianza Alta"
          value={pct(total.conf.alta.hits, total.conf.alta.total)}
          detail={`${total.conf.alta.hits} de ${total.conf.alta.total}`}
        />
        <Stat label="Brier (menos es mejor)" value={total.brier === null ? "—" : total.brier.toFixed(3)} detail="Error de las probabilidades" />
        <Stat
          label="Brier Pinnacle"
          value={total.pinnacle.brier === null ? "—" : total.pinnacle.brier.toFixed(3)}
          detail={
            total.pinnacle.ours === null
              ? "Empieza a contar desde el 30 nov"
              : `Nuestro en esos ${total.pinnacle.n}: ${total.pinnacle.ours.toFixed(3)}`
          }
        />
        <Stat label="Pendientes" value={String(total.pending)} detail="Partidos por jugarse" />
        <Stat label="Over/Under" value={tallyPct(total.ou)} detail={tallyDetail(total.ou, "Desde el 1 dic")} />
        <Stat label="Hándicap" value={tallyPct(total.spread)} detail={tallyDetail(total.spread, "Desde el 2 dic")} />
        <Stat
          label="Picks 🟢"
          value={tallyPct(total.green)}
          detail={total.green.n ? `${fmtUnits(total.green.profit)} apostando 1 a cada uno` : "Desde el 1 dic"}
        />
      </div>

      <h2 className="mb-2 text-base font-bold text-brand">Por deporte</h2>
      <StatsTable
        rows={SPORTS.map((sport) => {
          const rows = seasons.filter((s) => sport.leagues.some((l) => l.id === s.leagueId));
          return rows.length ? { key: sport.id, name: `${sport.emoji} ${sport.name}`, season: "", ...sum(rows) } : null;
        }).filter((r) => r !== null)}
      />

      <h2 className="mt-8 mb-2 text-base font-bold text-brand">Por liga</h2>
      <StatsTable rows={sortByLeague(seasons).map((s) => ({ key: s.leagueId, name: leagueName(s.leagueId), ...s }))} showSeason />

      <h2 className="mt-8 mb-1 text-base font-bold text-brand">Calibración</h2>
      <p className="mb-2 text-xs text-muted">
        ¿Lo que damos al 70 % se gana ~70 % de las veces? Si el % real queda muy abajo del predicho, el modelo se
        está creyendo demasiado. (Probabilidad del resultado recomendado, temporada actual de cada liga.)
      </p>
      <CalibrationTable rows={calibration} />

      <h2 className="mt-8 mb-1 text-base font-bold text-brand">Últimas predicciones calificadas</h2>
      <p className="mb-3 text-xs text-muted">
        Por deporte. <b>1X2</b> = quién gana según el modelo (el moneyline).{" "}
        <b>Over/Under</b> = el total que el modelo veía más probable. <b>Hándicap</b> = el lado del hándicap que el modelo
        veía más probable (solo dato, aunque no fuera pick).{" "}
        <b className="text-pick">Pick recomendado</b> = la mejor apuesta de resultado del partido (ML o hándicap). 🔴 = no era pick, solo lo más probable. El pick y el
        over/under se califican desde el 1 dic 2026 y el hándicap desde el 2 dic (antes no se guardaban).
      </p>
      {recent.length === 0 ? (
        <Empty>Aún no termina ningún partido con predicción guardada.</Empty>
      ) : (
        SPORTS.map((sport) => {
          const rows = recent.filter((r) => sport.leagues.some((l) => l.id === r.leagueId)).slice(0, 15);
          if (rows.length === 0) return null;
          return (
            <section key={sport.id} className="mb-6">
              <h3 className="mb-2 text-sm font-bold">
                {sport.emoji} {sport.name}
              </h3>
              <RecentTable rows={rows} />
            </section>
          );
        })
      )}
    </>
  );
}

function RecentTable({ rows }: { rows: RecentPrediction[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line border-l-4 border-l-brand/70">
      <table className="w-full min-w-[960px] border-collapse text-sm">
        <thead>
          <tr className="bg-card2 text-xs text-muted">
            <th className="px-3 py-2 text-left font-semibold">Partido</th>
            <th className="px-3 py-2 text-left font-semibold">Fecha</th>
            <th className="px-3 py-2 font-semibold">Resultado</th>
            <th className="px-3 py-2 text-left font-semibold">1X2</th>
            <th className="px-3 py-2 text-left font-semibold">Over/Under</th>
            <th className="px-3 py-2 text-left font-semibold">Hándicap</th>
            <th className="bg-pick/10 px-3 py-2 text-left font-semibold text-pick">Pick recomendado</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.leagueId}-${r.eventId}`} className="border-t border-line bg-card">
              <td className="px-3 py-2">
                <div className="font-semibold">
                  {r.home} <span className="font-normal text-muted">vs</span> {r.away}
                </div>
                <div className="text-xs text-muted">{leagueName(r.leagueId)}</div>
                {r.alert && <div className="text-xs text-warn">⚠️ {r.alert}</div>}
              </td>
              <td className="px-3 py-2 whitespace-nowrap text-muted">{fmtDate(r.kickoff)}</td>
              <td className="px-3 py-2 text-center font-bold whitespace-nowrap tabular-nums">{r.score}</td>
              <td className="px-3 py-2">
                <ResultBadge result={r.hit ? "win" : "lose"}>
                  {`${r.rec} · ${r.rec === "Local" ? r.hp : r.rec === "Empate" ? r.dp : r.ap}%`}
                </ResultBadge>
                <div className="mt-0.5 text-[11px] text-muted">confianza {r.confidence}</div>
              </td>
              <td className="px-3 py-2">
                <LegResultCell leg={r.total} />
              </td>
              <td className="px-3 py-2">
                <LegResultCell leg={r.spread} />
              </td>
              <td className="bg-pick/[0.06] px-3 py-2">
                <LegResultCell leg={r.side} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


function ArchiveTab({ seasons }: { seasons: SeasonStats[] }) {
  if (seasons.length === 0) {
    return (
      <Empty>
        Aquí aparecerán las temporadas terminadas. Cuando una liga empiece temporada nueva, la anterior se mueve a
        esta pestaña sola.
      </Empty>
    );
  }
  const labels = [...new Set(seasons.map((s) => s.season))].sort().reverse();
  return labels.map((label) => {
    const rows = sortByLeague(seasons.filter((s) => s.season === label));
    return (
      <section key={label} className="mb-8">
        <h2 className="mb-2 text-base font-bold text-brand">Temporada {label}</h2>
        <StatsTable rows={rows.map((s) => ({ key: s.leagueId, name: leagueName(s.leagueId), ...s }))} />
      </section>
    );
  });
}

// ── Tabla de estadísticas (sirve para deportes y ligas) ──

type Row = Omit<SeasonStats, "leagueId" | "from" | "to"> & { key: string; name: ReactNode };

function StatsTable({ rows, showSeason = false }: { rows: Row[]; showSeason?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line border-l-4 border-l-brand/70">
      <table className="w-full min-w-[980px] border-collapse text-sm">
        <thead>
          <tr className="bg-card2 text-xs text-muted">
            <th className="px-3 py-2 text-left font-semibold">Nombre</th>
            {showSeason && <th className="px-3 py-2 text-left font-semibold">Temporada</th>}
            <th className="px-3 py-2 font-semibold">Aciertos</th>
            <th className="px-3 py-2 font-semibold">🟢 Alta</th>
            <th className="px-3 py-2 font-semibold">🟡 Media</th>
            <th className="px-3 py-2 font-semibold">🔴 Baja</th>
            <th className="px-3 py-2 font-semibold">⚠️ Con alerta</th>
            <th className="px-3 py-2 font-semibold">Over/Under</th>
            <th className="px-3 py-2 font-semibold">Hándicap</th>
            <th className="px-3 py-2 font-semibold">Picks 🟢</th>
            <th className="px-3 py-2 font-semibold">Brier</th>
            <th className="px-3 py-2 font-semibold">Brier Pinnacle</th>
            <th className="px-3 py-2 font-semibold">Pendientes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-line bg-card">
              <td className="px-3 py-2 font-semibold">{r.name}</td>
              {showSeason && <td className="px-3 py-2 text-muted">{r.season}</td>}
              <td className="px-3 py-2">
                <div className="text-center font-bold tabular-nums">
                  {pct(r.hits, r.settled)} <span className="text-xs font-normal text-muted">({r.hits}/{r.settled})</span>
                </div>
                <div className="mx-auto mt-1 h-1 w-20 overflow-hidden rounded-full bg-card2">
                  <div className="h-full bg-brand" style={{ width: `${r.settled ? (r.hits / r.settled) * 100 : 0}%` }} />
                </div>
              </td>
              {(["alta", "media", "baja"] as const).map((c) => (
                <td key={c} className="px-3 py-2 text-center tabular-nums">
                  {pct(r.conf[c].hits, r.conf[c].total)}{" "}
                  <span className="text-xs text-muted">({r.conf[c].hits}/{r.conf[c].total})</span>
                </td>
              ))}
              <td className="px-3 py-2 text-center tabular-nums">
                {pct(r.alerted.hits, r.alerted.total)}{" "}
                <span className="text-xs text-muted">({r.alerted.hits}/{r.alerted.total})</span>
              </td>
              <td className="px-3 py-2 text-center tabular-nums">
                {tallyPct(r.ou)} <span className="text-xs text-muted">{tallyDetail(r.ou, "")}</span>
              </td>
              <td className="px-3 py-2 text-center tabular-nums" title="El lado del hándicap que el modelo veía más probable (aunque no fuera pick)">
                {tallyPct(r.spread)} <span className="text-xs text-muted">{tallyDetail(r.spread, "")}</span>
              </td>
              <td className="px-3 py-2 text-center tabular-nums" title="Picks 🟢 (Derecha o Pierna de parlay) y ganancia apostando 1 unidad a cada uno">
                {tallyPct(r.green)}{" "}
                {r.green.n > 0 && (
                  <span className={`text-xs ${r.green.profit >= 0 ? "text-brand" : "text-danger"}`}>{fmtUnits(r.green.profit)}</span>
                )}
              </td>
              <td className="px-3 py-2 text-center tabular-nums">{r.brier === null ? "—" : r.brier.toFixed(3)}</td>
              <td
                className="px-3 py-2 text-center tabular-nums"
                title={
                  r.pinnacle.ours === null
                    ? "Aún no hay partidos terminados con cuota de Pinnacle guardada"
                    : `En esos mismos ${r.pinnacle.n} partidos, nuestro Brier fue ${r.pinnacle.ours.toFixed(3)}`
                }
              >
                {r.pinnacle.brier === null ? "—" : r.pinnacle.brier.toFixed(3)}{" "}
                {r.pinnacle.n > 0 && <span className="text-xs text-muted">({r.pinnacle.n})</span>}
              </td>
              <td className="px-3 py-2 text-center text-muted tabular-nums">{r.pending}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Calibración ──

const BUCKETS = ["<50", "50-60", "60-70", "70-80", "80+"];

function CalibrationTable({ rows }: { rows: CalibrationRow[] }) {
  const data = BUCKETS.map((b) => {
    const r = rows.filter((x) => x.bucket === b);
    const n = r.reduce((a, x) => a + x.n, 0);
    return {
      bucket: b,
      n,
      pred: n ? r.reduce((a, x) => a + x.predSum, 0) / n : null,
      real: n ? (r.reduce((a, x) => a + x.hits, 0) / n) * 100 : null,
    };
  }).filter((d) => d.n > 0);
  if (data.length === 0) return <Empty>Aún no hay partidos terminados para medir la calibración.</Empty>;
  return (
    <div className="overflow-x-auto rounded-lg border border-line border-l-4 border-l-brand/70">
      <table className="w-full min-w-[480px] border-collapse text-sm">
        <thead>
          <tr className="bg-card2 text-xs text-muted">
            <th className="px-3 py-2 text-left font-semibold">Rango</th>
            <th className="px-3 py-2 font-semibold">Partidos</th>
            <th className="px-3 py-2 font-semibold">% predicho</th>
            <th className="px-3 py-2 font-semibold">% real</th>
            <th className="px-3 py-2 font-semibold">Diferencia</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => {
            const diff = d.real! - d.pred!;
            // Con pocos partidos la diferencia es puro ruido: solo coloreamos desde 20.
            const color = d.n < 20 ? "text-muted" : Math.abs(diff) <= 5 ? "text-brand" : diff < 0 ? "text-danger" : "text-warn";
            return (
              <tr key={d.bucket} className="border-t border-line bg-card">
                <td className="px-3 py-2 font-semibold">{d.bucket === "<50" ? "Menos de 50 %" : `${d.bucket} %`}</td>
                <td className="px-3 py-2 text-center text-muted tabular-nums">{d.n}</td>
                <td className="px-3 py-2 text-center tabular-nums">{Math.round(d.pred!)}%</td>
                <td className="px-3 py-2 text-center font-bold tabular-nums">{Math.round(d.real!)}%</td>
                <td className={`px-3 py-2 text-center font-semibold tabular-nums ${color}`}>
                  {diff > 0 ? "+" : ""}
                  {Math.round(diff)} pts
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── SPA de Playdoit ───────────────────────────────────

async function SpaSection() {
  const [stats, model] = await Promise.all([
    getSpaStats().catch((err): SpaStats => {
      console.error("[aciertos spa]", err);
      return { leagues: [], bins: [] };
    }),
    getSpaModel().catch((err): SpaModel | null => {
      console.error("[aciertos spa modelo]", err);
      return null;
    }),
  ]);
  const totalRec = stats.leagues.reduce((a, l) => ({ n: a.n + l.rec.n, w: a.w + l.rec.wins }), { n: 0, w: 0 });
  const odds = stats.leagues.reduce((a, l) => ({ n: a.n + l.withOdds.n, p: a.p + l.withOdds.profit }), { n: 0, p: 0 });
  return (
    <section className="mt-10">
      <h2 className="mb-1 text-base font-bold text-warn">⚡ SPA (Súper Pago Anticipado)</h2>
      <p className="mb-3 text-xs text-muted">
        Se cobra si el equipo se pone 1 gol arriba en cualquier momento, aunque luego se lo empaten. Aquí comparamos el %
        que dio la app antes del partido contra lo que pasó: &quot;dije 55 %, ¿se cobró el 55 %?&quot;. Desde el 3 dic 2026.
      </p>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="SPA recomendado" value={pct(totalRec.w, totalRec.n)} detail={`${totalRec.w} de ${totalRec.n} se cobraron`} />
        <Stat
          label="Con momio de Playdoit"
          value={odds.n ? fmtUnits(odds.p) : "—"}
          detail={odds.n ? `${odds.n} apuestas de 1 unidad` : "Escribe el momio en la tabla de picks"}
        />
      </div>

      {stats.leagues.length > 0 ? (
        <div className="mb-4 overflow-x-auto rounded-lg border border-line border-l-4 border-l-warn/70">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="bg-card2 text-xs text-muted">
                <th className="px-3 py-2 text-left font-semibold">Liga</th>
                <th className="px-3 py-2 font-semibold">Partidos</th>
                <th className="px-3 py-2 font-semibold">% que dimos</th>
                <th className="px-3 py-2 font-semibold">% que se cobró</th>
                <th className="px-3 py-2 font-semibold">Recomendado cobrado</th>
                <th className="px-3 py-2 font-semibold">Ganancia (momio Playdoit)</th>
              </tr>
            </thead>
            <tbody>
              {stats.leagues.map((l) => (
                <tr key={l.leagueId} className="border-t border-line bg-card">
                  <td className="px-3 py-2 font-semibold">{leagueName(l.leagueId)}</td>
                  <td className="px-3 py-2 text-center text-muted tabular-nums">{l.n}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{Math.round(l.pred)}%</td>
                  <td className="px-3 py-2 text-center font-bold tabular-nums">{Math.round(l.real)}%</td>
                  <td className="px-3 py-2 text-center tabular-nums">
                    {pct(l.rec.wins, l.rec.n)} <span className="text-xs text-muted">(dimos {Math.round(l.rec.pred)}%)</span>
                  </td>
                  <td className="px-3 py-2 text-center tabular-nums">{l.withOdds.n ? `${fmtUnits(l.withOdds.profit)} (${l.withOdds.n})` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>Aún no termina ningún partido con SPA guardado. Se empieza a llenar con los partidos de hoy en adelante.</Empty>
      )}

      {stats.bins.length > 0 && (
        <>
          <h3 className="mt-4 mb-2 text-sm font-bold">Calibración del SPA (todas las ligas)</h3>
          <SpaBins bins={stats.bins} />
        </>
      )}

      {model && (
        <>
          <h3 className="mt-6 mb-1 text-sm font-bold">Prueba con temporadas pasadas</h3>
          <p className="mb-2 text-xs text-muted">
            Con los minutos de los goles de ESPN de los últimos 2 años, ya con la corrección que aprendió el modelo. Si
            &quot;% que dimos&quot; y &quot;% que se cobró&quot; están cerca, el SPA está bien calibrado desde el día uno.
          </p>
          <div className="overflow-x-auto rounded-lg border border-line border-l-4 border-l-warn/70">
            <table className="w-full min-w-[720px] border-collapse text-sm">
              <thead>
                <tr className="bg-card2 text-xs text-muted">
                  <th className="px-3 py-2 text-left font-semibold">Liga</th>
                  <th className="px-3 py-2 font-semibold">Partidos</th>
                  <th className="px-3 py-2 font-semibold">% que dimos</th>
                  <th className="px-3 py-2 font-semibold">% que se cobró</th>
                  <th className="px-3 py-2 font-semibold">Corrección aplicada</th>
                  <th className="px-3 py-2 font-semibold">¿Recomienda SPA?</th>
                </tr>
              </thead>
              <tbody>
                {ALL_LEAGUES.filter((l) => model.backtest[l.espn]).map((l) => {
                  const b = model.backtest[l.espn];
                  const sh = model.profiles[l.espn].shift;
                  const f = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`;
                  return (
                    <tr key={l.id} className="border-t border-line bg-card">
                      <td className="px-3 py-2 font-semibold">{leagueName(l.id)}</td>
                      <td className="px-3 py-2 text-center text-muted tabular-nums">{b.n}</td>
                      <td className="px-3 py-2 text-center tabular-nums">{Math.round(b.pred)}%</td>
                      <td className="px-3 py-2 text-center font-bold tabular-nums">{Math.round(b.real)}%</td>
                      <td className="px-3 py-2 text-center text-muted tabular-nums">
                        local {f(sh.home)} · visita {f(sh.away)} pts
                      </td>
                      <td className="px-3 py-2 text-center text-xs">
                        {l.observe
                          ? "👀 En observación"
                          : !l.spaCalibrate || spaReady(model, l.espn)
                            ? "✅ Sí"
                            : "👀 En calibración (100+ partidos y ±3 pts)"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function SpaBins({ bins }: { bins: SpaStats["bins"] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line border-l-4 border-l-warn/70">
      <table className="w-full min-w-[480px] border-collapse text-sm">
        <thead>
          <tr className="bg-card2 text-xs text-muted">
            <th className="px-3 py-2 text-left font-semibold">Rango</th>
            <th className="px-3 py-2 font-semibold">SPA</th>
            <th className="px-3 py-2 font-semibold">% que dimos</th>
            <th className="px-3 py-2 font-semibold">% que se cobró</th>
          </tr>
        </thead>
        <tbody>
          {bins.map((b) => (
            <tr key={b.from} className="border-t border-line bg-card">
              <td className="px-3 py-2 font-semibold">{`${b.from}–${b.from + 9} %`}</td>
              <td className="px-3 py-2 text-center text-muted tabular-nums">{b.n}</td>
              <td className="px-3 py-2 text-center tabular-nums">{Math.round(b.pred)}%</td>
              <td className="px-3 py-2 text-center font-bold tabular-nums">{Math.round(b.real)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SetupHelp() {
  return (
    <div className="rounded-lg border border-warn/50 bg-card p-4 text-sm">
      <p className="mb-2 font-bold text-warn">Falta conectar la base de datos</p>
      <p className="text-muted">
        Para guardar las predicciones hace falta una base de datos gratis de Neon. Pon su dirección en la variable{" "}
        <code className="text-text">DATABASE_URL</code> (en <code className="text-text">.env.local</code> y en Vercel) y
        reinicia la app.
      </p>
    </div>
  );
}

// ── Ayudantes ──

function sum(rows: SeasonStats[]): Omit<Row, "key" | "name" | "season"> {
  const settled = rows.reduce((a, r) => a + r.settled, 0);
  const brierRows = rows.filter((r) => r.brier !== null);
  const brierWeight = brierRows.reduce((a, r) => a + r.settled, 0);
  const c = (k: "alta" | "media" | "baja") => ({
    hits: rows.reduce((a, r) => a + r.conf[k].hits, 0),
    total: rows.reduce((a, r) => a + r.conf[k].total, 0),
  });
  return {
    settled,
    hits: rows.reduce((a, r) => a + r.hits, 0),
    pending: rows.reduce((a, r) => a + r.pending, 0),
    brier: brierWeight ? brierRows.reduce((a, r) => a + r.brier! * r.settled, 0) / brierWeight : null,
    conf: { alta: c("alta"), media: c("media"), baja: c("baja") },
    alerted: {
      hits: rows.reduce((a, r) => a + r.alerted.hits, 0),
      total: rows.reduce((a, r) => a + r.alerted.total, 0),
    },
    ou: addTally(rows.map((r) => r.ou)),
    spread: addTally(rows.map((r) => r.spread)),
    green: { ...addTally(rows.map((r) => r.green)), profit: rows.reduce((a, r) => a + r.green.profit, 0) },
    pinnacle: (() => {
      const pin = rows.filter((r) => r.pinnacle.n > 0);
      const n = pin.reduce((a, r) => a + r.pinnacle.n, 0);
      const avg = (k: "brier" | "ours") => (n ? pin.reduce((a, r) => a + r.pinnacle[k]! * r.pinnacle.n, 0) / n : null);
      return { n, brier: avg("brier"), ours: avg("ours") };
    })(),
  };
}

const LEAGUE_ORDER = SPORTS.flatMap((s) => s.leagues.map((l) => l.id));
function sortByLeague(rows: SeasonStats[]) {
  return [...rows].sort((a, b) => LEAGUE_ORDER.indexOf(a.leagueId) - LEAGUE_ORDER.indexOf(b.leagueId));
}

function leagueName(id: string) {
  return <LeagueName league={id} />;
}

function addTally(ts: Tally[]): Tally {
  return {
    n: ts.reduce((a, t) => a + t.n, 0),
    wins: ts.reduce((a, t) => a + t.wins, 0),
    pushes: ts.reduce((a, t) => a + t.pushes, 0),
  };
}

/** % de aciertos sin contar los push (apuesta devuelta). */
function tallyPct(t: Tally) {
  return pct(t.wins, t.n - t.pushes);
}

function tallyDetail(t: Tally, empty: string) {
  if (t.n === 0) return empty;
  return `${t.wins} de ${t.n - t.pushes}${t.pushes ? ` (+${t.pushes} push)` : ""}`;
}

/** Ganancia en unidades: +2.4 u / -1.0 u */
function fmtUnits(u: number) {
  return `${u >= 0 ? "+" : ""}${u.toFixed(1)} u`;
}

function pct(a: number, b: number) {
  return b ? `${Math.round((a / b) * 100)}%` : "—";
}

const dateFmt = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, day: "numeric", month: "short" });
function fmtDate(iso: string) {
  return dateFmt.format(new Date(iso));
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-lg border border-line bg-card p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="text-xl font-extrabold">{value}</div>
      <div className="text-xs text-muted">{detail}</div>
    </div>
  );
}

function TabLink({ href, active, children }: { href: string; active: boolean; children: string }) {
  return (
    <Link
      href={href}
      className={`rounded-full border px-3 py-1 text-sm ${
        active ? "border-brand bg-brand/15 font-semibold text-brand" : "border-line hover:bg-card2"
      }`}
    >
      {children}
    </Link>
  );
}
