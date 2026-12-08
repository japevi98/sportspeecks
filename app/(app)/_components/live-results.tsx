import type { League } from "@/lib/leagues";
import { legNow, liveCalc } from "@/lib/live";
import type { LiveMatch } from "@/lib/live-scores";
import type { FinishedMatch } from "@/lib/picks";
import type { SavedLeg, SavedPrediction } from "@/lib/tracker";
import { LegResultCell, ResultBadge } from "./leg-result";
import { Teams, Th } from "./picks-table";
import { LeagueName } from "./league-logo";

// "En vivo" (arriba de los picks de cada liga) y "Resultados recientes" (abajo),
// los dos con lo que había dicho el modelo antes del partido.

const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);
const pctOf = (p: SavedPrediction) => (p.rec === "Local" ? p.hp : p.rec === "Empate" ? p.dp : p.ap);

// ── En vivo ─────────────────────────────────────────────

export function LiveGroup({ league, matches }: { league: League; matches: LiveMatch[] }) {
  if (matches.length === 0) return null;
  return (
    <section className="mb-8">
      <h2 className="mb-1 flex items-center gap-2 text-base font-bold text-danger">
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" /> En vivo
        <span className="text-xs font-normal text-muted">
          {matches.length} {matches.length === 1 ? "partido" : "partidos"}
        </span>
      </h2>
      <p className="mb-2 text-xs text-muted">
        Marcador fresco de ESPN (recarga la página para actualizar). «Ahora» es el modelo recalculado con el marcador y el
        tiempo que falta. No hay momios en vivo gratis: compara el <b>momio justo</b> con el de tu casa; si tu casa paga
        igual o más que «vale si», hay valor.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        {matches.map((m) => (
          <LiveCard key={m.id} league={league} m={m} />
        ))}
      </div>
    </section>
  );
}

export function LiveCard({ league, m, showLeague = false }: { league: League; m: LiveMatch; showLeague?: boolean }) {
  const pre = m.pre;
  const ok = Number.isFinite(m.homeScore) && Number.isFinite(m.awayScore);
  const calc =
    pre && ok
      ? liveCalc({
          espnPath: league.espn,
          homeName: m.home,
          awayName: m.away,
          hs: m.homeScore,
          as: m.awayScore,
          period: m.period,
          clock: m.clock,
          detail: m.detail,
          pre,
          totalLine: pre.total?.line ?? null,
        })
      : undefined;
  const soccer = league.kind === "soccer";
  return (
    <div className="rounded-lg border border-line border-l-4 border-l-danger bg-card p-3">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          {showLeague && (
            <div className="text-[11px] text-muted">
              <LeagueName league={league} size={14} />
            </div>
          )}
          <Teams home={m.home} away={m.away} homeLogo={m.homeLogo} awayLogo={m.awayLogo} homePos={m.homePos} awayPos={m.awayPos} />
          <div className="text-xs font-semibold text-danger">● {calc?.minute || m.detail}</div>
        </div>
        <div className="text-2xl font-extrabold tabular-nums">{m.score}</div>
      </div>

      {!pre ? (
        <p className="text-xs text-muted">No hay predicción guardada de antes del partido.</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
          {/* Antes del partido */}
          <div className="rounded-md bg-card2 p-2">
            <div className="mb-1 font-bold text-muted">Antes del partido</div>
            <div className="tabular-nums">
              {soccer ? `L ${pre.hp} · E ${pre.dp} · V ${pre.ap}` : `L ${pre.hp} · V ${pre.ap}`}
            </div>
            <LegNowLine title="Pick recomendado" pick leg={pre.side} hs={m.homeScore} as={m.awayScore} soccer={soccer} />
            <LegNowLine title="O/U" leg={pre.total} hs={m.homeScore} as={m.awayScore} soccer={soccer} />
          </div>
          {/* Ahora */}
          {calc && (
            <div className="rounded-md bg-card2 p-2">
              <div className="mb-1 font-bold text-muted">Ahora (en vivo)</div>
              <div className="tabular-nums">
                {soccer ? `L ${calc.hp} · E ${calc.dp} · V ${calc.ap}` : `L ${calc.hp} · V ${calc.ap}`}
              </div>
              {calc.total && (
                <div className="tabular-nums text-muted">
                  Más de {calc.total.line}: {Math.round(calc.total.over * 100)}%
                </div>
              )}
              {calc.pick ? (
                <div className="mt-1 rounded bg-brand/15 px-1.5 py-1 text-brand">
                  <div className="font-bold">
                    ⚡ Pick en vivo: {calc.pick.label} · {calc.pick.prob}%
                  </div>
                  <div className="text-text">
                    Momio justo {fmtOdds(calc.pick.fair)} · vale si tu casa paga{" "}
                    <b>{fmtOdds(calc.pick.valeSi)}</b> o mejor
                  </div>
                </div>
              ) : (
                <div className="mt-1 text-muted">Sin pick en vivo: nada llega a 66 % (o ya está decidido).</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Un pick de antes del partido y cómo va con el marcador actual. */
function LegNowLine({ title, leg, hs, as, soccer, pick = false }: { title: string; leg: SavedLeg | null; hs: number; as: number; soccer: boolean; pick?: boolean }) {
  if (!leg) return null;
  const now = Number.isFinite(hs) && Number.isFinite(as) ? legNow(leg, hs, as) : null;
  // Un "Más de" que ya pasó la línea ya está ganado; un "Menos de" que la pasó, perdido.
  const locked = leg.market === "total" && leg.line !== null && hs + as > leg.line;
  const text = !now
    ? ""
    : locked
      ? leg.kind === "over"
        ? "ya ganó"
        : "ya perdió"
      : now === "win"
        ? "va ganando"
        : now === "push"
          ? "va empatada"
          : soccer || leg.market !== "ml"
            ? "va perdiendo"
            : "va abajo";
  const cls = now === "win" || (locked && leg.kind === "over") ? "text-brand" : now === "push" ? "text-muted" : "text-danger";
  return (
    <div className="mt-0.5">
      <span className={pick ? "font-semibold text-pick" : "text-muted"}>{title}:</span> {!leg.isPick && "🔴 "}
      {leg.label}
      {leg.prob !== null && ` ${leg.prob}%`}
      {leg.odds !== null && <span className="text-muted"> {fmtOdds(leg.odds)}</span>}
      {text && <span className={`ml-1 font-semibold ${cls}`}>· {text}</span>}
    </div>
  );
}

// ── Resultados recientes ────────────────────────────────

const MAX_RESULTS = 20;

export function ResultsGroup({ matches, saved }: { matches: FinishedMatch[]; saved: Map<string, SavedPrediction> }) {
  const done = matches.filter((m) => m.status === "final").slice(0, MAX_RESULTS);
  if (done.length === 0) return null;

  // Resumen de la jornada: cuántas acertó el modelo en 1X2, pick y over/under.
  const preds = done.map((m) => saved.get(m.id)).filter((p): p is SavedPrediction => Boolean(p));
  const tally = (legs: (SavedLeg | null)[]) => {
    const graded = legs.filter((l): l is SavedLeg => Boolean(l?.result && l.result !== "push"));
    return { wins: graded.filter((l) => l.result === "win").length, n: graded.length };
  };
  const x12 = { wins: preds.filter((p) => p.hit).length, n: preds.filter((p) => p.hit !== null).length };
  const picks = tally(preds.map((p) => (p.side?.isPick ? p.side : null)));
  const ou = tally(preds.map((p) => p.total));
  const spread = tally(preds.map((p) => p.spread));

  // Agrupados por día
  const days: { day: string; rows: FinishedMatch[] }[] = [];
  for (const m of done) {
    const day = m.date.split(",")[0];
    const last = days.at(-1);
    if (last?.day === day) last.rows.push(m);
    else days.push({ day, rows: [m] });
  }

  return (
    <section className="mb-8">
      <h2 className="mb-1 text-base font-bold text-brand">Resultados recientes</h2>
      <p className="mb-2 text-xs text-muted">La última jornada, con lo que predijo el modelo antes de cada partido.</p>
      {preds.length > 0 && (
        <div className="mb-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
          <Summary label="1X2" t={x12} />
          <Summary label="Over/Under" t={ou} />
          <Summary label="Hándicap" t={spread} />
          <Summary label="Pick recomendado" t={picks} pick />
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border border-line border-l-4 border-l-brand/70">
        <table className="w-full min-w-[900px] border-collapse text-sm">
          <thead>
            <tr className="bg-card2 text-xs text-muted">
              <Th className="text-left">Partido</Th>
              <Th>Resultado</Th>
              <Th className="text-left">1X2 del modelo</Th>
              <Th className="text-left">Over/Under</Th>
              <Th className="text-left">Hándicap</Th>
              <Th className="bg-pick/10 text-left text-pick">Pick recomendado</Th>
            </tr>
          </thead>
          {days.map(({ day, rows }) => (
            <tbody key={day}>
              <tr className="bg-bg">
                <td colSpan={6} className="px-3 pt-3 pb-1 text-xs font-bold text-muted uppercase">
                  {day}
                </td>
              </tr>
              {rows.map((m) => {
                const p = saved.get(m.id);
                return (
                  <tr key={m.id} className="border-t border-line bg-card">
                    <td className="px-3 py-2">
                      <Teams home={m.home} away={m.away} homeLogo={m.homeLogo} awayLogo={m.awayLogo} homePos={m.homePos} awayPos={m.awayPos} />
                      <div className="text-xs text-muted">{m.date.split(",")[1]?.trim()} · Final</div>
                    </td>
                    <td className="px-3 py-2 text-center text-base font-extrabold whitespace-nowrap tabular-nums">{m.score}</td>
                    {p ? (
                      <>
                        <td className="px-3 py-2">
                          <ResultBadge result={p.hit === null ? null : p.hit ? "win" : "lose"}>
                            {`${p.rec} · ${pctOf(p)}%`}
                          </ResultBadge>
                          <div className="mt-0.5 text-[11px] text-muted tabular-nums">
                            {p.dp > 0 ? `L ${p.hp} · E ${p.dp} · V ${p.ap}` : `L ${p.hp} · V ${p.ap}`}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <LegResultCell leg={p.total} />
                        </td>
                        <td className="px-3 py-2">
                          <LegResultCell leg={p.spread} />
                        </td>
                        <td className="bg-pick/[0.06] px-3 py-2">
                          <LegResultCell leg={p.side} />
                        </td>
                      </>
                    ) : (
                      <td colSpan={4} className="px-3 py-2 text-xs text-muted">
                        Sin predicción guardada para este partido.
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}

function Summary({ label, t, pick = false }: { label: string; t: { wins: number; n: number }; pick?: boolean }) {
  // pick = el cuadrito del "Pick recomendado", en morado como su columna
  return (
    <div className={`rounded-lg border p-2 ${pick ? "border-pick/40 bg-pick/10" : "border-line bg-card"}`}>
      <div className={`text-[11px] ${pick ? "font-semibold text-pick" : "text-muted"}`}>{label}</div>
      <div className="text-lg font-extrabold tabular-nums">{t.n ? `${t.wins}/${t.n}` : "—"}</div>
      <div className="text-[11px] text-muted">{t.n ? `${Math.round((t.wins / t.n) * 100)}% acertado` : "aún sin calificar"}</div>
    </div>
  );
}
