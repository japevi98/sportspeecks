import type { Metadata } from "next";
import { Suspense } from "react";
import { getBankroll, listBets, type Bet } from "@/lib/bets";
import { hasDb } from "@/lib/db";
import { ALL_LEAGUES, getLeague, SPORTS, TIME_ZONE } from "@/lib/leagues";
import { expectedValue, toAmerican } from "@/lib/odds";
import { getLeagueData } from "@/lib/picks";
import { PageHeader } from "../_components/page-header";
import { Empty } from "../_components/picks-table";
import { LoadingTable, Private } from "../_components/private";
import { LeagueLogo } from "../_components/league-logo";
import { changeBetStatus, markManualPick, removeBet, removeManualPick, saveBankroll } from "./actions";
import { BetForm, type MatchOption } from "./bet-form";
import { LegacyImport } from "./legacy-import";
import { ManualPickForm } from "./manual-pick-form";
import { compareManualVsModel, listManualPicks, MARKET_LABEL, settleManualPicks, type CompareRow, type ManualPick } from "@/lib/manual-picks";

export const metadata: Metadata = { title: "Tracker de apuestas · Sports Peecks" };

// Fase 4: tracker de apuestas con cuota de Playdoit, EV y Kelly.
export default function TrackerPage() {
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <PageHeader
        title="📒 Tracker de apuestas"
        subtitle="Registra tus apuestas, mide si tienen valor (EV) y sigue tu banca"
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
  if (!hasDb()) {
    return <Empty>Falta conectar la base de datos (DATABASE_URL). Revisa la pestaña Aciertos del modelo.</Empty>;
  }

  let bets: Bet[], bankroll: number;
  try {
    [bets, bankroll] = await Promise.all([listBets(), getBankroll()]);
  } catch (err) {
    console.error("[apuestas]", err);
    return <Empty>⚠️ No se pudo conectar con la base de datos. Intenta de nuevo en un minuto.</Empty>;
  }

  const matches = await upcomingMatches();

  // Picks manuales: primero se califican solos los que ya terminaron; si la tabla falla, la sección no sale.
  let manualPicks: ManualPick[] = [], compare: CompareRow[] = [];
  try {
    await settleManualPicks();
    manualPicks = await listManualPicks();
    compare = await compareManualVsModel(manualPicks);
  } catch (err) {
    console.error("[picks manuales]", err);
  }

  // ── Números de la banca ──
  const settled = bets.filter((b) => b.status === "ganada" || b.status === "perdida");
  const won = settled.filter((b) => b.status === "ganada").length;
  const profit = bets.reduce((a, b) => a + b.profit, 0);
  const staked = settled.reduce((a, b) => a + b.stake, 0);
  const pending = bets.filter((b) => b.status === "pendiente");
  const current = bankroll + profit;

  return (
    <>
      <LegacyImport />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Banca actual" value={money(current)} tone={profit >= 0 ? "good" : "bad"} />
        <Stat label="Ganancia neta" value={`${profit >= 0 ? "+" : ""}${money(profit)}`} tone={profit >= 0 ? "good" : "bad"} />
        <Stat label="ROI" value={staked ? `${((profit / staked) * 100).toFixed(1)}%` : "—"} detail="ganancia ÷ lo apostado" />
        <Stat label="% de aciertos" value={settled.length ? `${Math.round((won / settled.length) * 100)}%` : "—"} detail={`${won} de ${settled.length}`} />
        <Stat
          label="Pendientes"
          value={String(pending.length)}
          detail={`${money(pending.reduce((a, b) => a + b.stake, 0))} en juego`}
        />
      </div>

      <BankrollChart bets={bets} start={bankroll} />

      <form action={saveBankroll} className="mb-6 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Banca inicial:</span>
        <input
          name="bankroll"
          defaultValue={bankroll}
          inputMode="decimal"
          className="w-28 rounded-lg border border-line bg-card2 px-2 py-1"
        />
        <button className="rounded-lg border border-line px-3 py-1 hover:bg-card2">Guardar</button>
        <span className="text-xs text-muted">(con esto se calcula el monto sugerido de Kelly)</span>
      </form>

      <div className="mb-8">
        <BetForm matches={matches} bankroll={Math.max(0, Math.round(current))} />
      </div>

      <ManualSection picks={manualPicks} compare={compare} matches={matches} />

      <h2 className="mb-2 text-base font-bold text-brand">Historial</h2>
      {bets.length === 0 ? (
        <Empty>Todavía no registras apuestas.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line border-l-4 border-l-brand/70">
          <table className="w-full min-w-[820px] border-collapse text-sm">
            <thead>
              <tr className="bg-card2 text-xs text-muted">
                <th className="px-3 py-2 text-left font-semibold">Partido · selección</th>
                <th className="px-3 py-2 font-semibold">Cuota</th>
                <th className="px-3 py-2 font-semibold">Monto</th>
                <th className="px-3 py-2 font-semibold">Modelo · EV</th>
                <th className="px-3 py-2 font-semibold">Resultado</th>
                <th className="px-3 py-2 font-semibold">Ganancia</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {bets.map((b) => (
                <BetRow key={b.id} b={b} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">
        Las apuestas Local / Empate / Visitante hechas desde la app se marcan solas como ganadas o perdidas cuando
        termina el partido. Las manuales las marcas tú.
      </p>
    </>
  );
}

function BetRow({ b }: { b: Bet }) {
  const league = b.leagueId ? getLeague(b.leagueId) : undefined;
  const ev = b.modelProb !== null ? expectedValue(b.modelProb, b.odds) : null;
  const statusStyle: Record<Bet["status"], string> = {
    pendiente: "bg-card2 text-muted",
    ganada: "bg-brand text-black",
    perdida: "bg-danger text-white",
    nula: "bg-muted/30 text-text",
  };
  return (
    <tr className="border-t border-line bg-card align-top">
      <td className="px-3 py-2">
        <div className="font-semibold">{b.match}</div>
        <div className="text-xs text-muted">
          {league && (
            <>
              <LeagueLogo league={league} size={12} /> {league.name} ·{" "}
            </>
          )}
          <b className="text-text">{b.selection}</b>
          {b.kickoff ? ` · ${fmtDate(b.kickoff)}` : ""}
          {b.source === "legacy" ? " · importada" : ""}
        </div>
        {b.alert && <div className="text-xs text-warn">⚠️ {b.alert}</div>}
      </td>
      <td className="px-3 py-2 text-center whitespace-nowrap tabular-nums">
        {b.odds.toFixed(2)} <span className="text-xs text-muted">({toAmerican(b.odds)})</span>
      </td>
      <td className="px-3 py-2 text-center tabular-nums">{money(b.stake)}</td>
      <td className="px-3 py-2 text-center whitespace-nowrap tabular-nums">
        {b.modelProb !== null ? `${Math.round(b.modelProb * 100)}%` : "—"}
        {ev !== null && (
          <span className={`ml-1 text-xs font-bold ${ev > 0 ? "text-brand" : "text-danger"}`}>
            {ev > 0 ? "+" : ""}
            {(ev * 100).toFixed(0)}%
          </span>
        )}
      </td>
      <td className={`w-36 px-2 py-2 text-center ${statusStyle[b.status]}`}>
        {b.status === "pendiente" ? (
          <div className="flex justify-center gap-1">
            <StatusButton id={b.id} status="ganada" label="✓" title="Ganada" />
            <StatusButton id={b.id} status="perdida" label="✗" title="Perdida" />
            <StatusButton id={b.id} status="nula" label="∅" title="Nula (se devuelve)" />
          </div>
        ) : (
          <form action={changeBetStatus} className="flex items-center justify-center gap-1">
            <input type="hidden" name="id" value={b.id} />
            <input type="hidden" name="status" value="pendiente" />
            <span className="font-bold capitalize">{b.status}</span>
            <button title="Regresar a pendiente" className="text-xs opacity-60 hover:opacity-100">
              ↺
            </button>
          </form>
        )}
      </td>
      <td
        className={`px-3 py-2 text-center font-bold tabular-nums ${b.profit > 0 ? "text-brand" : b.profit < 0 ? "text-danger" : "text-muted"}`}
      >
        {b.status === "pendiente" ? "—" : `${b.profit > 0 ? "+" : ""}${money(b.profit)}`}
      </td>
      <td className="px-2 py-2 text-center">
        <form action={removeBet}>
          <input type="hidden" name="id" value={b.id} />
          <button title="Borrar apuesta" className="text-muted hover:text-danger">
            🗑
          </button>
        </form>
      </td>
    </tr>
  );
}

function StatusButton({ id, status, label, title }: { id: number; status: string; label: string; title: string }) {
  return (
    <form action={changeBetStatus}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <button title={title} className="rounded border border-line bg-card px-2 py-0.5 text-text hover:bg-card2">
        {label}
      </button>
    </form>
  );
}

/** Gráfica de la banca: un punto por cada apuesta resuelta, en orden. */
function BankrollChart({ bets, start }: { bets: Bet[]; start: number }) {
  const settled = bets
    .filter((b) => b.status !== "pendiente")
    .sort((a, b) => (a.settledAt ?? a.createdAt).localeCompare(b.settledAt ?? b.createdAt));
  if (settled.length < 2) return null;

  const points = [start];
  for (const b of settled) points.push(points[points.length - 1] + b.profit);
  const W = 600, H = 140, P = 6;
  const min = Math.min(...points), max = Math.max(...points);
  const span = max - min || 1;
  const x = (i: number) => P + (i / (points.length - 1)) * (W - 2 * P);
  const y = (v: number) => H - P - ((v - min) / span) * (H - 2 * P);
  const path = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const up = points[points.length - 1] >= start;

  return (
    <div className="mb-6 rounded-lg border border-line bg-card p-3">
      <div className="mb-1 flex justify-between text-xs text-muted">
        <span>Banca ({settled.length} apuestas resueltas)</span>
        <span>
          mín {money(min)} · máx {money(max)}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full" preserveAspectRatio="none" role="img" aria-label="Gráfica de la banca">
        <line x1={P} x2={W - P} y1={y(start)} y2={y(start)} stroke="var(--border)" strokeDasharray="4 4" />
        <path d={path} fill="none" stroke={up ? "var(--green)" : "var(--red)"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

/** Partidos próximos de todas las ligas, para el selector de la calculadora. */
async function upcomingMatches(): Promise<MatchOption[]> {
  const all = await Promise.all(ALL_LEAGUES.map(async (l) => ({ l, data: await getLeagueData(l.id) })));
  return all.flatMap(({ l, data }) =>
    data.ok
      ? data.upcoming.map((m) => ({
          key: `${l.id}|${m.id}`,
          league: l.name,
          label: `${m.home} vs ${m.away} · ${m.date}`,
          home: m.home,
          away: m.away,
          hp: m.hp,
          dp: m.dp,
          ap: m.ap,
          alerts: m.alerts.map((a) => `${a.side === "home" ? m.home : m.away}: ${a.text}`),
        }))
      : [],
  );
}

// ── Picks manuales (plan v0.5, punto 5) ──

const pct = (x: { n: number; wins: number }) => (x.n ? `${Math.round((x.wins / x.n) * 100)}%` : "—");
const sportLabel = (id: string) => {
  const s = SPORTS.find((x) => x.id === id);
  return s ? `${s.emoji} ${s.name}` : id;
};
const RESULT_TEXT: Record<string, { label: string; cls: string }> = {
  win: { label: "Ganó", cls: "bg-brand text-black" },
  lose: { label: "Perdió", cls: "bg-danger text-white" },
  push: { label: "Nula", cls: "bg-muted/30 text-text" },
};

function ManualSection({ picks, compare, matches }: { picks: ManualPick[]; compare: CompareRow[]; matches: MatchOption[] }) {
  return (
    <section className="mb-8 space-y-3">
      <h2 className="text-base font-bold text-pick">✍️ Mis picks vs el modelo</h2>
      <ManualPickForm matches={matches} />

      {compare.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="bg-card2 text-xs text-muted">
                <th className="px-3 py-2 text-left font-semibold">Deporte · mercado</th>
                <th className="px-3 py-2 font-semibold text-pick">Tus picks</th>
                <th className="px-3 py-2 font-semibold" title="Lo que hizo el modelo en esos mismos partidos y mercado">Modelo, mismos partidos</th>
                <th className="px-3 py-2 font-semibold" title="Todos los partidos calificados de ese deporte y mercado desde tu primer pick">Modelo en general</th>
              </tr>
            </thead>
            <tbody>
              {compare.map((c) => {
                const mine = c.mine.n ? c.mine.wins / c.mine.n : null, same = c.same.n ? c.same.wins / c.same.n : null;
                const better = mine !== null && same !== null ? (mine > same ? "tú" : mine < same ? "modelo" : null) : null;
                return (
                  <tr key={`${c.sport}|${c.market}`} className="border-t border-line bg-card text-center">
                    <td className="px-3 py-2 text-left">
                      {sportLabel(c.sport)} · {MARKET_LABEL[c.market]}
                    </td>
                    <td className={`px-3 py-2 tabular-nums ${better === "tú" ? "font-bold text-brand" : ""}`}>
                      {pct(c.mine)} <span className="text-xs text-muted">({c.mine.wins}/{c.mine.n})</span>
                    </td>
                    <td className={`px-3 py-2 tabular-nums ${better === "modelo" ? "font-bold text-brand" : ""}`}>
                      {c.same.n ? (
                        <>
                          {pct(c.same)} <span className="text-xs text-muted">({c.same.wins}/{c.same.n})</span>
                        </>
                      ) : (
                        <span className="text-xs text-muted">{c.market === "prop" || c.market === "otro" ? "el modelo no guarda este mercado" : "—"}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {c.general.n ? (
                        <>
                          {pct(c.general)} <span className="text-xs text-muted">({c.general.wins}/{c.general.n})</span>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="bg-card px-3 py-2 text-xs text-muted">
            Las nulas no cuentan. Con menos de ~30 picks por renglón la diferencia todavía puede ser suerte.
          </p>
        </div>
      )}

      {picks.length > 0 && (
        <ul className="space-y-1.5">
          {picks.map((p) => {
            const res = p.result ? RESULT_TEXT[p.result] : null;
            const canMark = !p.result && (!p.eventId || p.market === "prop" || p.market === "otro");
            return (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-card px-3 py-2 text-sm">
                <div className="min-w-0">
                  <div>
                    <b>{p.pick}</b> <span className="text-xs text-muted">· {MARKET_LABEL[p.market]} · {p.odds.toFixed(2)} ({toAmerican(p.odds)})</span>
                  </div>
                  <div className="text-xs text-muted">
                    {sportLabel(p.sport)} · {p.match}
                    {p.kickoff ? ` · ${fmtDate(p.kickoff)}` : ""}
                    {p.model && <> · modelo: {RESULT_TEXT[p.model].label.toLowerCase()}</>}
                  </div>
                  {p.reason && <div className="text-xs italic text-muted">“{p.reason}”</div>}
                </div>
                <div className="flex items-center gap-1">
                  {res ? (
                    <form action={markManualPick} className="flex items-center gap-1">
                      <input type="hidden" name="id" value={p.id} />
                      <input type="hidden" name="result" value="pendiente" />
                      <span className={`rounded px-2 py-0.5 text-xs font-bold ${res.cls}`}>{res.label}</span>
                      <button title="Regresar a pendiente" className="text-xs opacity-60 hover:opacity-100">
                        ↺
                      </button>
                    </form>
                  ) : canMark ? (
                    ([
                      ["win", "✓", "Ganó"],
                      ["lose", "✗", "Perdió"],
                      ["push", "∅", "Nula"],
                    ] as const).map(([r, label, title]) => (
                      <form key={r} action={markManualPick}>
                        <input type="hidden" name="id" value={p.id} />
                        <input type="hidden" name="result" value={r} />
                        <button title={title} className="rounded border border-line px-2 py-0.5 hover:bg-card2">
                          {label}
                        </button>
                      </form>
                    ))
                  ) : (
                    <span className="text-xs text-muted">se califica solo al terminar</span>
                  )}
                  <form action={removeManualPick}>
                    <input type="hidden" name="id" value={p.id} />
                    <button title="Borrar pick" className="ml-1 text-muted hover:text-danger">
                      🗑
                    </button>
                  </form>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ── Piezas pequeñas ──

function Stat({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-lg border border-line bg-card p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`text-xl font-extrabold ${tone === "good" ? "text-brand" : tone === "bad" ? "text-danger" : ""}`}>
        {value}
      </div>
      {detail && <div className="text-xs text-muted">{detail}</div>}
    </div>
  );
}

function money(n: number) {
  const s = Math.abs(n).toLocaleString("es-MX", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return `${n < 0 ? "-" : ""}$${s}`;
}

const dateFmt = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
function fmtDate(iso: string) {
  return dateFmt.format(new Date(iso));
}
