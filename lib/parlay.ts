// Parlay del día: se arma solo con los picks 🟢 de los partidos de HOY (hora
// de Mérida) que todavía no empiezan. Sin NHL. Función pura (no descarga nada).
//
//  - "Seguro": 2 o 3 piernas 🟢 de parlay (momio -250 o mejor y prob ≥ 74 %).
//  - "Opcional": 3 o 4 piernas 🟢 (Derecha o de parlay), paga más pero se
//    gana menos seguido.
//
// Una sola pierna por partido: dos apuestas del mismo partido están
// relacionadas (si el favorito gana por mucho, también sube el total) y la
// probabilidad combinada ya no sería la multiplicación.
// Probabilidad combinada = multiplicación de las probabilidades (partidos
// distintos, se suponen independientes). Momio total = multiplicación de las
// cuotas decimales.

import { PARLAY_LEG, paysAtLeast, type PickLeg } from "./bet-pick";
import { TIME_ZONE, type League } from "./leagues";
import type { UpcomingMatch } from "./picks";

export type ParlayLeg = { leagueId: string; flag: string; match: string; kickoff: string; date: string; leg: PickLeg };
export type Parlay = {
  legs: ParlayLeg[];
  /** Probabilidad de ganar TODO (0–100) */
  prob: number;
  /** Cuota decimal total */
  decimal: number;
  /** Momio americano total */
  american: number;
};

const toDecimal = (a: number) => (a > 0 ? 1 + a / 100 : 1 + 100 / Math.abs(a));
const toAmerican = (d: number) => (d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1)));

/** ¿Sirve como pierna "segura"? (la regla 🟢 Pierna de parlay) */
export const isParlayLeg = (l: PickLeg) =>
  l.odds !== undefined && l.prob >= PARLAY_LEG.prob && paysAtLeast(l.odds, PARLAY_LEG.odds);

const isGreen = (l: PickLeg) => l.grade === "derecha" || l.grade === "parlay";

function combine(legs: ParlayLeg[]): Parlay {
  const decimal = legs.reduce((d, l) => d * toDecimal(l.leg.odds!), 1);
  const prob = legs.reduce((p, l) => p * (l.leg.prob / 100), 1) * 100;
  return { legs, prob, decimal, american: toAmerican(decimal) };
}

/** La mejor pierna de cada partido que cumpla `ok` (la más probable; si empatan, la que más paga). */
function bestPerMatch(items: { leagueId: string; flag: string; m: UpcomingMatch }[], ok: (l: PickLeg) => boolean): ParlayLeg[] {
  const out: ParlayLeg[] = [];
  for (const { leagueId, flag, m } of items) {
    const legs = (m.pick?.options ?? []).filter((l) => !l.blocked && l.odds !== undefined && ok(l));
    const best = legs.sort((a, b) => b.prob - a.prob || toDecimal(b.odds!) - toDecimal(a.odds!))[0];
    if (best) out.push({ leagueId, flag, match: `${m.home} vs ${m.away}`, kickoff: m.kickoff, date: m.date, leg: best });
  }
  return out.sort((a, b) => b.leg.prob - a.leg.prob || toDecimal(b.leg.odds!) - toDecimal(a.leg.odds!));
}

const dayOf = (t: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);

/** Partidos de HOY (hora de Mérida) que todavía no empiezan. */
export function todaysMatches(leagues: { league: League; upcoming: UpcomingMatch[] }[]) {
  const now = Date.now();
  const today = dayOf(now);
  return leagues.flatMap(({ league, upcoming }) =>
    upcoming
      .filter((m) => Date.parse(m.kickoff) > now && dayOf(Date.parse(m.kickoff)) === today)
      .map((m) => ({ leagueId: league.id, flag: league.flag, m })),
  );
}

export function buildDailyParlays(items: { leagueId: string; flag: string; m: UpcomingMatch }[]) {
  const safePool = bestPerMatch(items, isParlayLeg);
  const safe = safePool.length >= 2 ? combine(safePool.slice(0, 3)) : undefined;

  const optPool = bestPerMatch(items, isGreen);
  const optional = optPool.length >= 3 ? combine(optPool.slice(0, 4)) : undefined;

  return { safe, optional, candidates: optPool.length };
}
