import "server-only";
import { ensureSchema, getSql } from "./db";

// Tracker de apuestas: lectura y escritura en la tabla "bets" de Neon.

export type BetStatus = "pendiente" | "ganada" | "perdida" | "nula";

export type Bet = {
  id: number;
  createdAt: string;
  leagueId: string | null;
  eventId: string | null;
  kickoff: string | null;
  match: string;
  selection: string;
  oddsInput: string;
  odds: number;
  modelProb: number | null;
  stake: number;
  status: BetStatus;
  profit: number;
  settledAt: string | null;
  alert: string | null;
  source: string;
};

const toIso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export async function listBets(): Promise<Bet[]> {
  await ensureSchema();
  const rows = await getSql()`SELECT * FROM bets ORDER BY created_at DESC, id DESC`;
  return rows.map((r) => ({
    id: Number(r.id),
    createdAt: toIso(r.created_at)!,
    leagueId: r.league_id ? String(r.league_id) : null,
    eventId: r.event_id ? String(r.event_id) : null,
    kickoff: toIso(r.kickoff),
    match: String(r.match),
    selection: String(r.selection),
    oddsInput: String(r.odds_input),
    odds: Number(r.odds),
    modelProb: r.model_prob === null ? null : Number(r.model_prob),
    stake: Number(r.stake),
    status: String(r.status) as BetStatus,
    profit: Number(r.profit),
    settledAt: toIso(r.settled_at),
    alert: r.alert ? String(r.alert) : null,
    source: String(r.source),
  }));
}

export async function insertBet(b: {
  leagueId: string | null;
  eventId: string | null;
  kickoff: string | null;
  match: string;
  selection: string;
  oddsInput: string;
  odds: number;
  modelProb: number | null;
  stake: number;
  alert: string | null;
  status?: BetStatus;
  profit?: number;
  createdAt?: string;
  source?: string;
}) {
  await ensureSchema();
  const status = b.status ?? "pendiente";
  await getSql()`
    INSERT INTO bets (league_id, event_id, kickoff, match, selection, odds_input, odds, model_prob, stake, alert,
                      status, profit, settled_at, created_at, source)
    VALUES (${b.leagueId}, ${b.eventId}, ${b.kickoff}, ${b.match}, ${b.selection}, ${b.oddsInput}, ${b.odds},
            ${b.modelProb}, ${b.stake}, ${b.alert}, ${status}, ${b.profit ?? 0},
            ${status === "pendiente" ? null : new Date().toISOString()}, ${b.createdAt ?? new Date().toISOString()},
            ${b.source ?? "app"})`;
}

/** Marca una apuesta como ganada, perdida o nula (o la regresa a pendiente) y calcula la ganancia. */
export async function setBetStatus(id: number, status: BetStatus) {
  await ensureSchema();
  await getSql()`
    UPDATE bets SET
      status = ${status},
      profit = CASE ${status} WHEN 'ganada' THEN round(stake * (odds - 1), 2) WHEN 'perdida' THEN -stake ELSE 0 END,
      settled_at = CASE WHEN ${status} = 'pendiente' THEN NULL ELSE now() END
    WHERE id = ${id}`;
}

export async function deleteBet(id: number) {
  await ensureSchema();
  await getSql()`DELETE FROM bets WHERE id = ${id}`;
}

/**
 * Resuelve solas las apuestas pendientes de partidos que ya terminaron,
 * usando el resultado que guardó el tracker de aciertos.
 * Solo aplica a apuestas 1X2 (Local / Empate / Visitante) hechas desde la app.
 */
export async function autoSettleBets(leagueId: string) {
  const rows = await getSql()`
    UPDATE bets b SET
      status = CASE WHEN p.result = b.selection THEN 'ganada' ELSE 'perdida' END,
      profit = CASE WHEN p.result = b.selection THEN round(b.stake * (b.odds - 1), 2) ELSE -b.stake END,
      settled_at = now()
    FROM predictions p
    WHERE b.status = 'pendiente' AND b.league_id = ${leagueId}
      AND p.league_id = b.league_id AND p.event_id = b.event_id AND p.result IS NOT NULL
      AND b.selection IN ('Local', 'Empate', 'Visitante')
    RETURNING b.id`;
  return rows.length;
}

// ── Banca inicial (se guarda en la tabla settings) ──

export async function getBankroll(): Promise<number> {
  await ensureSchema();
  const rows = await getSql()`SELECT value FROM settings WHERE key = 'bankroll'`;
  return rows.length ? Number(rows[0].value) : 1000;
}

export async function setBankroll(value: number) {
  await ensureSchema();
  await getSql()`
    INSERT INTO settings (key, value) VALUES ('bankroll', ${String(value)})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}
