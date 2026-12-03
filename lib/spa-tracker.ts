import "server-only";
import { ensureSchema, getSql, hasDb } from "./db";
import { ALL_LEAGUES } from "./leagues";
import type { LeagueData } from "./picks";
import { recommendSpa, toDecimal, type SpaSide } from "./spa-math";

// Tracker del SPA (tabla `spa` en Neon, ver lib/db.ts):
// 1) ANTES del partido guardamos el % de SPA de cada equipo (se congela al empezar).
// 2) Tú escribes el momio de Playdoit en la cajita (se guarda con saveSpaOdds).
// 3) Al terminar, con los minutos de los goles, vemos quién estuvo arriba alguna vez.
// Así se mide "dije 55 %, ¿se cobró el 55 %?" por liga (sale en /aciertos).

type Odds = { home: number | null; away: number | null };

/** Lo llama recordLeague (lib/tracker.ts) en cada liga de fútbol. */
export async function recordSpa(leagueId: string, data: Extract<LeagueData, { ok: true }>) {
  const sql = getSql();
  const now = Date.now();

  // ── 1) % antes del partido (y lo que se recomienda con los momios que ya escribiste) ──
  const up = data.upcoming.filter((m) => m.spa && Date.parse(m.kickoff) > now);
  if (up.length > 0) {
    const odds = await getSpaOdds(leagueId, up.map((m) => m.id));
    const recs = up.map((m) => recommendSpa(m.spa!, odds.get(m.id) ?? {}));
    await sql.query(
      `INSERT INTO spa (league_id, event_id, kickoff, home, away, home_prob, away_prob, home_raw, away_raw, rec_side, rec_kind)
       SELECT $1, * FROM unnest($2::text[], $3::timestamptz[], $4::text[], $5::text[], $6::smallint[], $7::smallint[],
                                $8::smallint[], $9::smallint[], $10::text[], $11::text[])
       ON CONFLICT (league_id, event_id) DO UPDATE SET
         kickoff = EXCLUDED.kickoff, home = EXCLUDED.home, away = EXCLUDED.away,
         home_prob = EXCLUDED.home_prob, away_prob = EXCLUDED.away_prob,
         home_raw = EXCLUDED.home_raw, away_raw = EXCLUDED.away_raw,
         rec_side = EXCLUDED.rec_side, rec_kind = EXCLUDED.rec_kind, updated_at = now()
       -- una vez que el partido empezó, queda congelado
       WHERE spa.settled_at IS NULL AND spa.kickoff > now()`,
      [
        leagueId,
        up.map((m) => m.id),
        up.map((m) => m.kickoff),
        up.map((m) => m.home),
        up.map((m) => m.away),
        up.map((m) => m.spa!.home),
        up.map((m) => m.spa!.away),
        up.map((m) => m.spa!.rawHome),
        up.map((m) => m.spa!.rawAway),
        recs.map((r) => r.side),
        // En observación o en calibración se guarda lo que hubiera recomendado, marcado como "observa"
        recs.map((r, i) => (up[i].observe || up[i].spa!.calibrating ? "observa" : r.kind)),
      ],
    );
  }

  // ── 2) Partidos terminados: ¿quién estuvo arriba alguna vez? ──
  const done = data.finished.filter((m) => m.status === "final" && m.spaLed);
  if (done.length > 0) {
    await sql.query(
      `UPDATE spa s SET home_led = r.hl, away_led = r.al, settled_at = now()
       FROM unnest($2::text[], $3::boolean[], $4::boolean[]) AS r(event_id, hl, al)
       WHERE s.league_id = $1 AND s.event_id = r.event_id AND s.settled_at IS NULL
         AND s.kickoff <= now() AND s.home_prob IS NOT NULL`,
      [leagueId, done.map((m) => m.id), done.map((m) => m.spaLed!.home), done.map((m) => m.spaLed!.away)],
    );
  }
}

/** Momios de Playdoit que ya escribiste, por partido. */
export async function getSpaOdds(leagueId: string, eventIds: string[]): Promise<Map<string, Odds>> {
  const out = new Map<string, Odds>();
  if (!hasDb() || eventIds.length === 0) return out;
  await ensureSchema();
  const rows = await getSql().query(
    `SELECT event_id, home_odds, away_odds FROM spa WHERE league_id = $1 AND event_id = ANY($2::text[])`,
    [leagueId, eventIds],
  );
  for (const r of rows as { event_id: string; home_odds: number | null; away_odds: number | null }[])
    out.set(r.event_id, { home: r.home_odds, away: r.away_odds });
  return out;
}

export type SpaMatchInfo = {
  leagueId: string;
  eventId: string;
  kickoff: string;
  home: string;
  away: string;
  probs: { home: number; away: number; rawHome: number; rawAway: number };
};

/**
 * Guarda (o borra, con null) el momio de Playdoit de un lado. Solo antes de que
 * empiece el partido. Regresa false si ya empezó.
 */
export async function saveSpaOdds(info: SpaMatchInfo, side: SpaSide, odds: number | null) {
  if (!hasDb()) throw new Error("Sin base de datos");
  if (Date.parse(info.kickoff) <= Date.now()) return false;
  await ensureSchema();
  const sql = getSql();
  // Si el tracker todavía no creó la fila, la creamos con los % que se ven en la tabla.
  await sql.query(
    `INSERT INTO spa (league_id, event_id, kickoff, home, away, home_prob, away_prob, home_raw, away_raw)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (league_id, event_id) DO NOTHING`,
    [info.leagueId, info.eventId, info.kickoff, info.home, info.away, info.probs.home, info.probs.away, info.probs.rawHome, info.probs.rawAway],
  );
  const col = side === "home" ? "home_odds" : "away_odds";
  const rows = (await sql.query(
    `UPDATE spa SET ${col} = $3, updated_at = now()
     WHERE league_id = $1 AND event_id = $2 AND kickoff > now() AND settled_at IS NULL
     RETURNING home_prob, away_prob, home_odds, away_odds`,
    [info.leagueId, info.eventId, odds],
  )) as { home_prob: number; away_prob: number; home_odds: number | null; away_odds: number | null }[];
  if (rows.length === 0) return false;
  const r = rows[0];
  const rec = recommendSpa({ home: r.home_prob, away: r.away_prob }, { home: r.home_odds, away: r.away_odds });
  await sql.query(`UPDATE spa SET rec_side = $3, rec_kind = CASE WHEN rec_kind = 'observa' THEN 'observa' ELSE $4 END WHERE league_id = $1 AND event_id = $2`, [
    info.leagueId,
    info.eventId,
    rec.side,
    rec.kind,
  ]);
  return true;
}

// ── Estadísticas para /aciertos ───────────────────────

export type SpaLeagueStats = {
  leagueId: string;
  /** Partidos calificados */
  n: number;
  /** Los dos lados juntos: % promedio que dimos vs % que de verdad se cobró */
  pred: number;
  real: number;
  /** El SPA recomendado: cuántos, cuántos se cobraron y su % promedio */
  rec: { n: number; wins: number; pred: number };
  /** Recomendados con momio de Playdoit escrito: cuántos y ganancia apostando 1 a cada uno */
  withOdds: { n: number; profit: number };
};

export type SpaStats = { leagues: SpaLeagueStats[]; bins: { from: number; n: number; pred: number; real: number }[] };

export async function getSpaStats(): Promise<SpaStats> {
  if (!hasDb()) return { leagues: [], bins: [] };
  await ensureSchema();
  const rows = (await getSql().query(
    `SELECT league_id, home_prob, away_prob, home_odds, away_odds, rec_side, rec_kind, home_led, away_led
     FROM spa WHERE settled_at IS NOT NULL AND home_prob IS NOT NULL`,
  )) as {
    league_id: string;
    home_prob: number;
    away_prob: number;
    home_odds: number | null;
    away_odds: number | null;
    rec_side: SpaSide | null;
    rec_kind: string | null;
    home_led: boolean;
    away_led: boolean;
  }[];

  const pts = rows.flatMap((r) => [
    { league: r.league_id, p: r.home_prob, y: r.home_led ? 100 : 0 },
    { league: r.league_id, p: r.away_prob, y: r.away_led ? 100 : 0 },
  ]);
  const leagues: SpaLeagueStats[] = [];
  for (const l of ALL_LEAGUES) {
    const lr = rows.filter((r) => r.league_id === l.id);
    if (lr.length === 0) continue;
    const lp = pts.filter((x) => x.league === l.id);
    const rec = lr.filter((r) => r.rec_side && r.rec_kind !== "observa");
    const led = (r: (typeof rows)[number]) => (r.rec_side === "home" ? r.home_led : r.away_led);
    const withOdds = rec.filter((r) => (r.rec_side === "home" ? r.home_odds : r.away_odds) != null);
    leagues.push({
      leagueId: l.id,
      n: lr.length,
      pred: avg(lp.map((x) => x.p)),
      real: avg(lp.map((x) => x.y)),
      rec: {
        n: rec.length,
        wins: rec.filter(led).length,
        pred: avg(rec.map((r) => (r.rec_side === "home" ? r.home_prob : r.away_prob))),
      },
      withOdds: {
        n: withOdds.length,
        profit: withOdds.reduce((s, r) => {
          const o = (r.rec_side === "home" ? r.home_odds : r.away_odds)!;
          return s + (led(r) ? toDecimal(o) - 1 : -1);
        }, 0),
      },
    });
  }

  const bins = [];
  for (let from = 0; from < 100; from += 10) {
    const b = pts.filter((x) => x.p >= from && (x.p < from + 10 || from === 90));
    if (b.length) bins.push({ from, n: b.length, pred: avg(b.map((x) => x.p)), real: avg(b.map((x) => x.y)) });
  }
  return { leagues, bins };
}

const avg = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
