import "server-only";
import { autoSettleBets } from "./bets";
import { ensureSchema, getSql, hasDb } from "./db";
import { ALL_LEAGUES, SPORTS } from "./leagues";
import { confidenceOf, getLeagueData } from "./picks";
import { recordSpa } from "./spa-tracker";

// Tracker de aciertos del modelo.
// 1) ANTES del partido guardamos la predicción (y la vamos actualizando
//    mientras no empiece, porque la tabla de posiciones cambia).
// 2) Cuando termina, guardamos el marcador y si el modelo acertó.
// Así solo contamos predicciones hechas de verdad antes de jugar.

// Los datos de ESPN se refrescan cada ~10 min, así que no tiene caso escribir
// en la base de datos más seguido que eso.
const MIN_GAP_MS = 10 * 60 * 1000;
const lastRun = new Map<string, number>();

/** Guarda predicciones nuevas y resultados de una liga. Regresa cuántos tocó. */
export async function recordLeague(leagueId: string, { force = false } = {}) {
  if (!hasDb()) return { saved: 0, settled: 0, betsSettled: 0 };
  const started = Date.now();
  if (!force && started - (lastRun.get(leagueId) ?? 0) < MIN_GAP_MS) return { saved: 0, settled: 0, betsSettled: 0 };
  lastRun.set(leagueId, started);
  const data = await getLeagueData(leagueId);
  if (!data.ok) return { saved: 0, settled: 0, betsSettled: 0 };
  await ensureSchema();
  const sql = getSql();
  const now = Date.now();

  // ── 1) Predicciones de partidos que todavía no empiezan ──
  const up = data.upcoming.filter((m) => Date.parse(m.kickoff) > now);
  if (up.length > 0) {
    const sides = up.map((m) => {
      const l = m.pick?.side ?? m.pick?.noPick;
      return l?.market === "ml" || l?.market === "spread" ? l : undefined;
    });
    const totals = up.map((m) => {
      const l = m.pick?.total ?? m.pick?.totalNoPick;
      return l?.market === "total" && l.line !== undefined ? l : undefined;
    });
    const spreads = up.map((m) => {
      const l = m.pick?.spread;
      return l?.market === "spread" && l.team && l.line !== undefined ? l : undefined;
    });
    // unnest() convierte listas en filas: así guardamos todos en una sola consulta.
    await sql.query(
      `INSERT INTO predictions (league_id, event_id, season, kickoff, home, away, hp, dp, ap, rec, confidence, alert,
                               model_hp, model_dp, model_ap, mkt_hp, mkt_dp, mkt_ap, mkt_source,
                               side_label, side_market, side_team, side_line, side_prob, side_odds, side_grade, side_is_pick,
                               total_label, total_kind, total_line, total_prob, total_odds, total_grade, total_is_pick,
                               xg_home, xg_away, proj_total, side_raw_prob, total_raw_prob,
                               spread_label, spread_team, spread_line, spread_prob, spread_raw_prob, spread_odds, spread_grade,
                               side_first_label, side_first_odds, total_first_label, total_first_odds)
       SELECT $1, * FROM unnest($2::text[], $3::text[], $4::timestamptz[], $5::text[], $6::text[],
                                $7::smallint[], $8::smallint[], $9::smallint[], $10::text[], $11::text[], $12::text[],
                                $13::smallint[], $14::smallint[], $15::smallint[],
                                $16::smallint[], $17::smallint[], $18::smallint[], $19::text[],
                                $20::text[], $21::text[], $22::text[], $23::real[], $24::smallint[], $25::smallint[],
                                $26::text[], $27::boolean[],
                                $28::text[], $29::text[], $30::real[], $31::smallint[], $32::smallint[], $33::text[],
                                $34::boolean[], $35::real[], $36::real[], $37::real[], $38::smallint[], $39::smallint[],
                                $40::text[], $41::text[], $42::real[], $43::smallint[], $44::smallint[], $45::smallint[],
                                $46::text[], $47::text[], $48::smallint[], $49::text[], $50::smallint[])
       ON CONFLICT (league_id, event_id) DO UPDATE SET
         season = EXCLUDED.season, kickoff = EXCLUDED.kickoff, home = EXCLUDED.home, away = EXCLUDED.away,
         hp = EXCLUDED.hp, dp = EXCLUDED.dp, ap = EXCLUDED.ap, rec = EXCLUDED.rec,
         confidence = EXCLUDED.confidence, alert = EXCLUDED.alert,
         model_hp = EXCLUDED.model_hp, model_dp = EXCLUDED.model_dp, model_ap = EXCLUDED.model_ap,
         mkt_hp = EXCLUDED.mkt_hp, mkt_dp = EXCLUDED.mkt_dp, mkt_ap = EXCLUDED.mkt_ap,
         mkt_source = EXCLUDED.mkt_source,
         side_label = EXCLUDED.side_label, side_market = EXCLUDED.side_market, side_team = EXCLUDED.side_team,
         side_line = EXCLUDED.side_line, side_prob = EXCLUDED.side_prob, side_odds = EXCLUDED.side_odds,
         side_grade = EXCLUDED.side_grade, side_is_pick = EXCLUDED.side_is_pick,
         total_label = EXCLUDED.total_label, total_kind = EXCLUDED.total_kind, total_line = EXCLUDED.total_line,
         total_prob = EXCLUDED.total_prob, total_odds = EXCLUDED.total_odds, total_grade = EXCLUDED.total_grade,
         total_is_pick = EXCLUDED.total_is_pick,
         xg_home = EXCLUDED.xg_home, xg_away = EXCLUDED.xg_away, proj_total = EXCLUDED.proj_total,
         side_raw_prob = EXCLUDED.side_raw_prob, total_raw_prob = EXCLUDED.total_raw_prob,
         spread_label = EXCLUDED.spread_label, spread_team = EXCLUDED.spread_team, spread_line = EXCLUDED.spread_line,
         spread_prob = EXCLUDED.spread_prob, spread_raw_prob = EXCLUDED.spread_raw_prob,
         spread_odds = EXCLUDED.spread_odds, spread_grade = EXCLUDED.spread_grade,
         -- primer momio (para CLV): se queda el de antes mientras el pick sea el mismo
         side_first_label = CASE WHEN predictions.side_first_odds IS NOT NULL
             AND predictions.side_first_label IS NOT DISTINCT FROM EXCLUDED.side_label
           THEN predictions.side_first_label ELSE EXCLUDED.side_label END,
         side_first_odds = CASE WHEN predictions.side_first_odds IS NOT NULL
             AND predictions.side_first_label IS NOT DISTINCT FROM EXCLUDED.side_label
           THEN predictions.side_first_odds ELSE EXCLUDED.side_odds END,
         total_first_label = CASE WHEN predictions.total_first_odds IS NOT NULL
             AND predictions.total_first_label IS NOT DISTINCT FROM EXCLUDED.total_label
           THEN predictions.total_first_label ELSE EXCLUDED.total_label END,
         total_first_odds = CASE WHEN predictions.total_first_odds IS NOT NULL
             AND predictions.total_first_label IS NOT DISTINCT FROM EXCLUDED.total_label
           THEN predictions.total_first_odds ELSE EXCLUDED.total_odds END,
         updated_at = now()
       -- una vez que el partido empezó, la predicción queda congelada
       WHERE predictions.result IS NULL AND predictions.kickoff > now()`,
      [
        leagueId,
        up.map((m) => m.id),
        up.map((m) => m.season),
        up.map((m) => m.kickoff),
        up.map((m) => m.home),
        up.map((m) => m.away),
        up.map((m) => m.hp),
        up.map((m) => m.dp),
        up.map((m) => m.ap),
        up.map((m) => m.rec),
        up.map((m) => confidenceOf(m)),
        up.map((m) =>
          m.alerts.length
            ? m.alerts.map((a) => `[${a.level}] ${a.side === "home" ? m.home : m.away}: ${a.text}`).join(" | ")
            : null,
        ),
        up.map((m) => m.model.hp),
        up.map((m) => m.model.dp),
        up.map((m) => m.model.ap),
        up.map((m) => m.market?.hp ?? null),
        up.map((m) => m.market?.dp ?? null),
        up.map((m) => m.market?.ap ?? null),
        up.map((m) => m.market?.source ?? null),
        // Pick de resultado (o el "sin pick" 🔴, para medirlo igual)
        sides.map((l) => l?.label ?? null),
        sides.map((l) => l?.market ?? null),
        sides.map((l) => l?.team ?? null),
        sides.map((l) => l?.line ?? null),
        sides.map((l) => l?.prob ?? null),
        sides.map((l) => l?.odds ?? null),
        sides.map((l) => l?.grade ?? null),
        up.map((m) => (m.pick ? Boolean(m.pick.side) : null)),
        // Over/under
        totals.map((l) => l?.label ?? null),
        totals.map((l) => (l ? (l.label.startsWith("Más") ? "over" : "under") : null)),
        totals.map((l) => l?.line ?? null),
        totals.map((l) => l?.prob ?? null),
        totals.map((l) => l?.odds ?? null),
        totals.map((l) => l?.grade ?? null),
        up.map((m) => (m.pick ? Boolean(m.pick.total) : null)),
        up.map((m) => m.xg?.home ?? null),
        up.map((m) => m.xg?.away ?? null),
        up.map((m) => m.pick?.projTotal ?? null),
        sides.map((l) => l?.rawProb ?? l?.prob ?? null),
        totals.map((l) => l?.rawProb ?? l?.prob ?? null),
        // Hándicap del modelo (aunque no sea pick)
        spreads.map((l) => l?.label ?? null),
        spreads.map((l) => l?.team ?? null),
        spreads.map((l) => l?.line ?? null),
        spreads.map((l) => l?.prob ?? null),
        spreads.map((l) => l?.rawProb ?? l?.prob ?? null),
        spreads.map((l) => l?.odds ?? null),
        spreads.map((l) => l?.grade ?? null),
        // Primer momio visto (para CLV); en partidos ya guardados lo decide el ON CONFLICT
        sides.map((l) => l?.label ?? null),
        sides.map((l) => l?.odds ?? null),
        totals.map((l) => l?.label ?? null),
        totals.map((l) => l?.odds ?? null),
      ],
    );
  }

  // ── 2) Resultados de partidos terminados ──
  const done = data.finished.filter(
    (m) => m.status === "final" && Number.isFinite(m.homeScore) && Number.isFinite(m.awayScore),
  );
  let settled = 0;
  if (done.length > 0) {
    const rows = await sql.query(
      `UPDATE predictions p SET
         home_score = r.hs, away_score = r.aws,
         result = CASE WHEN r.hs > r.aws THEN 'Local' WHEN r.hs = r.aws THEN 'Empate' ELSE 'Visitante' END,
         hit = (p.rec = CASE WHEN r.hs > r.aws THEN 'Local' WHEN r.hs = r.aws THEN 'Empate' ELSE 'Visitante' END),
         -- Pick de resultado: ML (local, visita o empate) o hándicap (gana si diferencia + línea > 0)
         side_result = CASE
           WHEN p.side_market = 'ml' THEN
             CASE WHEN (CASE p.side_team WHEN 'home' THEN r.hs > r.aws WHEN 'away' THEN r.aws > r.hs ELSE r.hs = r.aws END)
                  THEN 'win' ELSE 'lose' END
           WHEN p.side_market = 'spread' THEN
             CASE sign((CASE p.side_team WHEN 'home' THEN r.hs - r.aws ELSE r.aws - r.hs END) + p.side_line)
               WHEN 1 THEN 'win' WHEN 0 THEN 'push' ELSE 'lose' END
         END,
         -- Hándicap del modelo: misma regla (diferencia del equipo + línea)
         spread_result = CASE
           WHEN p.spread_team IS NOT NULL AND p.spread_line IS NOT NULL THEN
             CASE sign((CASE p.spread_team WHEN 'home' THEN r.hs - r.aws ELSE r.aws - r.hs END) + p.spread_line)
               WHEN 1 THEN 'win' WHEN 0 THEN 'push' ELSE 'lose' END
         END,
         -- Over/under: total del partido contra la línea
         total_result = CASE
           WHEN p.total_kind IS NOT NULL THEN
             CASE sign((r.hs + r.aws - p.total_line) * (CASE p.total_kind WHEN 'over' THEN 1 ELSE -1 END))
               WHEN 1 THEN 'win' WHEN 0 THEN 'push' ELSE 'lose' END
         END,
         settled_at = now()
       FROM unnest($2::text[], $3::smallint[], $4::smallint[]) AS r(event_id, hs, aws)
       WHERE p.league_id = $1 AND p.event_id = r.event_id AND p.result IS NULL AND p.kickoff <= now()
       RETURNING p.event_id`,
      [leagueId, done.map((m) => m.id), done.map((m) => m.homeScore), done.map((m) => m.awayScore)],
    );
    settled = rows.length;
  }

  // ── 2b) SPA de Playdoit (solo fútbol, tabla aparte; si falla no detiene lo demás) ──
  if (data.upcoming.some((m) => m.spa) || data.finished.some((m) => m.spaLed)) {
    await recordSpa(leagueId, data).catch((err) => console.error(`[spa] ${leagueId}:`, err));
  }

  // ── 3) Tus apuestas de esos partidos se resuelven solas ──
  const betsSettled = await autoSettleBets(leagueId);

  return { saved: up.length, settled, betsSettled };
}

/** Recorre todas las ligas (lo usa el cron diario). */
export async function recordAll() {
  const results = await Promise.allSettled(ALL_LEAGUES.map((l) => recordLeague(l.id, { force: true })));
  return Object.fromEntries(
    ALL_LEAGUES.map((l, i) => {
      const r = results[i];
      return [l.id, r.status === "fulfilled" ? r.value : { error: String(r.reason) }];
    }),
  );
}

// ── Estadísticas para la pantalla ─────────────────────

export type SeasonStats = {
  leagueId: string;
  season: string;
  settled: number;
  hits: number;
  pending: number;
  /** Error promedio de las probabilidades (0 = perfecto). null si aún no hay resultados */
  brier: number | null;
  conf: Record<"alta" | "media" | "baja", { hits: number; total: number }>;
  /** Partidos que tenían alerta ⚠️ de alineación o bajas */
  alerted: { hits: number; total: number };
  /**
   * Brier de Pinnacle (sin margen) y el nuestro (prob. final), SOLO en los mismos
   * partidos (los que tenían cuota de Pinnacle guardada), para compararlos parejo.
   */
  pinnacle: { n: number; brier: number | null; ours: number | null };
  /** Over/under del modelo (el más probable de cada partido). Desde el 1 dic 2026. */
  ou: Tally;
  /** Hándicap del modelo (el lado más probable, aunque no sea pick). Desde el 2 dic 2026. */
  spread: Tally;
  /** Picks 🟢 (Derecha o Pierna de parlay, de resultado o de over/under) y la ganancia apostando 1 unidad a cada uno */
  green: Tally & { profit: number };
  from: string;
  to: string;
};

/** Cuántas se calificaron, cuántas se ganaron y cuántas se devolvieron (push). */
export type Tally = { n: number; wins: number; pushes: number };

export type LegResult = "win" | "lose" | "push";

/** Un pick guardado (de resultado u over/under) y cómo le fue. */
export type SavedLeg = {
  label: string;
  prob: number | null;
  odds: number | null;
  grade: string | null;
  /** true = era pick (🟢/🟡 o sin momios); false = "sin pick" 🔴, solo dato */
  isPick: boolean;
  result: LegResult | null;
  /** Para calcular cómo va en vivo: "ml" | "spread" | "total", equipo, línea y over/under */
  market: "ml" | "spread" | "total";
  team: "home" | "away" | null;
  line: number | null;
  kind: "over" | "under" | null;
};

export type RecentPrediction = {
  leagueId: string;
  eventId: string;
  home: string;
  away: string;
  kickoff: string;
  rec: string;
  confidence: string;
  hp: number;
  dp: number;
  ap: number;
  score: string;
  hit: boolean;
  alert: string | null;
  side: SavedLeg | null;
  total: SavedLeg | null;
  /** Hándicap del modelo (solo dato). Desde el 2 dic 2026. */
  spread: SavedLeg | null;
};

/** Una fila de la tabla de calibración: partidos de una liga/temporada en un rango de probabilidad. */
export type CalibrationRow = {
  leagueId: string;
  season: string;
  /** "<50", "50-60", "60-70", "70-80" o "80+" (probabilidad del resultado recomendado) */
  bucket: string;
  n: number;
  /** Suma de las probabilidades predichas (en %), para sacar el promedio al juntar filas */
  predSum: number;
  hits: number;
};

export async function getTrackerStats(): Promise<{
  seasons: SeasonStats[];
  recent: RecentPrediction[];
  calibration: CalibrationRow[];
}> {
  await ensureSchema();
  const sql = getSql();
  const [rows, recentRows, calRows, extraRows] = await Promise.all([
    sql`
      SELECT league_id, season,
        count(*) FILTER (WHERE result IS NOT NULL)::int AS settled,
        count(*) FILTER (WHERE hit)::int AS hits,
        count(*) FILTER (WHERE result IS NULL)::int AS pending,
        avg( (hp / 100.0 - (result = 'Local')::int) ^ 2
           + (dp / 100.0 - (result = 'Empate')::int) ^ 2
           + (ap / 100.0 - (result = 'Visitante')::int) ^ 2 ) FILTER (WHERE result IS NOT NULL) AS brier,
        count(*) FILTER (WHERE result IS NOT NULL AND confidence = 'alta')::int  AS alta_total,
        count(*) FILTER (WHERE hit AND confidence = 'alta')::int                 AS alta_hits,
        count(*) FILTER (WHERE result IS NOT NULL AND confidence = 'media')::int AS media_total,
        count(*) FILTER (WHERE hit AND confidence = 'media')::int                AS media_hits,
        count(*) FILTER (WHERE result IS NOT NULL AND confidence = 'baja')::int  AS baja_total,
        count(*) FILTER (WHERE hit AND confidence = 'baja')::int                 AS baja_hits,
        count(*) FILTER (WHERE result IS NOT NULL AND alert IS NOT NULL)::int AS alert_total,
        count(*) FILTER (WHERE hit AND alert IS NOT NULL)::int                  AS alert_hits,
        -- Pinnacle contra nosotros, solo en partidos con cuota de Pinnacle guardada
        count(*) FILTER (WHERE result IS NOT NULL AND mkt_source = 'Pinnacle' AND mkt_hp IS NOT NULL)::int AS pin_n,
        avg( (mkt_hp / 100.0 - (result = 'Local')::int) ^ 2
           + (mkt_dp / 100.0 - (result = 'Empate')::int) ^ 2
           + (mkt_ap / 100.0 - (result = 'Visitante')::int) ^ 2 )
          FILTER (WHERE result IS NOT NULL AND mkt_source = 'Pinnacle' AND mkt_hp IS NOT NULL) AS pin_brier,
        avg( (hp / 100.0 - (result = 'Local')::int) ^ 2
           + (dp / 100.0 - (result = 'Empate')::int) ^ 2
           + (ap / 100.0 - (result = 'Visitante')::int) ^ 2 )
          FILTER (WHERE result IS NOT NULL AND mkt_source = 'Pinnacle' AND mkt_hp IS NOT NULL) AS pin_ours,
        -- Hándicap del modelo (desde el 2 dic 2026)
        count(*) FILTER (WHERE spread_result IS NOT NULL)::int AS sp_n,
        count(*) FILTER (WHERE spread_result = 'win')::int AS sp_wins,
        count(*) FILTER (WHERE spread_result = 'push')::int AS sp_pushes,
        min(kickoff) AS first_game, max(kickoff) AS last_game
      FROM predictions
      GROUP BY league_id, season`,
    // Las últimas 15 calificadas de CADA liga (para dividirlas por deporte en la pantalla).
    sql`
      SELECT * FROM (
        SELECT *, row_number() OVER (PARTITION BY league_id ORDER BY kickoff DESC) AS rn
        FROM predictions WHERE result IS NOT NULL
      ) t WHERE rn <= 15
      ORDER BY kickoff DESC`,
    // Calibración: ¿los partidos que dimos al 70 % se ganan ~70 % de las veces?
    sql`
      SELECT league_id, season, bucket, count(*)::int AS n, sum(p)::int AS pred_sum, count(*) FILTER (WHERE hit)::int AS hits
      FROM (
        SELECT league_id, season, hit, p,
          CASE WHEN p >= 80 THEN '80+' WHEN p >= 70 THEN '70-80' WHEN p >= 60 THEN '60-70'
               WHEN p >= 50 THEN '50-60' ELSE '<50' END AS bucket
        FROM (SELECT league_id, season, hit,
                CASE rec WHEN 'Local' THEN hp WHEN 'Empate' THEN dp ELSE ap END AS p
              FROM predictions WHERE result IS NOT NULL) t
      ) b
      GROUP BY league_id, season, bucket`,
    // Over/under y picks 🟢 (desde el 1 dic 2026, cuando se empezaron a guardar)
    sql`
      SELECT league_id, season,
        count(*) FILTER (WHERE kind = 'total')::int AS ou_n,
        count(*) FILTER (WHERE kind = 'total' AND res = 'win')::int AS ou_wins,
        count(*) FILTER (WHERE kind = 'total' AND res = 'push')::int AS ou_pushes,
        count(*) FILTER (WHERE green)::int AS g_n,
        count(*) FILTER (WHERE green AND res = 'win')::int AS g_wins,
        count(*) FILTER (WHERE green AND res = 'push')::int AS g_pushes,
        coalesce(sum(CASE WHEN NOT green THEN 0 WHEN res = 'win' THEN
                   CASE WHEN odds > 0 THEN odds / 100.0 ELSE 100.0 / abs(odds) END
                 WHEN res = 'lose' THEN -1 ELSE 0 END), 0) AS g_profit
      FROM (
        SELECT p.league_id, p.season, g.kind, g.res, g.odds,
          (g.is_pick AND g.grade IN ('derecha', 'parlay') AND g.odds IS NOT NULL) AS green
        FROM predictions p,
          LATERAL (VALUES ('side', p.side_result, p.side_odds, p.side_grade, p.side_is_pick),
                          ('total', p.total_result, p.total_odds, p.total_grade, p.total_is_pick))
            AS g(kind, res, odds, grade, is_pick)
        WHERE g.res IS NOT NULL
      ) x
      GROUP BY league_id, season`,
  ]);
  const extra = new Map(extraRows.map((r) => [`${r.league_id}|${r.season}`, r]));

  const seasons: SeasonStats[] = rows.map((r) => ({
    leagueId: String(r.league_id),
    season: String(r.season),
    settled: Number(r.settled),
    hits: Number(r.hits),
    pending: Number(r.pending),
    brier: r.brier === null ? null : Number(r.brier),
    conf: {
      alta: { hits: Number(r.alta_hits), total: Number(r.alta_total) },
      media: { hits: Number(r.media_hits), total: Number(r.media_total) },
      baja: { hits: Number(r.baja_hits), total: Number(r.baja_total) },
    },
    alerted: { hits: Number(r.alert_hits), total: Number(r.alert_total) },
    pinnacle: {
      n: Number(r.pin_n),
      brier: r.pin_brier === null ? null : Number(r.pin_brier),
      ours: r.pin_ours === null ? null : Number(r.pin_ours),
    },
    spread: { n: Number(r.sp_n), wins: Number(r.sp_wins), pushes: Number(r.sp_pushes) },
    ...(() => {
      const x = extra.get(`${r.league_id}|${r.season}`);
      return {
        ou: { n: Number(x?.ou_n ?? 0), wins: Number(x?.ou_wins ?? 0), pushes: Number(x?.ou_pushes ?? 0) },
        green: {
          n: Number(x?.g_n ?? 0),
          wins: Number(x?.g_wins ?? 0),
          pushes: Number(x?.g_pushes ?? 0),
          profit: Number(x?.g_profit ?? 0),
        },
      };
    })(),
    from: new Date(r.first_game as string).toISOString(),
    to: new Date(r.last_game as string).toISOString(),
  }));

  const recent: RecentPrediction[] = recentRows.map((r) => ({
    leagueId: String(r.league_id),
    eventId: String(r.event_id),
    home: String(r.home),
    away: String(r.away),
    kickoff: new Date(r.kickoff as string).toISOString(),
    rec: String(r.rec),
    confidence: String(r.confidence),
    hp: Number(r.hp),
    dp: Number(r.dp),
    ap: Number(r.ap),
    score: `${r.home_score} - ${r.away_score}`,
    hit: Boolean(r.hit),
    alert: r.alert ? String(r.alert) : null,
    ...savedLegs(r),
  }));

  const calibration: CalibrationRow[] = calRows.map((r) => ({
    leagueId: String(r.league_id),
    season: String(r.season),
    bucket: String(r.bucket),
    n: Number(r.n),
    predSum: Number(r.pred_sum),
    hits: Number(r.hits),
  }));

  return { seasons, recent, calibration };
}

type DbRow = Record<string, unknown>;
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Lee de una fila de la base de datos el pick de resultado y el over/under guardados. */
function savedLegs(r: DbRow): { side: SavedLeg | null; total: SavedLeg | null; spread: SavedLeg | null } {
  const spread: SavedLeg | null = r.spread_label
    ? {
        label: String(r.spread_label),
        prob: numOrNull(r.spread_prob),
        odds: numOrNull(r.spread_odds),
        grade: r.spread_grade ? String(r.spread_grade) : null,
        // Se muestra con su etiqueta si era 🟢/🟡; si no, como "solo dato" 🔴
        isPick: r.spread_grade === "derecha" || r.spread_grade === "parlay" || r.spread_grade === "caro",
        result: r.spread_result ? (String(r.spread_result) as LegResult) : null,
        market: "spread",
        team: r.spread_team === "home" || r.spread_team === "away" ? r.spread_team : null,
        line: numOrNull(r.spread_line),
        kind: null,
      }
    : null;
  const legOf = (p: "side" | "total"): SavedLeg | null =>
    r[`${p}_label`]
      ? {
          label: String(r[`${p}_label`]),
          prob: numOrNull(r[`${p}_prob`]),
          odds: numOrNull(r[`${p}_odds`]),
          grade: r[`${p}_grade`] ? String(r[`${p}_grade`]) : null,
          isPick: Boolean(r[`${p}_is_pick`]),
          result: r[`${p}_result`] ? (String(r[`${p}_result`]) as LegResult) : null,
          market: p === "total" ? "total" : r.side_market === "spread" ? "spread" : "ml",
          team: p === "side" && (r.side_team === "home" || r.side_team === "away") ? r.side_team : null,
          line: numOrNull(r[`${p}_line`]),
          kind: p === "total" ? (r.total_kind === "under" ? "under" : "over") : null,
        }
      : null;
  return { side: legOf("side"), total: legOf("total"), spread };
}

// ── Predicción guardada de partidos en vivo o terminados ──

/** Lo que dijo el modelo ANTES de un partido (para "En vivo" y "Resultados recientes"). */
export type SavedPrediction = {
  eventId: string;
  hp: number;
  dp: number;
  ap: number;
  rec: string;
  confidence: string;
  hit: boolean | null;
  side: SavedLeg | null;
  total: SavedLeg | null;
  spread: SavedLeg | null;
  xgHome: number | null;
  xgAway: number | null;
  projTotal: number | null;
};

/** Predicciones guardadas de una liga para esos partidos. Si no hay base de datos, regresa vacío. */
export async function getSavedPredictions(leagueId: string, eventIds: string[]): Promise<Map<string, SavedPrediction>> {
  const out = new Map<string, SavedPrediction>();
  if (!hasDb() || eventIds.length === 0) return out;
  try {
    await ensureSchema();
    const rows = await getSql().query(
      `SELECT * FROM predictions WHERE league_id = $1 AND event_id = ANY($2::text[])`,
      [leagueId, eventIds],
    );
    for (const r of rows as DbRow[]) {
      out.set(String(r.event_id), {
        eventId: String(r.event_id),
        hp: Number(r.hp),
        dp: Number(r.dp),
        ap: Number(r.ap),
        rec: String(r.rec),
        confidence: String(r.confidence),
        hit: r.hit === null ? null : Boolean(r.hit),
        ...savedLegs(r),
        xgHome: numOrNull(r.xg_home),
        xgAway: numOrNull(r.xg_away),
        projTotal: numOrNull(r.proj_total),
      });
    }
  } catch (err) {
    console.error(`[tracker] predicciones guardadas ${leagueId}:`, err);
  }
  return out;
}

// ── Resumen para Inicio: "última actualización del modelo" ──

export type ModelPulse = {
  sportId: string;
  /** Últimos 7 días */
  week: { settled: number; hits: number; ou: Tally; spread: Tally; green: Tally & { profit: number } };
  /** Temporada actual completa (todas las ligas del deporte) */
  season: { settled: number; hits: number };
};

/** Aciertos de los últimos 7 días por deporte, y cuándo se calificó el último partido. */
export async function getModelPulse(): Promise<{ sports: ModelPulse[]; lastSettled: string | null; newResults24h: number }> {
  await ensureSchema();
  const sql = getSql();
  const [weekRows, legRows, seasonRows, lastRows] = await Promise.all([
    sql`
      SELECT league_id, count(*)::int AS settled, count(*) FILTER (WHERE hit)::int AS hits,
        count(*) FILTER (WHERE spread_result IS NOT NULL)::int AS sp_n,
        count(*) FILTER (WHERE spread_result = 'win')::int AS sp_wins,
        count(*) FILTER (WHERE spread_result = 'push')::int AS sp_pushes
      FROM predictions WHERE result IS NOT NULL AND kickoff > now() - interval '7 days'
      GROUP BY league_id`,
    sql`
      SELECT p.league_id,
        count(*) FILTER (WHERE g.kind = 'total')::int AS ou_n,
        count(*) FILTER (WHERE g.kind = 'total' AND g.res = 'win')::int AS ou_wins,
        count(*) FILTER (WHERE g.kind = 'total' AND g.res = 'push')::int AS ou_pushes,
        count(*) FILTER (WHERE g.green)::int AS g_n,
        count(*) FILTER (WHERE g.green AND g.res = 'win')::int AS g_wins,
        count(*) FILTER (WHERE g.green AND g.res = 'push')::int AS g_pushes,
        coalesce(sum(CASE WHEN NOT g.green THEN 0 WHEN g.res = 'win' THEN
                   CASE WHEN g.odds > 0 THEN g.odds / 100.0 ELSE 100.0 / abs(g.odds) END
                 WHEN g.res = 'lose' THEN -1 ELSE 0 END), 0) AS g_profit
      FROM predictions p,
        LATERAL (VALUES ('side', p.side_result, p.side_odds,
                          p.side_is_pick AND p.side_grade IN ('derecha', 'parlay') AND p.side_odds IS NOT NULL),
                        ('total', p.total_result, p.total_odds,
                          p.total_is_pick AND p.total_grade IN ('derecha', 'parlay') AND p.total_odds IS NOT NULL))
          AS g(kind, res, odds, green)
      WHERE g.res IS NOT NULL AND p.kickoff > now() - interval '7 days'
      GROUP BY p.league_id`,
    // Temporada actual = la más reciente de cada liga
    sql`
      SELECT league_id, count(*) FILTER (WHERE result IS NOT NULL)::int AS settled, count(*) FILTER (WHERE hit)::int AS hits
      FROM predictions p
      WHERE season = (SELECT max(season) FROM predictions q WHERE q.league_id = p.league_id)
      GROUP BY league_id`,
    sql`
      SELECT max(settled_at) AS last,
        count(*) FILTER (WHERE settled_at > now() - interval '24 hours')::int AS new24
      FROM predictions WHERE result IS NOT NULL`,
  ]);

  const byLeague = <T extends DbRow>(rows: T[]) => new Map(rows.map((r) => [String(r.league_id), r]));
  const week = byLeague(weekRows as DbRow[]);
  const legs = byLeague(legRows as DbRow[]);
  const season = byLeague(seasonRows as DbRow[]);
  const n = (r: DbRow | undefined, k: string) => Number(r?.[k] ?? 0);

  const sports: ModelPulse[] = SPORTS.map((sport) => {
    const ids = sport.leagues.map((l) => l.id);
    const add = (m: Map<string, DbRow>, k: string) => ids.reduce((a, id) => a + n(m.get(id), k), 0);
    return {
      sportId: sport.id,
      week: {
        settled: add(week, "settled"),
        hits: add(week, "hits"),
        ou: { n: add(legs, "ou_n"), wins: add(legs, "ou_wins"), pushes: add(legs, "ou_pushes") },
        spread: { n: add(week, "sp_n"), wins: add(week, "sp_wins"), pushes: add(week, "sp_pushes") },
        green: { n: add(legs, "g_n"), wins: add(legs, "g_wins"), pushes: add(legs, "g_pushes"), profit: add(legs, "g_profit") },
      },
      season: { settled: add(season, "settled"), hits: add(season, "hits") },
    };
  });

  const last = (lastRows as DbRow[])[0];
  return {
    sports,
    lastSettled: last?.last ? new Date(last.last as string).toISOString() : null,
    newResults24h: n(last, "new24"),
  };
}
