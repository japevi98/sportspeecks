import { connection } from "next/server";
import { ALL_LEAGUES, TIME_ZONE } from "@/lib/leagues";
import { buildDailyParlays, todaysMatches, type Parlay } from "@/lib/parlay";
import { getLeagueData } from "@/lib/picks";

// 🎟️ Parlay del día (arriba de "Próximos 3 días"). Solo partidos de HOY en
// hora de Mérida que todavía no empiezan, sin NHL. La lógica está en lib/parlay.ts.

const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);
const timeFmt = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });

export async function DailyParlay() {
  await connection(); // "hoy" depende de la hora real de cada visita
  const leagues = ALL_LEAGUES.filter((l) => l.espn !== "hockey/nhl");
  const datas = await Promise.all(leagues.map((l) => getLeagueData(l.id)));
  const items = todaysMatches(
    leagues.map((league, i) => ({ league, upcoming: datas[i].ok ? datas[i].upcoming : [] })),
  );
  const { safe, optional } = buildDailyParlays(items);

  return (
    <section className="mb-8 rounded-lg border border-line border-l-4 border-l-brand bg-card p-3">
      <h2 className="text-base font-bold text-brand">🎟️ Parlay del día</h2>
      <p className="mb-2 text-xs text-muted">
        Solo partidos de hoy que no han empezado (sin NHL), una pierna por partido, con momios de DraftKings. La
        probabilidad combinada es la multiplicación de cada pierna: aunque cada una se vea segura, juntas se ganan menos.
      </p>
      {!safe && !optional ? (
        <p className="text-sm text-muted">
          Hoy no hay suficientes picks 🟢 para armar un parlay ({items.length} partidos de hoy por jugarse). Mejor no forzarlo.
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          <ParlayBox
            title="🟢 Seguro"
            subtitle="2–3 piernas 🟢 de parlay (≥ 74 % y momio -250 o mejor)"
            parlay={safe}
            empty="No hay al menos 2 piernas que cumplan ≥ 74 % y -250 o mejor."
          />
          <ParlayBox
            title="🎲 Opcional"
            subtitle="3–4 piernas 🟢 (Derecha o de parlay): paga más, se gana menos"
            parlay={optional}
            empty="No hay al menos 3 piernas 🟢 hoy."
          />
        </div>
      )}
    </section>
  );
}

function ParlayBox({ title, subtitle, parlay, empty }: { title: string; subtitle: string; parlay?: Parlay; empty: string }) {
  return (
    <div className="rounded-md border border-line bg-card2 p-2.5">
      <div className="text-sm font-bold">{title}</div>
      <div className="mb-2 text-[11px] text-muted">{subtitle}</div>
      {!parlay ? (
        <p className="text-xs text-muted">{empty}</p>
      ) : (
        <>
          <ul className="space-y-1.5">
            {parlay.legs.map((l) => (
              <li key={`${l.leagueId}-${l.match}`} className="text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-brand px-1.5 py-0.5 font-bold text-black tabular-nums">{l.leg.prob}%</span>
                  <span className="font-semibold">{l.leg.label}</span>
                  <span className="text-muted tabular-nums">{fmtOdds(l.leg.odds!)}</span>
                </div>
                <div className="text-muted">
                  {l.flag} {l.match} · {timeFmt.format(Date.parse(l.kickoff))}
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-x-4 border-t border-line pt-2 text-sm">
            <span>
              Prob. combinada <b className="tabular-nums">{Math.round(parlay.prob)}%</b>
            </span>
            <span>
              Momio total <b className="tabular-nums">{fmtOdds(parlay.american)}</b>{" "}
              <span className="text-xs text-muted tabular-nums">({parlay.decimal.toFixed(2)})</span>
            </span>
          </div>
        </>
      )}
    </div>
  );
}
