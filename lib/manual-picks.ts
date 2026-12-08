import "server-only";
import { ensureSchema, getSql } from "./db";
import { SPORTS } from "./leagues";

// Picks manuales (plan v0.5, punto 5): tus picks propios con su razón, para
// comparar tu % de aciertos contra el del modelo, por deporte y por mercado.
// - ML, hándicap y total de un partido de la app: se califican solos con el
//   marcador que guarda el tracker de aciertos (tabla predictions).
// - Props y "otro": los marcas tú (✓ / ✗ / nula).

export type ManualMarket = "ml" | "spread" | "total" | "prop" | "otro";
export type ManualResult = "win" | "lose" | "push";

export const MARKET_LABEL: Record<ManualMarket, string> = {
  ml: "Ganador (ML)",
  spread: "Hándicap",
  total: "Total (O/U)",
  prop: "Prop",
  otro: "Otro",
};

export type ManualPick = {
  id: number;
  createdAt: string;
  sport: string;
  leagueId: string | null;
  eventId: string | null;
  kickoff: string | null;
  match: string;
  market: ManualMarket;
  side: string | null;
  line: number | null;
  pick: string;
  oddsInput: string;
  odds: number;
  reason: string | null;
  result: ManualResult | null;
  /** Qué hizo el modelo en ese mismo partido y mercado (si se puede comparar) */
  model: ManualResult | null;
};

/** Deporte (id de lib/leagues.ts) de una liga: "soccer", "basketball"… */
export function sportOfLeague(leagueId: string) {
  return SPORTS.find((s) => s.leagues.some((l) => l.id === leagueId))?.id ?? "otro";
}

const toIso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * Tus picks, del más nuevo al más viejo, con lo que hizo el modelo en el mismo
 * partido y mercado: ML = su ganador (1X2), hándicap = su hándicap, total = su over/under.
 */
export async function listManualPicks(): Promise<ManualPick[]> {
  await ensureSchema();
  const rows = await getSql()`
    SELECT m.*,
      CASE
        WHEN p.result IS NULL THEN NULL
        WHEN m.market = 'ml' THEN CASE WHEN p.hit THEN 'win' ELSE 'lose' END
        WHEN m.market = 'spread' THEN coalesce(p.spread_result, CASE WHEN p.side_market = 'spread' THEN p.side_result END)
        WHEN m.market = 'total' THEN p.total_result
      END AS model_result
    FROM manual_picks m
    LEFT JOIN predictions p ON p.league_id = m.league_id AND p.event_id = m.event_id
    ORDER BY m.created_at DESC, m.id DESC`;
  return rows.map((r) => ({
    id: Number(r.id),
    createdAt: toIso(r.created_at)!,
    sport: String(r.sport),
    leagueId: r.league_id ? String(r.league_id) : null,
    eventId: r.event_id ? String(r.event_id) : null,
    kickoff: toIso(r.kickoff),
    match: String(r.match),
    market: String(r.market) as ManualMarket,
    side: r.side ? String(r.side) : null,
    line: r.line === null ? null : Number(r.line),
    pick: String(r.pick),
    oddsInput: String(r.odds_input),
    odds: Number(r.odds),
    reason: r.reason ? String(r.reason) : null,
    result: r.result ? (String(r.result) as ManualResult) : null,
    model: r.model_result === "win" || r.model_result === "lose" || r.model_result === "push" ? r.model_result : null,
  }));
}

export async function insertManualPick(p: {
  sport: string;
  leagueId: string | null;
  eventId: string | null;
  kickoff: string | null;
  match: string;
  market: ManualMarket;
  side: string | null;
  line: number | null;
  pick: string;
  oddsInput: string;
  odds: number;
  reason: string | null;
}) {
  await ensureSchema();
  await getSql()`
    INSERT INTO manual_picks (sport, league_id, event_id, kickoff, match, market, side, line, pick, odds_input, odds, reason)
    VALUES (${p.sport}, ${p.leagueId}, ${p.eventId}, ${p.kickoff}, ${p.match}, ${p.market}, ${p.side}, ${p.line},
            ${p.pick}, ${p.oddsInput}, ${p.odds}, ${p.reason})`;
}

/** Marcar a mano (props / otro) o regresar a pendiente (null). */
export async function setManualResult(id: number, result: ManualResult | null) {
  await ensureSchema();
  await getSql()`UPDATE manual_picks SET result = ${result}, settled_at = ${result ? new Date().toISOString() : null} WHERE id = ${id}`;
}

export async function deleteManualPick(id: number) {
  await ensureSchema();
  await getSql()`DELETE FROM manual_picks WHERE id = ${id}`;
}

/**
 * Califica solos los picks de ML, hándicap y total de partidos de la app que ya
 * terminaron (con el marcador que guardó el tracker de aciertos). En ML sin empate
 * (NBA/NHL/NFL) un empate de la NFL es "push".
 */
export async function settleManualPicks() {
  await ensureSchema();
  await getSql()`
    UPDATE manual_picks m SET
      result = CASE
        WHEN m.market = 'ml' THEN CASE
          WHEN m.side = 'draw' THEN CASE WHEN p.home_score = p.away_score THEN 'win' ELSE 'lose' END
          WHEN p.home_score = p.away_score THEN CASE WHEN m.sport = 'soccer' THEN 'lose' ELSE 'push' END
          WHEN (m.side = 'home') = (p.home_score > p.away_score) THEN 'win' ELSE 'lose' END
        WHEN m.market = 'spread' THEN CASE sign((CASE m.side WHEN 'home' THEN p.home_score - p.away_score ELSE p.away_score - p.home_score END) + m.line)
          WHEN 1 THEN 'win' WHEN 0 THEN 'push' ELSE 'lose' END
        WHEN m.market = 'total' THEN CASE sign((p.home_score + p.away_score) - m.line) * (CASE m.side WHEN 'over' THEN 1 ELSE -1 END)
          WHEN 1 THEN 'win' WHEN 0 THEN 'push' ELSE 'lose' END
      END,
      settled_at = now()
    FROM predictions p
    WHERE m.result IS NULL AND m.market IN ('ml', 'spread', 'total') AND m.side IS NOT NULL
      AND (m.market = 'ml' OR m.line IS NOT NULL)
      AND p.league_id = m.league_id AND p.event_id = m.event_id
      AND p.result IS NOT NULL AND p.home_score IS NOT NULL AND p.away_score IS NOT NULL`;
}

export type CompareRow = {
  sport: string;
  market: ManualMarket;
  /** Tus picks calificados (sin contar nulas) */
  mine: { n: number; wins: number };
  /** El modelo en los MISMOS partidos y mercado */
  same: { n: number; wins: number };
  /** El modelo en general desde tu primer pick (ese deporte y mercado) */
  general: { n: number; wins: number };
};

/** Tú vs el modelo, por deporte y por mercado. */
export async function compareManualVsModel(picks: ManualPick[]): Promise<CompareRow[]> {
  const settled = picks.filter((p) => p.result === "win" || p.result === "lose");
  if (!settled.length) return [];
  const since = picks.reduce((min, p) => (p.createdAt < min ? p.createdAt : min), picks[0].createdAt);

  // El modelo en general desde tu primer pick: ML = 1X2, hándicap y total = los suyos.
  const rows = await getSql()`
    SELECT league_id,
      count(*) FILTER (WHERE result IS NOT NULL)::int AS ml_n,
      count(*) FILTER (WHERE hit)::int AS ml_w,
      count(*) FILTER (WHERE coalesce(spread_result, CASE WHEN side_market = 'spread' THEN side_result END) IN ('win','lose'))::int AS sp_n,
      count(*) FILTER (WHERE coalesce(spread_result, CASE WHEN side_market = 'spread' THEN side_result END) = 'win')::int AS sp_w,
      count(*) FILTER (WHERE total_result IN ('win','lose'))::int AS to_n,
      count(*) FILTER (WHERE total_result = 'win')::int AS to_w
    FROM predictions WHERE kickoff >= ${since} AND result IS NOT NULL
    GROUP BY league_id`;
  const general = new Map<string, { n: number; wins: number }>();
  for (const r of rows) {
    const sport = sportOfLeague(String(r.league_id));
    for (const [market, n, w] of [
      ["ml", r.ml_n, r.ml_w],
      ["spread", r.sp_n, r.sp_w],
      ["total", r.to_n, r.to_w],
    ] as const) {
      const k = `${sport}|${market}`;
      const g = general.get(k) ?? { n: 0, wins: 0 };
      g.n += Number(n);
      g.wins += Number(w);
      general.set(k, g);
    }
  }

  const out = new Map<string, CompareRow>();
  for (const p of settled) {
    const k = `${p.sport}|${p.market}`;
    const row = out.get(k) ?? { sport: p.sport, market: p.market, mine: { n: 0, wins: 0 }, same: { n: 0, wins: 0 }, general: general.get(k) ?? { n: 0, wins: 0 } };
    row.mine.n++;
    if (p.result === "win") row.mine.wins++;
    if (p.model === "win" || p.model === "lose") {
      row.same.n++;
      if (p.model === "win") row.same.wins++;
    }
    out.set(k, row);
  }
  const order = SPORTS.map((s) => s.id);
  const mOrder: ManualMarket[] = ["ml", "spread", "total", "prop", "otro"];
  return [...out.values()].sort((a, b) => order.indexOf(a.sport) - order.indexOf(b.sport) || mOrder.indexOf(a.market) - mOrder.indexOf(b.market));
}
