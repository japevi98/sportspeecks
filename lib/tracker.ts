import "server-only";
import { autoSettleBets } from "./bets";
import { ensureSchema, getSql, hasDb } from "./db";
import { ALL_LEAGUES } from "./leagues";
import { confidenceOf, getLeagueData } from "./picks";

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
    // unnest() convierte listas en filas: así guardamos todos en una sola consulta.
    await sql.query(
      `INSERT INTO predictions (league_id, event_id, season, kickoff, home, away, hp, dp, ap, rec, confidence, alert,
                               model_hp, model_dp, model_ap, mkt_hp, mkt_dp, mkt_ap, mkt_source)
       SELECT $1, * FROM unnest($2::text[], $3::text[], $4::timestamptz[], $5::text[], $6::text[],
                                $7::smallint[], $8::smallint[], $9::smallint[], $10::text[], $11::text[], $12::text[],
                                $13::smallint[], $14::smallint[], $15::smallint[],
                                $16::smallint[], $17::smallint[], $18::smallint[], $19::text[])
       ON CONFLICT (league_id, event_id) DO UPDATE SET
         season = EXCLUDED.season, kickoff = EXCLUDED.kickoff, home = EXCLUDED.home, away = EXCLUDED.away,
         hp = EXCLUDED.hp, dp = EXCLUDED.dp, ap = EXCLUDED.ap, rec = EXCLUDED.rec,
         confidence = EXCLUDED.confidence, alert = EXCLUDED.alert,
         model_hp = EXCLUDED.model_hp, model_dp = EXCLUDED.model_dp, model_ap = EXCLUDED.model_ap,
         mkt_hp = EXCLUDED.mkt_hp, mkt_dp = EXCLUDED.mkt_dp, mkt_ap = EXCLUDED.mkt_ap,
         mkt_source = EXCLUDED.mkt_source, updated_at = now()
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
         settled_at = now()
       FROM unnest($2::text[], $3::smallint[], $4::smallint[]) AS r(event_id, hs, aws)
       WHERE p.league_id = $1 AND p.event_id = r.event_id AND p.result IS NULL
       RETURNING p.event_id`,
      [leagueId, done.map((m) => m.id), done.map((m) => m.homeScore), done.map((m) => m.awayScore)],
    );
    settled = rows.length;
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
  from: string;
  to: string;
};

export type RecentPrediction = {
  leagueId: string;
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
  const [rows, recentRows, calRows] = await Promise.all([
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
        min(kickoff) AS first_game, max(kickoff) AS last_game
      FROM predictions
      GROUP BY league_id, season`,
    sql`
      SELECT league_id, home, away, kickoff, rec, confidence, hp, dp, ap, home_score, away_score, hit, alert
      FROM predictions WHERE result IS NOT NULL
      ORDER BY kickoff DESC LIMIT 25`,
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
  ]);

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
    from: new Date(r.first_game as string).toISOString(),
    to: new Date(r.last_game as string).toISOString(),
  }));

  const recent: RecentPrediction[] = recentRows.map((r) => ({
    leagueId: String(r.league_id),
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
