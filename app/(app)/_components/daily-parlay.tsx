import type { Parlay } from "@/lib/parlay";
import { TIME_ZONE } from "@/lib/leagues";
import { LeagueLogo } from "./league-logo";

// 🎟️ Cajita del parlay del día (la usa Inicio). La lógica está en lib/parlay.ts.

const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);
const timeFmt = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });

export function ParlayBox({ title, subtitle, parlay, empty }: { title: string; subtitle: string; parlay?: Parlay; empty: string }) {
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
                <div className="flex items-center gap-1 text-muted">
                  <LeagueLogo league={l.leagueId} size={14} /> {l.match} · {timeFmt.format(Date.parse(l.kickoff))}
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
