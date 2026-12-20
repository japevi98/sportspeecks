import "server-only";
import { ensureSchema, getSql } from "./db";
import { SPORTS, TIME_ZONE } from "./leagues";
import { getPatchHistory, getWeightLog } from "./patch";

// Panel "¿El modelo aprende?" (plan v0.5.2, punto 8). Por deporte:
//   a) la mezcla modelo/Pinnacle que el parche diario eligió, día por día;
//   b) Brier por semana del modelo solo, de Pinnacle y de la mezcla (lo que mostramos);
//   c) cómo les fue a los picks según el tamaño del edge (+3–5, +5–10, +10 o más);
//   d) CLV: % de picks que vimos a mejor momio que el último antes del partido.
// Todo sale de la tabla `predictions` y del historial del parche; no gasta consultas de APIs.

export type SportId = string;

export type WeightPoint = { date: string; weight: number };
export type BrierWeek = { week: string; n: number; model: number; pinnacle: number; blend: number };
export type EdgeBucket = { key: string; label: string; n: number; wins: number; pushes: number; predicted: number; profit: number };
export type ClvStats = { n: number; better: number; same: number; worse: number; avgPct: number };

export type SportLearning = {
  id: SportId;
  name: string;
  emoji: string;
  weights: WeightPoint[];
  /** Mezcla vigente por liga (para fútbol, que tiene varias) */
  current: { leagueId: string; name: string; weight: number }[];
  brier: BrierWeek[];
  brierTotal: BrierWeek | null;
  edges: EdgeBucket[];
  clv: ClvStats;
};

const sportOf = new Map(SPORTS.flatMap((s) => s.leagues.map((l) => [l.id, s.id] as const)));
const leagueName = new Map(SPORTS.flatMap((s) => s.leagues.map((l) => [l.id, l.name] as const)));

export const toDecimal = (american: number) => (american > 0 ? 1 + american / 100 : 1 + 100 / Math.abs(american));

const BUCKETS = [
  { key: "lt3", label: "Menos de +3", min: -Infinity, max: 3 },
  { key: "3-5", label: "+3 a +5", min: 3, max: 5 },
  { key: "5-10", label: "+5 a +10", min: 5, max: 10 },
  { key: "10+", label: "+10 o más", min: 10, max: Infinity },
];

/** Edge en puntos: nuestro % menos el % que paga el momio (con el margen de la casa incluido). */
export function edgeOf(prob: number, american: number) {
  return prob - 100 / toDecimal(american);
}

export function bucketOf(edge: number) {
  return BUCKETS.find((b) => edge >= b.min && edge < b.max)!.key;
}

export async function getLearning(): Promise<SportLearning[]> {
  await ensureSchema();
  const sql = getSql();

  const [log, history, brierRows, legRows, clvRows] = await Promise.all([
    getWeightLog(),
    getPatchHistory(),
    // b) Brier semanal: solo partidos con las tres probabilidades, para comparar parejo.
    sql.query(
      `SELECT league_id,
              to_char(date_trunc('week', kickoff AT TIME ZONE $1), 'YYYY-MM-DD') AS week,
              count(*)::int AS n,
              sum((hp/100.0 - (result='Local')::int)^2 + (dp/100.0 - (result='Empate')::int)^2
                  + (ap/100.0 - (result='Visitante')::int)^2) AS blend,
              sum((model_hp/100.0 - (result='Local')::int)^2 + (coalesce(model_dp,0)/100.0 - (result='Empate')::int)^2
                  + (model_ap/100.0 - (result='Visitante')::int)^2) AS model,
              sum((mkt_hp/100.0 - (result='Local')::int)^2 + (coalesce(mkt_dp,0)/100.0 - (result='Empate')::int)^2
                  + (mkt_ap/100.0 - (result='Visitante')::int)^2) AS pinnacle
         FROM predictions
        WHERE result IS NOT NULL AND model_hp IS NOT NULL AND mkt_hp IS NOT NULL AND mkt_source = 'Pinnacle'
        GROUP BY 1, 2`,
      [TIME_ZONE],
    ),
    // c) Picks de resultado y over/under ya calificados, con su momio.
    sql`SELECT p.league_id, v.prob, v.odds, v.res
          FROM predictions p,
               LATERAL (VALUES (p.side_prob, p.side_odds, p.side_result),
                               (p.total_prob, p.total_odds, p.total_result)) AS v(prob, odds, res)
         WHERE v.res IS NOT NULL AND v.odds IS NOT NULL AND v.prob IS NOT NULL`,
    // d) CLV: primer momio contra el último antes del partido (mismo pick).
    sql`SELECT p.league_id, v.first_odds, v.odds
          FROM predictions p,
               LATERAL (VALUES (p.side_first_label, p.side_first_odds, p.side_label, p.side_odds),
                               (p.total_first_label, p.total_first_odds, p.total_label, p.total_odds))
                 AS v(first_label, first_odds, label, odds)
         WHERE p.kickoff <= now() AND v.first_odds IS NOT NULL AND v.odds IS NOT NULL
           AND v.first_label = v.label`,
  ]);

  // a) Pesos por día: el historial largo y, si falta algún día, el historial de parches.
  const byDate = new Map<string, Record<string, number>>();
  for (const h of history) {
    if (h.date) byDate.set(h.date, Object.fromEntries(Object.entries(h.leagues).map(([id, lp]) => [id, lp.weight])));
  }
  for (const e of log) byDate.set(e.date, e.weights);
  const days = [...byDate.keys()].sort();
  const latest = days.length ? byDate.get(days[days.length - 1])! : {};

  return SPORTS.map((sport): SportLearning => {
    const ids = new Set(sport.leagues.map((l) => l.id));
    const inSport = (leagueId: unknown) => sportOf.get(String(leagueId)) === sport.id;

    const weights: WeightPoint[] = [];
    for (const d of days) {
      const ws = Object.entries(byDate.get(d)!).filter(([id]) => ids.has(id)).map(([, w]) => w);
      if (ws.length) weights.push({ date: d, weight: ws.reduce((a, b) => a + b, 0) / ws.length });
    }
    const current = Object.entries(latest)
      .filter(([id]) => ids.has(id))
      .map(([id, w]) => ({ leagueId: id, name: leagueName.get(id) ?? id, weight: w }));

    const weekMap = new Map<string, BrierWeek>();
    for (const r of brierRows.filter((r) => inSport(r.league_id))) {
      const w = weekMap.get(String(r.week)) ?? { week: String(r.week), n: 0, model: 0, pinnacle: 0, blend: 0 };
      w.n += Number(r.n);
      w.model += Number(r.model);
      w.pinnacle += Number(r.pinnacle);
      w.blend += Number(r.blend);
      weekMap.set(w.week, w);
    }
    const sums = [...weekMap.values()].sort((a, b) => b.week.localeCompare(a.week));
    const tot = sums.reduce((a, w) => ({ ...a, n: a.n + w.n, model: a.model + w.model, pinnacle: a.pinnacle + w.pinnacle, blend: a.blend + w.blend }), {
      week: "Total",
      n: 0,
      model: 0,
      pinnacle: 0,
      blend: 0,
    });
    const avg = (w: BrierWeek): BrierWeek => ({ ...w, model: w.model / w.n, pinnacle: w.pinnacle / w.n, blend: w.blend / w.n });

    const edges = BUCKETS.map((b): EdgeBucket => ({ key: b.key, label: b.label, n: 0, wins: 0, pushes: 0, predicted: 0, profit: 0 }));
    for (const r of legRows.filter((r) => inSport(r.league_id))) {
      const prob = Number(r.prob), odds = Number(r.odds);
      if (!odds) continue;
      const e = edges.find((x) => x.key === bucketOf(edgeOf(prob, odds)))!;
      e.n++;
      e.predicted += prob;
      if (r.res === "win") {
        e.wins++;
        e.profit += toDecimal(odds) - 1;
      } else if (r.res === "push") e.pushes++;
      else e.profit -= 1;
    }

    const clv: ClvStats = { n: 0, better: 0, same: 0, worse: 0, avgPct: 0 };
    for (const r of clvRows.filter((r) => inSport(r.league_id))) {
      const first = toDecimal(Number(r.first_odds)), close = toDecimal(Number(r.odds));
      clv.n++;
      if (first > close + 1e-9) clv.better++;
      else if (first < close - 1e-9) clv.worse++;
      else clv.same++;
      clv.avgPct += (first / close - 1) * 100;
    }
    if (clv.n) clv.avgPct /= clv.n;

    return {
      id: sport.id,
      name: sport.name,
      emoji: sport.emoji,
      weights,
      current,
      brier: sums.slice(0, 10).map(avg),
      brierTotal: tot.n ? avg(tot) : null,
      edges,
      clv,
    };
  });
}
