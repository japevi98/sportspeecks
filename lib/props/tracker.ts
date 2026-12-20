import "server-only";
import { ensureSchema, getSql, hasDb } from "@/lib/db";
import { getLeague } from "@/lib/leagues";
import { getDayProps } from "./day";
import { finishedPropValues } from "./espn";
import { configFor } from "./match";

// Tracker de props (plan v0.5.2, punto 7). Tabla `prop_picks` en Neon (ver lib/db.ts).
// 1) ANTES del partido: guardamos cada prop de "Props del día" (línea, lado, momio, %).
//    Se va actualizando hasta que empieza el partido; luego queda congelado.
// 2) DESPUÉS: leemos el boxscore de ESPN y vemos si pegó.
// Lo corre el cron (app/api/cron/track, cada 30 min con GitHub Actions).
// Solo props de jugador (los de equipo/partido del fútbol no se califican aquí).

/** Guarda los props de hoy que todavía no empiezan. */
export async function recordProps() {
  if (!hasDb()) return { saved: 0 };
  await ensureSchema();
  const now = Date.now();
  const rows = (await getDayProps()).rows.filter(
    (r) => !r.playerId.startsWith("team-") && !r.playerId.startsWith("match-") && Date.parse(r.kickoff) > now,
  );
  if (!rows.length) return { saved: 0 };
  const sql = getSql();
  await sql.query(
    `INSERT INTO prop_picks (league_id, event_id, row_key, prop_key, sport, market, market_label, player, team, kickoff,
                             line, side, odds, prob, model_prob, edge, review)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[],
                          $9::text[], $10::timestamptz[], $11::real[], $12::text[], $13::smallint[], $14::smallint[],
                          $15::real[], $16::real[], $17::boolean[])
     ON CONFLICT (league_id, event_id, row_key) DO UPDATE SET
       line = EXCLUDED.line, side = EXCLUDED.side, odds = EXCLUDED.odds, prob = EXCLUDED.prob,
       model_prob = EXCLUDED.model_prob, edge = EXCLUDED.edge, review = EXCLUDED.review,
       kickoff = EXCLUDED.kickoff, updated_at = now()
     -- una vez que el partido empezó, queda congelado
     WHERE prop_picks.settled_at IS NULL AND prop_picks.kickoff > now()`,
    [
      rows.map((r) => r.leagueId),
      rows.map((r) => r.gameId),
      rows.map((r) => r.key),
      rows.map((r) => r.key.split("|")[1]),
      rows.map((r) => r.sport),
      rows.map((r) => r.market),
      rows.map((r) => r.marketLabel),
      rows.map((r) => r.player),
      rows.map((r) => r.team),
      rows.map((r) => r.kickoff),
      rows.map((r) => r.line),
      rows.map((r) => r.side),
      rows.map((r) => (r.odds !== undefined ? Math.round(r.odds) : null)),
      rows.map((r) => r.prob),
      rows.map((r) => r.modelProb),
      rows.map((r) => r.edge ?? null),
      rows.map((r) => Boolean(r.review)),
    ],
  );
  return { saved: rows.length };
}

/** Califica los props de partidos que ya terminaron (máximo 12 partidos por vuelta). */
export async function settleProps() {
  if (!hasDb()) return { settled: 0 };
  await ensureSchema();
  const sql = getSql();
  // Partidos que empezaron hace más de 2.5 h y siguen sin calificar.
  const games = (await sql`
    SELECT league_id, event_id, max(kickoff) AS kickoff FROM prop_picks
    WHERE settled_at IS NULL AND kickoff < now() - interval '150 minutes'
    GROUP BY league_id, event_id ORDER BY max(kickoff) LIMIT 12`) as { league_id: string; event_id: string; kickoff: string }[];
  let settled = 0;
  for (const g of games) {
    const league = getLeague(g.league_id), cfg = configFor(g.league_id);
    if (!league || !cfg) continue;
    const values = await finishedPropValues(cfg, league.espn, g.event_id).catch((err) => {
      console.error(`[tracker props] ${g.league_id} ${g.event_id}:`, err);
      return null;
    });
    if (!values) {
      // Aplazado o cancelado: a los 3 días se marca "void" (no cuenta).
      if (Date.parse(g.kickoff) < Date.now() - 3 * 24 * 3600 * 1000)
        await sql`UPDATE prop_picks SET result = 'void', settled_at = now() WHERE league_id = ${g.league_id} AND event_id = ${g.event_id} AND settled_at IS NULL`;
      continue;
    }
    const rows = (await sql`
      SELECT row_key, prop_key, line, side FROM prop_picks
      WHERE league_id = ${g.league_id} AND event_id = ${g.event_id} AND settled_at IS NULL`) as {
      row_key: string;
      prop_key: string;
      line: number;
      side: string;
    }[];
    const keys: string[] = [], actual: (number | null)[] = [], result: string[] = [];
    for (const r of rows) {
      const v = values[r.prop_key];
      keys.push(r.row_key);
      if (v === undefined) {
        actual.push(null);
        result.push("void"); // no jugó
        continue;
      }
      actual.push(v);
      const diff = v - r.line;
      result.push(diff === 0 ? "push" : (diff > 0) === (r.side === "over") ? "win" : "lose");
    }
    if (keys.length)
      await sql.query(
        `UPDATE prop_picks p SET actual = u.actual, result = u.result, settled_at = now()
         FROM unnest($3::text[], $4::real[], $5::text[]) AS u(row_key, actual, result)
         WHERE p.league_id = $1 AND p.event_id = $2 AND p.row_key = u.row_key`,
        [g.league_id, g.event_id, keys, actual, result],
      );
    settled += keys.length;
  }
  return { settled, games: games.length };
}

// ── Estadísticas para /props/aciertos ─────────────────

export type CalBin = { label: string; n: number; predicted: number; actual: number };
export type MarketStats = {
  sport: string;
  market: string;
  n: number;
  hits: number;
  /** % promedio que predijo */
  predicted: number;
  /** Brier del % final (más bajo = mejor; 0.25 = tirar una moneda) */
  brier: number;
  /** Con momio: cuántos tenían momio y ganancia por cada $1 apostado */
  withOdds: number;
  roi?: number;
  bins: CalBin[];
};

const BINS: [number, number, string][] = [
  [50, 55, "50–54 %"],
  [55, 60, "55–59 %"],
  [60, 65, "60–64 %"],
  [65, 70, "65–69 %"],
  [70, 101, "70 % o más"],
];

const decimal = (a: number) => (a > 0 ? 1 + a / 100 : 1 + 100 / Math.abs(a));

export async function getPropStats(): Promise<{ markets: MarketStats[]; pending: number; total: MarketStats | null }> {
  if (!hasDb()) return { markets: [], pending: 0, total: null };
  await ensureSchema();
  const sql = getSql();
  const rows = (await sql`
    SELECT sport, market_label, prob, odds, result FROM prop_picks
    WHERE result IN ('win', 'lose')`) as { sport: string; market_label: string; prob: number; odds: number | null; result: string }[];
  const [{ pending }] = (await sql`SELECT count(*)::int AS pending FROM prop_picks WHERE settled_at IS NULL`) as { pending: number }[];

  const build = (sport: string, market: string, list: typeof rows): MarketStats => {
    const hit = (r: (typeof rows)[number]) => (r.result === "win" ? 1 : 0);
    const n = list.length;
    const priced = list.filter((r) => r.odds !== null);
    const profit = priced.reduce((s, r) => s + (r.result === "win" ? decimal(r.odds!) - 1 : -1), 0);
    return {
      sport,
      market,
      n,
      hits: list.filter((r) => r.result === "win").length,
      predicted: n ? list.reduce((s, r) => s + r.prob, 0) / n : 0,
      brier: n ? list.reduce((s, r) => s + (r.prob / 100 - hit(r)) ** 2, 0) / n : 0,
      withOdds: priced.length,
      roi: priced.length ? profit / priced.length : undefined,
      bins: BINS.map(([lo, hi, label]) => {
        const b = list.filter((r) => r.prob >= lo && r.prob < hi);
        return {
          label,
          n: b.length,
          predicted: b.length ? b.reduce((s, r) => s + r.prob, 0) / b.length : 0,
          actual: b.length ? (b.filter((r) => r.result === "win").length / b.length) * 100 : 0,
        };
      }),
    };
  };

  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.sport}|${r.market_label}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const markets = [...groups.entries()]
    .map(([k, list]) => build(k.split("|")[0], k.split("|")[1], list))
    .sort((a, b) => a.sport.localeCompare(b.sport) || b.n - a.n);
  return { markets, pending, total: rows.length ? build("todos", "Todos los props", rows) : null };
}
