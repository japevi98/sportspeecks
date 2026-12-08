"use server";

import { revalidatePath } from "next/cache";
import { deleteBet, insertBet, setBankroll, setBetStatus, type BetStatus } from "@/lib/bets";
import { deleteManualPick, insertManualPick, setManualResult, sportOfLeague, type ManualMarket, type ManualResult } from "@/lib/manual-picks";
import { getLeague } from "@/lib/leagues";
import { parseOdds } from "@/lib/odds";
import { getLeagueData, type Recommendation } from "@/lib/picks";
import { isLoggedIn } from "@/lib/session";

// Acciones del servidor del tracker de apuestas (guardar, marcar, borrar...).
// Cada una revisa primero que tengas sesión: aunque la página sea privada,
// alguien podría intentar llamar a la acción directamente.

export type BetFormState = { ok?: boolean; error?: string } | undefined;

const SELECTIONS: Recommendation[] = ["Local", "Empate", "Visitante"];

export async function addBet(_prev: BetFormState, form: FormData): Promise<BetFormState> {
  if (!(await isLoggedIn())) return { error: "Tu sesión expiró. Vuelve a entrar." };

  const oddsInput = String(form.get("odds") ?? "").trim();
  const odds = parseOdds(oddsInput);
  if (!odds) return { error: "La cuota no es válida. Ejemplos: 1.85, -150, +200." };

  const stake = Number(String(form.get("stake") ?? "").replace(",", "."));
  if (!Number.isFinite(stake) || stake <= 0) return { error: "El monto tiene que ser mayor a 0." };

  const matchKey = String(form.get("match") ?? "");

  // ── Apuesta manual (partido que no está en la app) ──
  if (matchKey === "manual") {
    const match = String(form.get("manualMatch") ?? "").trim();
    const selection = String(form.get("manualSelection") ?? "").trim();
    if (!match || !selection) return { error: "Escribe el partido y tu selección." };
    const probText = String(form.get("manualProb") ?? "").trim();
    const prob = probText ? Number(probText.replace(",", ".")) / 100 : null;
    if (prob !== null && !(prob > 0 && prob < 1)) return { error: "La probabilidad debe estar entre 1 y 99 %." };
    await insertBet({
      leagueId: null, eventId: null, kickoff: null, match, selection, oddsInput, odds, modelProb: prob, stake, alert: null,
    });
    revalidatePath("/tracker");
    return { ok: true };
  }

  // ── Apuesta a un partido de la app: el servidor vuelve a calcular la probabilidad ──
  const [leagueId, eventId] = matchKey.split("|");
  const league = getLeague(leagueId ?? "");
  const selection = String(form.get("selection") ?? "") as Recommendation;
  if (!league || !eventId) return { error: "Elige un partido." };
  if (!SELECTIONS.includes(selection)) return { error: "Elige Local, Empate o Visitante." };

  const data = await getLeagueData(league.id);
  const m = data.ok ? data.upcoming.find((x) => x.id === eventId) : undefined;
  if (!m) return { error: "Ese partido ya no está disponible (¿ya empezó?)." };
  if (selection === "Empate" && m.dp === 0) return { error: "En este deporte no hay empate." };

  const pct = selection === "Local" ? m.hp : selection === "Empate" ? m.dp : m.ap;
  await insertBet({
    leagueId: league.id,
    eventId,
    kickoff: m.kickoff,
    match: `${m.home} vs ${m.away}`,
    selection,
    oddsInput,
    odds,
    modelProb: pct / 100,
    stake,
    alert: m.alerts.length ? m.alerts.map((a) => a.text).join(" | ") : null,
  });
  revalidatePath("/tracker");
  return { ok: true };
}

export async function changeBetStatus(form: FormData) {
  if (!(await isLoggedIn())) return;
  const id = Number(form.get("id"));
  const status = String(form.get("status")) as BetStatus;
  if (!Number.isInteger(id) || !["pendiente", "ganada", "perdida", "nula"].includes(status)) return;
  await setBetStatus(id, status);
  revalidatePath("/tracker");
}

export async function removeBet(form: FormData) {
  if (!(await isLoggedIn())) return;
  const id = Number(form.get("id"));
  if (!Number.isInteger(id)) return;
  await deleteBet(id);
  revalidatePath("/tracker");
}

export async function saveBankroll(form: FormData) {
  if (!(await isLoggedIn())) return;
  const value = Number(String(form.get("bankroll") ?? "").replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return;
  await setBankroll(value);
  revalidatePath("/tracker");
}

/** Importa las apuestas que la versión anterior guardaba en el navegador (localStorage "sp_bets"). */
export async function importLegacyBets(json: string): Promise<{ imported: number; error?: string }> {
  if (!(await isLoggedIn())) return { imported: 0, error: "Tu sesión expiró." };
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch {
    return { imported: 0, error: "No se pudo leer el formato." };
  }
  if (!Array.isArray(list)) return { imported: 0, error: "No se encontró una lista de apuestas." };

  let imported = 0;
  for (const raw of list.slice(0, 1000)) {
    const b = raw as Record<string, unknown>;
    const odds = Number(b.odds), stake = Number(b.stake);
    if (!(odds > 1) || !(stake > 0) || typeof b.match !== "string") continue;
    const status: BetStatus = b.result === "win" ? "ganada" : b.result === "loss" ? "perdida" : "pendiente";
    await insertBet({
      leagueId: null,
      eventId: null,
      kickoff: null,
      match: `${b.match}${typeof b.league === "string" ? ` (${b.league})` : ""}`,
      selection: typeof b.pick === "string" ? b.pick : "?",
      oddsInput: String(odds),
      odds,
      modelProb: null,
      stake,
      alert: null,
      status,
      profit: status === "ganada" ? Math.round(stake * (odds - 1) * 100) / 100 : status === "perdida" ? -stake : 0,
      createdAt: typeof b.id === "number" ? new Date(b.id).toISOString() : undefined,
      source: "legacy",
    });
    imported++;
  }
  revalidatePath("/tracker");
  return { imported };
}

// ── Picks manuales (plan v0.5, punto 5) ─────────────────

export type ManualFormState = { ok?: boolean; error?: string } | undefined;

const MARKETS: ManualMarket[] = ["ml", "spread", "total", "prop", "otro"];
const SPORT_IDS = ["soccer", "basketball", "hockey", "american"];

export async function addManualPick(_prev: ManualFormState, form: FormData): Promise<ManualFormState> {
  if (!(await isLoggedIn())) return { error: "Tu sesión expiró. Vuelve a entrar." };

  const oddsInput = String(form.get("odds") ?? "").trim();
  const odds = parseOdds(oddsInput);
  if (!odds) return { error: "El momio no es válido. Ejemplos: 1.85, -150, +200." };
  const market = String(form.get("market") ?? "") as ManualMarket;
  if (!MARKETS.includes(market)) return { error: "Elige el mercado." };
  const reason = String(form.get("reason") ?? "").trim().slice(0, 200) || null;
  const lineText = String(form.get("line") ?? "").trim().replace(",", ".");
  const line = lineText ? Number(lineText) : null;
  if (line !== null && !Number.isFinite(line)) return { error: "La línea no es un número (ej. -1.5 o 2.5)." };

  const matchKey = String(form.get("match") ?? "");
  let sport: string, leagueId: string | null = null, eventId: string | null = null, kickoff: string | null = null, match: string;
  let home = "Local", away = "Visita";
  if (matchKey === "manual") {
    match = String(form.get("manualMatch") ?? "").trim();
    sport = String(form.get("sport") ?? "");
    if (!match) return { error: "Escribe el partido." };
    if (!SPORT_IDS.includes(sport)) return { error: "Elige el deporte." };
  } else {
    const [lid, eid] = matchKey.split("|");
    const league = getLeague(lid ?? "");
    if (!league || !eid) return { error: "Elige un partido." };
    const data = await getLeagueData(league.id);
    const m = data.ok ? data.upcoming.find((x) => x.id === eid) : undefined;
    if (!m) return { error: "Ese partido ya no está disponible (¿ya empezó?)." };
    sport = sportOfLeague(league.id);
    leagueId = league.id;
    eventId = eid;
    kickoff = m.kickoff;
    match = `${m.home} vs ${m.away}`;
    home = m.home;
    away = m.away;
  }

  // Qué se apostó: en ML/hándicap/total se elige el lado; en prop/otro se escribe.
  let side: string | null = null, pick: string;
  if (market === "prop" || market === "otro") {
    pick = String(form.get("pick") ?? "").trim().slice(0, 120);
    if (!pick) return { error: "Escribe tu pick (ej. LeBron más de 25.5 puntos)." };
  } else {
    side = String(form.get("side") ?? "");
    const sides = market === "total" ? ["over", "under"] : market === "ml" ? ["home", "away", "draw"] : ["home", "away"];
    if (!sides.includes(side)) return { error: "Elige tu lado." };
    if (market === "ml" && side === "draw" && sport !== "soccer") return { error: "En este deporte no hay empate." };
    if (market !== "ml" && line === null) return { error: "Escribe la línea (ej. -1.5 o 2.5)." };
    const team = side === "home" ? home : side === "away" ? away : "";
    pick =
      market === "ml"
        ? side === "draw" ? "Empate" : `${team} gana`
        : market === "spread"
          ? `${team} ${line! > 0 ? "+" : ""}${line}`
          : `${side === "over" ? "Más" : "Menos"} de ${line}`;
  }

  await insertManualPick({ sport, leagueId, eventId, kickoff, match, market, side, line: market === "ml" ? null : line, pick, oddsInput, odds, reason });
  revalidatePath("/tracker");
  return { ok: true };
}

export async function markManualPick(form: FormData) {
  if (!(await isLoggedIn())) return;
  const id = Number(form.get("id"));
  const result = String(form.get("result"));
  if (!Number.isInteger(id) || !["win", "lose", "push", "pendiente"].includes(result)) return;
  await setManualResult(id, result === "pendiente" ? null : (result as ManualResult));
  revalidatePath("/tracker");
}

export async function removeManualPick(form: FormData) {
  if (!(await isLoggedIn())) return;
  const id = Number(form.get("id"));
  if (!Number.isInteger(id)) return;
  await deleteManualPick(id);
  revalidatePath("/tracker");
}
