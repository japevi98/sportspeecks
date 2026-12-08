import { after, connection } from "next/server";
import { ALL_LEAGUES, SPORTS, TIME_ZONE } from "@/lib/leagues";
import { getLiveMatches } from "@/lib/live-scores";
import { buildDailyParlays, todaysMatches } from "@/lib/parlay";
import { getModelPatch, getPatchHistory, runDailyPatch, type ModelPatch } from "@/lib/patch";
import { getLeagueData, type UpcomingMatch } from "@/lib/picks";
import type { PickLeg } from "@/lib/bet-pick";
import { getModelPulse, recordLeague } from "@/lib/tracker";
import { hasDb } from "@/lib/db";
import { toggleNhl, toggleObserve } from "../actions";
import { ParlayBox } from "./daily-parlay";
import { LiveCard } from "./live-results";
import { Empty, PicksGroup } from "./picks-table";
import { LeagueLogo } from "./league-logo";
import { UpdatedAt } from "./updated-at";

// Inicio: la mejor derecha del día, el parlay del día, lo que está en vivo, las
// notas del parche diario del modelo y los partidos de hoy.

const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);
const timeFmt = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
const dateFmt = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, weekday: "long", day: "numeric", month: "long" });

type Item = { leagueId: string; m: UpcomingMatch };

export async function HomeContent() {
  await connection(); // "hoy" depende de la hora real de cada visita
  const [patch, ...datas] = await Promise.all([getModelPatch(), ...ALL_LEAGUES.map((l) => getLeagueData(l.id))]);

  // Después de mandarte la página: guarda predicciones/resultados y corre el parche si todavía no corre hoy.
  after(async () => {
    await Promise.allSettled(ALL_LEAGUES.map((l) => recordLeague(l.id)));
    await runDailyPatch().catch((err) => console.error("[parche]", err));
  });

  const perLeague = ALL_LEAGUES.map((league, i) => {
    const d = datas[i];
    return { league, data: d.ok ? d : undefined };
  });
  const items = todaysMatches(perLeague.map(({ league, data }) => ({ league, upcoming: data?.upcoming ?? [] })));
  const live = (
    await Promise.all(perLeague.map(async ({ league, data }) => (data ? (await getLiveMatches(league, data)).map((m) => ({ league, m })) : [])))
  ).flat();

  // La liga con los datos más viejos manda: así la hora nunca promete más de lo que hay.
  const oldest = datas.map((d) => d.updatedAt).sort()[0];

  return (
    <>
      {oldest && <UpdatedAt iso={oldest} />}
      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <BestStraight items={items} />
        <HomeParlay items={items} patch={patch} />
      </div>

      {live.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-2 flex items-center gap-2 text-base font-bold text-danger">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" /> En vivo ahora
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            {live.map(({ league, m }) => (
              <LiveCard key={`${league.id}-${m.id}`} league={league} m={m} showLeague />
            ))}
          </div>
        </section>
      )}

      <PatchNotes patch={patch} />

      <h2 className="mt-8 mb-2 text-lg font-extrabold">Partidos de hoy</h2>
      {items.length === 0 ? (
        <Empty>Ya no quedan partidos por jugarse hoy. Revisa «Próximos 3 días».</Empty>
      ) : (
        perLeague.map(({ league }) => {
          const today = items.filter((x) => x.leagueId === league.id).map((x) => x.m);
          return today.length ? <PicksGroup key={league.id} league={league} matches={today} showLeagueLink /> : null;
        })
      )}
    </>
  );
}

// ── 1) La mejor derecha del día ─────────────────────────

function BestStraight({ items }: { items: Item[] }) {
  // Las ligas en modo observación (👀) no entran
  const legs = items.filter((x) => !x.m.observe).flatMap(({ leagueId, m }) =>
    (m.pick?.options ?? []).filter((l) => !l.blocked && l.odds !== undefined).map((leg) => ({ leagueId, m, leg })),
  );
  const derechas = legs.filter((x) => x.leg.grade === "derecha").sort((a, b) => (b.leg.ev ?? 0) - (a.leg.ev ?? 0));
  const best = derechas[0];
  // Si no hay derecha: lo más cercano (🟢 de parlay o 🟡 caro), el más probable.
  const near = best
    ? undefined
    : legs.filter((x) => x.leg.grade === "parlay" || x.leg.grade === "caro").sort((a, b) => b.leg.prob - a.leg.prob)[0];

  return (
    <section className="rounded-lg border border-line border-l-4 border-l-brand bg-card p-3">
      <h2 className="text-base font-bold text-brand">💵 Derecha del día</h2>
      <p className="mb-2 text-xs text-muted">
        La apuesta sencilla 🟢 (momio -170 o mejor y 66 %+) con más valor de hoy, de los partidos que no han empezado.
      </p>
      {best ? (
        <LegCard x={best} />
      ) : (
        <>
          <p className="text-sm text-muted">Hoy no hay ninguna 🟢 Derecha. Mejor no forzarla.</p>
          {near && (
            <div className="mt-2">
              <div className="mb-1 text-xs text-muted">Lo más cercano (no cumple para derecha):</div>
              <LegCard x={near} />
            </div>
          )}
        </>
      )}
      {derechas.length > 1 && (
        <div className="mt-2 text-xs text-muted">
          Otras derechas hoy:{" "}
          {derechas
            .slice(1, 4)
            .map((x) => `${x.leg.label} ${fmtOdds(x.leg.odds!)} (${x.leg.prob}%)`)
            .join(" · ")}
        </div>
      )}
    </section>
  );
}

function LegCard({ x }: { x: { leagueId: string; m: UpcomingMatch; leg: PickLeg } }) {
  const { m, leg } = x;
  return (
    <div className="rounded-md border border-line bg-card2 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded px-2 py-0.5 text-lg font-extrabold tabular-nums ${leg.grade === "caro" ? "bg-warn text-black" : "bg-brand text-black"}`}>
          {leg.prob}%
        </span>
        <span className="text-lg font-bold">{leg.label}</span>
        <span className="text-muted tabular-nums">{fmtOdds(leg.odds!)}</span>
        {leg.tag === "valor" && <span title="EV ≥ 5 % y cerca de lo que dice la casa">💰</span>}
      </div>
      <div className="mt-1 text-xs text-muted">
        <LeagueLogo league={x.leagueId} size={14} /> {m.home} vs {m.away} · {timeFmt.format(Date.parse(m.kickoff))}
        {leg.marketProb !== undefined && ` · casa ${leg.marketProb}%`}
        {leg.ev !== undefined && ` · EV ${leg.ev > 0 ? "+" : ""}${Math.round(leg.ev * 100)}%`}
        {leg.valeSi !== undefined && ` · vale si ${fmtOdds(leg.valeSi)} o mejor`}
      </div>
      {m.alerts.length > 0 && <div className="mt-1 text-xs font-semibold text-warn">⚠️ Hay alertas de bajas: revísalas antes.</div>}
    </div>
  );
}

// ── 2) El parlay del día (3–4 piernas) ──────────────────

function HomeParlay({ items, patch }: { items: Item[]; patch: ModelPatch }) {
  const pool = (patch.nhlEnabled ? items : items.filter((x) => x.leagueId !== "nhl")).filter((x) => !x.m.observe);
  const { optional } = buildDailyParlays(pool);
  return (
    <section className="rounded-lg border border-line border-l-4 border-l-brand bg-card p-3">
      <h2 className="text-base font-bold text-brand">🎟️ Parlay del día</h2>
      <p className="mb-2 text-xs text-muted">
        3–4 piernas 🟢 de partidos de hoy, una por partido{patch.nhlEnabled ? "" : ", sin NHL"}. La probabilidad combinada es la
        multiplicación de cada pierna: juntas se ganan menos que solas.
      </p>
      <ParlayBox
        title="🎲 3–4 piernas"
        subtitle="Las 🟢 (Derecha o Pierna de parlay) más probables de hoy"
        parlay={optional}
        empty={`Hoy no hay al menos 3 piernas 🟢 (${pool.length} partidos de hoy por jugarse). Mejor no forzarlo.`}
      />
    </section>
  );
}

// ── 3) Notas del parche diario ──────────────────────────

async function PatchNotes({ patch }: { patch: ModelPatch }) {
  if (!hasDb()) return null;
  const [history, pulse] = await Promise.all([
    getPatchHistory(),
    getModelPulse().catch((err) => {
      console.error("[pulso]", err);
      return null;
    }),
  ]);
  const changed = ALL_LEAGUES.filter((l) => {
    const p = patch.leagues[l.id];
    return p && (p.weight !== 0.5 || p.spread !== 0 || p.total !== 0);
  });

  return (
    <section className="rounded-lg border border-line border-l-4 border-l-warn bg-card p-3">
      <h2 className="text-base font-bold text-warn">🛠️ Notas del parche del modelo</h2>
      <p className="mb-3 text-xs text-muted">
        Cada día, después de las 4 AM, el modelo revisa sus aciertos y fallos de los últimos 45 días de cada liga y se
        ajusta solo: la mezcla modelo/Pinnacle del 1X2, y los % de hándicaps y over/unders. Aquí te dice qué cambió.
      </p>

      {history.length === 0 ? (
        <p className="text-sm text-muted">El primer parche corre mañana a las 4 AM (hora de Mérida).</p>
      ) : (
        <div className="space-y-3">
          {history.slice(0, 3).map((h, i) => (
            <div key={h.date} className={i > 0 ? "opacity-70" : ""}>
              <div className="text-xs font-bold text-muted uppercase">
                {i === 0 ? "Hoy · " : ""}
                {dateFmt.format(Date.parse(`${h.date}T12:00:00Z`))}
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
                {h.notes.map((n, j) => (
                  <li key={j}>{n}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {changed.length > 0 && (
        <div className="mt-3 text-xs text-muted">
          Ajustes vigentes:{" "}
          {changed
            .map((l) => {
              const p = patch.leagues[l.id];
              const parts = [`${Math.round(p.weight * 100)}/${Math.round((1 - p.weight) * 100)}`];
              if (p.spread) parts.push(`hándicap ${p.spread > 0 ? "+" : ""}${p.spread}`);
              if (p.total) parts.push(`O/U ${p.total > 0 ? "+" : ""}${p.total}`);
              const shared = p.from && Object.values(p.from).includes("deporte") ? " (con datos de todo su deporte)" : "";
              return `${l.name} ${parts.join(", ")}${shared}`;
            })
            .join(" · ")}
        </div>
      )}

      {(patch.nhlReady || patch.nhlEnabled) && (
        <form action={toggleNhl} className="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-card2 p-2 text-sm">
          <span>🏒 {patch.nhlEnabled ? "La NHL está en el parlay." : "La NHL ya cumple para el parlay."}</span>
          <input type="hidden" name="on" value={patch.nhlEnabled ? "0" : "1"} />
          <button type="submit" className="rounded-full border border-brand px-3 py-0.5 font-semibold text-brand hover:bg-brand/15">
            {patch.nhlEnabled ? "Sacarla del parlay" : "Activar NHL en el parlay"}
          </button>
        </form>
      )}

      {ALL_LEAGUES.filter((l) => l.observe && (patch.observeReady?.[l.id] || patch.observeOn?.[l.id])).map((l) => {
        const on = Boolean(patch.observeOn?.[l.id]);
        return (
          <form key={l.id} action={toggleObserve} className="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-card2 p-2 text-sm">
            <span>👀 {on ? `${l.name} ya recomienda.` : `${l.name} ya cumple para recomendar.`}</span>
            <input type="hidden" name="league" value={l.id} />
            <input type="hidden" name="on" value={on ? "0" : "1"} />
            <button type="submit" className="rounded-full border border-brand px-3 py-0.5 font-semibold text-brand hover:bg-brand/15">
              {on ? "Regresarla a observación" : "Activar recomendaciones"}
            </button>
          </form>
        );
      })}

      {pulse && <Pulse pulse={pulse} />}
    </section>
  );
}

function Pulse({ pulse }: { pulse: Awaited<ReturnType<typeof getModelPulse>> }) {
  const rows = pulse.sports.filter((s) => s.week.settled > 0 || s.season.settled > 0);
  if (rows.length === 0) return null;
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  const tally = (t: { wins: number; n: number; pushes: number }) =>
    t.n - t.pushes > 0 ? `${pct(t.wins, t.n - t.pushes)} (${t.wins}/${t.n - t.pushes})` : "—";
  return (
    <div className="mt-4">
      <div className="mb-1 text-xs font-bold text-muted uppercase">Aciertos de los últimos 7 días</div>
      <div className="overflow-x-auto rounded-md border border-line">
        <table className="w-full min-w-[640px] border-collapse text-sm">
          <thead>
            <tr className="bg-card2 text-xs text-muted">
              <th className="px-3 py-1.5 text-left font-semibold">Deporte</th>
              <th className="px-3 py-1.5 font-semibold">1X2</th>
              <th className="px-3 py-1.5 font-semibold">Over/Under</th>
              <th className="px-3 py-1.5 font-semibold">Hándicap</th>
              <th className="px-3 py-1.5 font-semibold">Picks 🟢</th>
              <th className="px-3 py-1.5 font-semibold">1X2 temporada</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const sport = SPORTS.find((x) => x.id === s.sportId)!;
              const g = s.week.green;
              return (
                <tr key={s.sportId} className="border-t border-line">
                  <td className="px-3 py-1.5 font-semibold">
                    {sport.emoji} {sport.name}
                  </td>
                  <td className="px-3 py-1.5 text-center tabular-nums">
                    {s.week.settled ? `${pct(s.week.hits, s.week.settled)} (${s.week.hits}/${s.week.settled})` : "—"}
                  </td>
                  <td className="px-3 py-1.5 text-center tabular-nums">{tally(s.week.ou)}</td>
                  <td className="px-3 py-1.5 text-center tabular-nums">{tally(s.week.spread)}</td>
                  <td className="px-3 py-1.5 text-center tabular-nums">
                    {tally(g)}{" "}
                    {g.n > 0 && (
                      <span className={`text-xs ${g.profit >= 0 ? "text-brand" : "text-danger"}`}>
                        {g.profit >= 0 ? "+" : ""}
                        {g.profit.toFixed(1)} u
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-center text-muted tabular-nums">{pct(s.season.hits, s.season.settled)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-1 text-[11px] text-muted">
        {pulse.lastSettled && <>Último partido calificado: {timeFmt.format(Date.parse(pulse.lastSettled))} · </>}
        {pulse.newResults24h} resultados nuevos en 24 h. O/U y picks 🟢 cuentan desde el 1 dic 2026; hándicap, desde el 2 dic.
      </div>
    </div>
  );
}

