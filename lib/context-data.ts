import "server-only";
import { cacheLife } from "next/cache";
import { buildClubRatings, loadHistory, type HistMatch } from "./club-elo";
import {
  collectSamples,
  ContextTracker,
  FACTOR_LABEL,
  learnSport,
  SPORT_FACTORS,
  sportOf,
  type CtxBase,
  type CtxGame,
  type ContextWeights,
  type FactorId,
} from "./context";
import { buildUsRatings, loadUsGames } from "./us-elo";

// 🧭 Capa de contexto: la parte que descarga datos (la matemática está en lib/context.ts).
// - getContextNotes: la nota de contexto de los partidos por jugarse de una liga.
// - learnContextWeights: la prueba con partidos pasados; la corre el parche diario (lib/patch.ts).

/** Un renglón de la nota de contexto. */
export type ContextItem = {
  id: FactorId | "weather";
  label: string;
  text: string;
  /** A quién le ayuda el factor (aunque no mueva la probabilidad) */
  favors: "home" | "away" | null;
  /** Ajuste en puntos de Elo (peso × x). 0 = solo información */
  elo: number;
  /** Cuántos puntos de % le movió al local (lo llena lib/picks.ts) */
  pts?: number;
  /** "fútbol general" si el peso viene del fútbol en general */
  source?: string;
};

export type ContextNote = {
  items: ContextItem[];
  /** Ajuste total en puntos de Elo a favor del local (se suma al Elo del modelo) */
  elo: number;
  /** Cuántos puntos de % le movió en total al local (lo llena lib/picks.ts) */
  pts?: number;
  /** true si el modelo de ese partido no es Elo (equipo con pocos partidos): no se pudo aplicar */
  notApplied?: boolean;
};

export type UpcomingRef = { id: string; date: string; homeId: string; awayId: string; neutral?: boolean };

const MAX_DELTA = 120;

/** El historial de un deporte, en orden de fecha (fútbol: todas las ligas juntas, para el descanso y Europa). */
async function historyFor(espnPath: string): Promise<CtxGame[]> {
  const sport = sportOf(espnPath);
  const games: CtxGame[] =
    sport === "soccer"
      ? await loadHistory()
      : (await loadUsGames(espnPath)).map((g) => ({ ...g, league: espnPath }));
  return games.sort((a, b) => a.date.localeCompare(b.date));
}

/** Pesos que tocan a una liga (fútbol: los de su liga; NBA/NHL/NFL: los del deporte). */
export function weightsFor(all: Record<string, ContextWeights> | undefined, espnPath: string): ContextWeights | undefined {
  if (!all) return undefined;
  const sport = sportOf(espnPath);
  return sport === "soccer" ? (all[espnPath] ?? all.soccer) : all[sport];
}

/**
 * Nota de contexto de cada partido por jugarse: { idPartido: nota }.
 * Se guarda 1 hora (el historial cambia solo cuando terminan partidos).
 */
export async function getContextNotes(
  espnPath: string,
  matches: UpcomingRef[],
  weights: ContextWeights | undefined,
): Promise<Record<string, ContextNote>> {
  "use cache: remote";
  cacheLife({ stale: 600, revalidate: 3600, expire: 6 * 3600 });
  if (!matches.length) return {};
  const sport = sportOf(espnPath);
  const tracker = new ContextTracker(sport);
  for (const g of await historyFor(espnPath)) tracker.add(g);

  const out: Record<string, ContextNote> = {};
  for (const m of matches) {
    const items: ContextItem[] = [];
    let elo = 0;
    for (const f of tracker.features({ league: espnPath, date: m.date, homeId: m.homeId, awayId: m.awayId, neutral: m.neutral })) {
      const wf = SPORT_FACTORS[sport].includes(f.id) ? weights?.[f.id] : undefined;
      const e = (wf?.w ?? 0) * f.x;
      elo += e;
      items.push({
        id: f.id,
        label: FACTOR_LABEL[f.id],
        text: f.text,
        favors: f.x > 0 ? "home" : f.x < 0 ? "away" : null,
        elo: Math.round(e),
        source: wf?.source,
      });
    }
    if (items.length) out[m.id] = { items, elo: Math.max(-MAX_DELTA, Math.min(MAX_DELTA, Math.round(elo))) };
  }
  return out;
}

/** Lo que regresa la prueba para el parche: pesos por liga/deporte. */
export type LearnedContext = Record<string, ContextWeights>;

/**
 * La prueba con partidos pasados de todos los deportes. La corre el parche diario
 * (1 vez al día). Fútbol: un peso por liga (con el del fútbol en general de respaldo
 * si a la liga le falta muestra). NBA, NHL, NFL: un peso por deporte.
 */
export async function learnContextWeights(): Promise<LearnedContext> {
  const out: LearnedContext = {};

  // Fútbol: Elo de antes de cada partido (los mismos objetos del historial).
  const soccer = (await loadHistory()).sort((a, b) => a.date.localeCompare(b.date));
  const base = new Map<HistMatch, CtxBase>();
  buildClubRatings(soccer, (m, xgH, xgA) => base.set(m, { kind: "soccer", xgH, xgA }));
  Object.assign(out, learnSport("soccer", collectSamples("soccer", soccer, (g) => base.get(g as HistMatch) ?? null)));

  for (const [espnPath, sport] of [
    ["basketball/nba", "nba"],
    ["hockey/nhl", "nhl"],
    ["football/nfl", "nfl"],
  ] as const) {
    try {
      const raw = await loadUsGames(espnPath);
      const diffs = new Map<string, number>();
      buildUsRatings(espnPath, raw, (g, diff) => diffs.set(`${g.date}|${g.homeId}|${g.awayId}`, diff));
      const games = raw.map((g) => ({ ...g, league: espnPath })).sort((a, b) => a.date.localeCompare(b.date));
      const samples = collectSamples(sport, games, (g) => {
        const d = diffs.get(`${g.date}|${g.homeId}|${g.awayId}`);
        return d === undefined ? null : { kind: "us", diff: d };
      });
      Object.assign(out, learnSport(sport, samples));
    } catch (err) {
      console.error(`[contexto] ${espnPath}:`, err);
    }
  }
  return out;
}
