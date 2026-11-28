"use server";

import { revalidatePath } from "next/cache";
import { deleteBet, insertBet, setBankroll, setBetStatus, type BetStatus } from "@/lib/bets";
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
