import "server-only";
import { ensureSchema, getSql, hasDb } from "./db";
import { ALL_LEAGUES, getLeague, SPORTS, TIME_ZONE } from "./leagues";
import { FACTOR_LABEL, T_MIN, type FactorId, type FactorWeight } from "./context";
import { learnContextWeights, type LearnedContext } from "./context-data";

// 🛠️ Parche diario del modelo: el "aprendizaje automático".
//
// Cada día, cuando ya terminaron los partidos de la noche (desde las 4 AM de
// Mérida), la app revisa los partidos calificados de los últimos 45 días de
// CADA liga y ajusta tres cosas sola:
//
//  1) 1X2 → la mezcla modelo/Pinnacle. Prueba mezclas de 30 % a 70 % modelo y
//     se queda con la que se hubiera equivocado menos (Brier). Si Pinnacle
//     acertó mejor, le da más peso a Pinnacle, y al revés.
//  2) Hándicaps → si cuando el modelo decía "60 %" se ganaba 66 %, el modelo
//     se estaba quedando corto: sube esos % unos puntos (o los baja si se pasaba).
//  3) Over/Under → lo mismo que el hándicap, por separado.
//
// Para no volverse loco con pocos partidos (plan v0.5, punto 6):
//  - el ajuste se encoge con ajuste × n/(n+60): con 60 partidos solo cuenta la mitad;
//  - hándicaps y over/unders se mueven máximo ±1 punto por día (y ±6 en total);
//  - una liga con menos de 30 partidos usa el ajuste de todo su deporte
//    (por ejemplo, la Ligue 1 con 20 partidos usa el de todo el fútbol);
//  - la mezcla del 1X2 nunca sale del 30–70 %.
//
// 4) 🧭 Capa de contexto (plan v0.5): vuelve a probar con partidos pasados cada
//    factor (descanso, back-to-back, racha, motivación…) y decide su peso. Si
//    un factor no mejora el Brier con claridad, su peso queda en 0 (ver lib/context.ts).
//
// También revisa si la NHL ya está lista para el parlay y lo avisa en una nota.
// Y lo mismo con las ligas en modo observación (Conference League): cuando ya
// tienen 30+ partidos calificados y su SPA está calibrado a ±5 puntos, avisa
// para que tú las actives con un botón en Inicio.

export type LeaguePatch = {
  /** Peso del modelo en el 1X2 (0.3–0.7). El resto es Pinnacle. */
  weight: number;
  /** Puntos de % que se suman a los hándicaps y a los over/under */
  spread: number;
  total: number;
  /** Con cuántos partidos se calculó cada cosa */
  n: { x12: number; spread: number; total: number };
  /** De dónde salió cada ajuste: la propia liga o todo el deporte (si la liga tenía < 30) */
  from?: { x12: Source; spread: Source; total: Source };
  /** Ajuste "sin tope" de hándicaps y O/U (ya con × n/(n+60)), antes del límite de ±1 por día */
  target?: { spread: number; total: number };
};

type Source = "liga" | "deporte";

export type ModelPatch = {
  /** Día del parche (hora de Mérida), "2026-12-01" */
  date: string;
  createdAt: string;
  leagues: Record<string, LeaguePatch>;
  /** ¿La NHL ya cumple para el parlay? */
  nhlReady: boolean;
  /** ¿Arturo la activó en el parlay? (botón en Inicio) */
  nhlEnabled: boolean;
  /** Ligas en modo observación que ya cumplen para recomendar (por id) */
  observeReady?: Record<string, boolean>;
  /** Ligas en modo observación que Arturo ya activó (botón en Inicio): ya recomiendan */
  observeOn?: Record<string, boolean>;
  /** Pesos de la capa de contexto por liga de fútbol (ruta de ESPN), "soccer", "nba", "nhl", "nfl" */
  context?: LearnedContext;
  notes: string[];
};

const DEFAULT_LEAGUE: LeaguePatch = { weight: 0.5, spread: 0, total: 0, n: { x12: 0, spread: 0, total: 0 } };
const DEFAULT_PATCH: ModelPatch = { date: "", createdAt: "", leagues: {}, nhlReady: false, nhlEnabled: false, notes: [] };

const WINDOW_DAYS = 45;
/** Partidos mínimos para que una liga use sus propios datos (si no, usa los de su deporte). */
const MIN_N = 30;
const MAX_SHIFT = 6;
/** Lo más que se mueve un ajuste de hándicap u O/U en un día (puntos). */
const MAX_DAILY = 1;
/** Encogimiento: ajuste × n/(n+SHRINK). */
const SHRINK = 60;
const HISTORY = 14;
/** Para salir del modo observación: partidos con SPA calificado y diferencia máxima (puntos). */
const OBSERVE_MIN = 30;
const OBSERVE_MAX_GAP = 5;

const dayOf = (t: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
const hourOf = (t: number) =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "numeric", hourCycle: "h23" }).format(t));

/** El parche vigente (o el de fábrica si todavía no hay). */
export async function getModelPatch(): Promise<ModelPatch> {
  if (!hasDb()) return DEFAULT_PATCH;
  try {
    await ensureSchema();
    const rows = await getSql()`SELECT value FROM settings WHERE key = 'model_patch'`;
    return rows[0] ? { ...DEFAULT_PATCH, ...JSON.parse(String(rows[0].value)) } : DEFAULT_PATCH;
  } catch (err) {
    console.error("[parche]", err);
    return DEFAULT_PATCH;
  }
}

export function leaguePatch(p: ModelPatch, leagueId: string): LeaguePatch {
  return p.leagues[leagueId] ?? DEFAULT_LEAGUE;
}

/** Los últimos parches (el más nuevo primero), para las notas de Inicio. */
export async function getPatchHistory(): Promise<ModelPatch[]> {
  if (!hasDb()) return [];
  try {
    await ensureSchema();
    const rows = await getSql()`SELECT value FROM settings WHERE key = 'patch_history'`;
    return rows[0] ? (JSON.parse(String(rows[0].value)) as ModelPatch[]) : [];
  } catch (err) {
    console.error("[parche] historial", err);
    return [];
  }
}

async function save(patch: ModelPatch, history: ModelPatch[]) {
  const sql = getSql();
  await sql`INSERT INTO settings (key, value) VALUES ('model_patch', ${JSON.stringify(patch)})
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  await sql`INSERT INTO settings (key, value) VALUES ('patch_history', ${JSON.stringify(history)})
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}

/** Un renglón por día con la mezcla modelo/Pinnacle de cada liga (para la gráfica de "¿El modelo aprende?"). */
export type WeightLogEntry = { date: string; weights: Record<string, number> };
const WEIGHT_LOG_DAYS = 400;

/** Historial largo de pesos (el historial de parches solo guarda 14 días). */
export async function getWeightLog(): Promise<WeightLogEntry[]> {
  if (!hasDb()) return [];
  try {
    await ensureSchema();
    const rows = await getSql()`SELECT value FROM settings WHERE key = 'weight_log'`;
    return rows[0] ? (JSON.parse(String(rows[0].value)) as WeightLogEntry[]) : [];
  } catch (err) {
    console.error("[parche] pesos", err);
    return [];
  }
}

async function saveWeightLog(patch: ModelPatch) {
  const entry: WeightLogEntry = {
    date: patch.date,
    weights: Object.fromEntries(Object.entries(patch.leagues).map(([id, lp]) => [id, lp.weight])),
  };
  const log = [entry, ...(await getWeightLog()).filter((e) => e.date !== patch.date)].slice(0, WEIGHT_LOG_DAYS);
  await getSql()`INSERT INTO settings (key, value) VALUES ('weight_log', ${JSON.stringify(log)})
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}

/** El botón de Inicio: sacar (o regresar) una liga del modo observación. */
export async function setObserveOn(leagueId: string, on: boolean) {
  const [cur, history] = await Promise.all([getModelPatch(), getPatchHistory()]);
  const patch = { ...cur, observeOn: { ...cur.observeOn, [leagueId]: on } };
  if (history[0] && history[0].date === cur.date) history[0] = patch;
  await save(patch, history);
}

/** El botón de Inicio: activar o quitar la NHL del parlay. */
export async function setNhlEnabled(on: boolean) {
  const [cur, history] = await Promise.all([getModelPatch(), getPatchHistory()]);
  const patch = { ...cur, nhlEnabled: on };
  if (history[0] && history[0].date === cur.date) history[0] = patch;
  await save(patch, history);
}

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v);

/**
 * Corre el parche del día si todavía no corre (desde las 4 AM de Mérida).
 * Lo llaman el cron y la página de Inicio; si ya corrió hoy no hace nada.
 */
export async function runDailyPatch({ force = false } = {}): Promise<ModelPatch | null> {
  if (!hasDb()) return null;
  const now = Date.now();
  const today = dayOf(now);
  const prev = await getModelPatch();
  if (!force && (prev.date === today || hourOf(now) < 4)) return null;

  await ensureSchema();
  const sql = getSql();
  const [x12Rows, legRows, nhlRows, yRows, obsRows] = await Promise.all([
    // 1X2 con modelo solo y mercado guardados
    sql`SELECT league_id, model_hp, model_dp, model_ap, mkt_hp, mkt_dp, mkt_ap, result
        FROM predictions
        WHERE result IS NOT NULL AND model_hp IS NOT NULL AND mkt_hp IS NOT NULL
          AND kickoff > now() - make_interval(days => ${WINDOW_DAYS})`,
    // Hándicaps y over/unders: % original (sin ajuste) contra lo que pasó
    // Hándicaps: el hándicap del modelo (desde el 2 dic, uno por partido) y, en
    // partidos viejos sin ese dato, el pick de resultado cuando era hándicap.
    sql`SELECT league_id, 'spread' AS kind, spread_raw_prob AS p, spread_result AS res FROM predictions
          WHERE spread_result IN ('win', 'lose') AND spread_raw_prob IS NOT NULL
            AND kickoff > now() - make_interval(days => ${WINDOW_DAYS})
        UNION ALL
        SELECT league_id, 'spread', side_raw_prob, side_result FROM predictions
          WHERE spread_result IS NULL AND side_market = 'spread' AND side_result IN ('win', 'lose')
            AND side_raw_prob IS NOT NULL AND kickoff > now() - make_interval(days => ${WINDOW_DAYS})
        UNION ALL
        SELECT league_id, 'total', total_raw_prob, total_result FROM predictions
          WHERE total_result IN ('win', 'lose') AND total_raw_prob IS NOT NULL
            AND kickoff > now() - make_interval(days => ${WINDOW_DAYS})`,
    // NHL: picks 🟢 y 1X2 de confianza alta
    sql`SELECT
          count(*) FILTER (WHERE confidence = 'alta')::int AS alta_n,
          count(*) FILTER (WHERE confidence = 'alta' AND hit)::int AS alta_hits,
          (count(*) FILTER (WHERE side_is_pick AND side_grade IN ('derecha','parlay') AND side_result IN ('win','lose'))
           + count(*) FILTER (WHERE total_is_pick AND total_grade IN ('derecha','parlay') AND total_result IN ('win','lose')))::int AS g_n,
          (count(*) FILTER (WHERE side_is_pick AND side_grade IN ('derecha','parlay') AND side_result = 'win')
           + count(*) FILTER (WHERE total_is_pick AND total_grade IN ('derecha','parlay') AND total_result = 'win'))::int AS g_wins
        FROM predictions WHERE league_id = 'nhl' AND result IS NOT NULL AND kickoff > now() - interval '60 days'`,
    // Lo que se calificó desde el parche anterior (para la nota de "ayer")
    sql`SELECT league_id, count(*)::int AS n, count(*) FILTER (WHERE hit)::int AS hits,
          count(*) FILTER (WHERE total_result IN ('win','lose'))::int AS ou_n,
          count(*) FILTER (WHERE total_result = 'win')::int AS ou_wins,
          count(*) FILTER (WHERE coalesce(spread_result, CASE WHEN side_market = 'spread' THEN side_result END) IN ('win','lose'))::int AS sp_n,
          count(*) FILTER (WHERE coalesce(spread_result, CASE WHEN side_market = 'spread' THEN side_result END) = 'win')::int AS sp_wins
        FROM predictions WHERE settled_at > now() - interval '24 hours' GROUP BY league_id`,
    // Ligas en observación: partidos calificados y calibración del SPA (los dos lados juntos)
    sql`SELECT league_id, count(*)::int AS n,
          avg((home_prob + away_prob) / 2.0)::float AS pred,
          avg(((CASE WHEN home_led THEN 100 ELSE 0 END) + (CASE WHEN away_led THEN 100 ELSE 0 END)) / 2.0)::float AS real
        FROM spa WHERE settled_at IS NOT NULL AND home_prob IS NOT NULL GROUP BY league_id`,
  ]);

  const leagues: Record<string, LeaguePatch> = {};
  const notes: string[] = [];

  // Lo de todo el deporte (para las ligas con menos de 30 partidos).
  const sportOf = (id: unknown) => SPORTS.find((sp) => sp.leagues.some((l) => l.id === id))?.id;
  const bySport = new Map<string, { x12: ReturnType<typeof bestWeight>; spread: ReturnType<typeof shiftFor>; total: ReturnType<typeof shiftFor> }>();
  for (const sport of SPORTS) {
    const x12 = (x12Rows as Row[]).filter((r) => sportOf(r.league_id) === sport.id);
    const legs = (legRows as Row[]).filter((r) => sportOf(r.league_id) === sport.id);
    bySport.set(sport.id, {
      x12: bestWeight(x12),
      spread: shiftFor(legs.filter((r) => r.kind === "spread")),
      total: shiftFor(legs.filter((r) => r.kind === "total")),
    });
  }

  for (const league of ALL_LEAGUES) {
    const old = leaguePatch(prev, league.id);
    const sp = bySport.get(sportOf(league.id) ?? "");
    const x12 = (x12Rows as Row[]).filter((r) => r.league_id === league.id);
    const legs = (legRows as Row[]).filter((r) => r.league_id === league.id);
    // Liga con 30+ partidos: sus datos. Si no: los de todo su deporte.
    const pick = <T extends { n: number }>(own: T, sport: T | undefined): [T, Source] =>
      own.n >= MIN_N || !sport ? [own, "liga"] : [sport, "deporte"];
    const [weight, fromX12] = pick(bestWeight(x12), sp?.x12);
    const [spread, fromSpread] = pick(shiftFor(legs.filter((r) => r.kind === "spread")), sp?.spread);
    const [total, fromTotal] = pick(shiftFor(legs.filter((r) => r.kind === "total")), sp?.total);
    // Máximo ±1 punto por día hacia el ajuste "sin tope".
    const step = (target: number, was: number) => was + Math.max(-MAX_DAILY, Math.min(MAX_DAILY, target - was));
    const lp: LeaguePatch = {
      weight: weight.w,
      spread: step(spread.shift, old.spread),
      total: step(total.shift, old.total),
      n: { x12: weight.n, spread: spread.n, total: total.n },
      from: { x12: fromX12, spread: fromSpread, total: fromTotal },
      target: { spread: spread.shift, total: total.shift },
    };
    leagues[league.id] = lp;

    const name = league.name;
    const src = (f: Source) => (f === "deporte" ? `, de todo el deporte porque la liga tiene menos de ${MIN_N}` : "");
    if (Math.abs(lp.weight - old.weight) >= 0.025) {
      const who = lp.weight < old.weight ? "Pinnacle se equivocó menos" : "nuestro modelo se equivocó menos";
      notes.push(
        `${name} · 1X2: mezcla ${pc(old.weight)} → ${pc(lp.weight)} modelo / ${pc(1 - lp.weight)} Pinnacle (n = ${weight.n}${src(fromX12)}; la mejor mezcla sin encoger era ${pc(weight.raw)}; ${who}).`,
      );
    }
    for (const [label, s, o, cur, from] of [
      ["Hándicaps", spread, old.spread, lp.spread, fromSpread],
      ["Over/Under", total, old.total, lp.total, fromTotal],
    ] as const) {
      if (s.n < MIN_N || (cur === o && Math.abs(s.shift - cur) < 0.5)) continue;
      const dir = s.real > s.pred ? "se quedaba corto" : "se pasaba de confiado";
      const capped = cur !== s.shift ? ` Hoy se mueve ${signed(cur - o)} (tope ±${MAX_DAILY} por día): queda en ${signed(cur)}.` : ` Queda en ${signed(cur)}.`;
      notes.push(
        `${name} · ${label}: el modelo ${dir} (decía ${Math.round(s.pred)} % y se ganó ${Math.round(s.real)} %; n = ${s.n}${src(from)}). Ajuste sin tope: ${signed(s.shift)} pts (= ${signed(s.diff)} × ${s.n}/(${s.n}+${SHRINK})).${capped}`,
      );
    }
  }

  // NHL lista para el parlay: 20+ picks 🟢 con 66 %+, o 25+ de confianza alta con 68 %+
  const nhl = (nhlRows as Row[])[0] ?? {};
  const gN = num(nhl.g_n ?? 0), gW = num(nhl.g_wins ?? 0), aN = num(nhl.alta_n ?? 0), aH = num(nhl.alta_hits ?? 0);
  const nhlReady = (gN >= 20 && gW / gN >= 0.66) || (aN >= 25 && aH / aN >= 0.68);
  if (nhlReady && !prev.nhlReady)
    notes.push(
      `🏒 NHL lista: en los últimos 60 días ${gN >= 20 ? `los picks 🟢 ganaron ${gW} de ${gN}` : `la confianza alta acertó ${aH} de ${aN}`}. Puedes activarla en el parlay con el botón de abajo.`,
    );
  else if (!nhlReady && prev.nhlReady) notes.push("🏒 NHL bajó de nivel: ya no cumple para el parlay.");

  // Ligas en observación: 30+ partidos con SPA calificado y calibración a ±5 puntos
  const observeReady: Record<string, boolean> = {};
  for (const league of ALL_LEAGUES.filter((l) => l.observe)) {
    const r = (obsRows as Row[]).find((x) => x.league_id === league.id);
    const n = num(r?.n ?? 0), gap = num(r?.real ?? 0) - num(r?.pred ?? 0);
    const ready = n >= OBSERVE_MIN && Math.abs(gap) <= OBSERVE_MAX_GAP;
    observeReady[league.id] = ready;
    const was = prev.observeReady?.[league.id] ?? false;
    if (ready && !was && !prev.observeOn?.[league.id])
      notes.push(
        `👀 ${league.name} lista: ${n} partidos calificados y el SPA quedó a ${Math.abs(gap).toFixed(1)} puntos de la realidad. Puedes activar sus recomendaciones con el botón de abajo.`,
      );
    else if (!ready && was && !prev.observeOn?.[league.id]) notes.push(`👀 ${league.name} bajó de nivel: sigue en observación.`);
  }

  // Nota de lo calificado en las últimas 24 h, por deporte
  const y = yRows as Row[];
  for (const sport of SPORTS) {
    const rows = y.filter((r) => sport.leagues.some((l) => l.id === r.league_id));
    const s = (k: string) => rows.reduce((a, r) => a + num(r[k]), 0);
    if (s("n") === 0) continue;
    const parts = [`1X2 ${s("hits")}/${s("n")}`];
    if (s("ou_n")) parts.push(`O/U ${s("ou_wins")}/${s("ou_n")}`);
    if (s("sp_n")) parts.push(`hándicap ${s("sp_wins")}/${s("sp_n")}`);
    notes.unshift(`${sport.emoji} ${sport.name}, últimas 24 h: ${parts.join(" · ")}. El Elo de esos equipos ya se actualizó.`);
  }

  if (!notes.some((n) => n.includes("mezcla") || n.includes("Ajuste sin tope")))
    notes.push(
      `Sin ajustes hoy: hacen falta al menos ${MIN_N} partidos calificados (de la liga o de todo su deporte) para mover la mezcla del 1X2, los hándicaps o los over/unders. Va juntando.`,
    );

  // 🧭 Capa de contexto: volver a probar los factores. Si falla, se quedan los pesos de ayer.
  let context = prev.context;
  try {
    context = await learnContextWeights();
    notes.push(...contextNotes(prev.context, context));
  } catch (err) {
    console.error("[parche] contexto", err);
  }

  const patch: ModelPatch = {
    date: today,
    createdAt: new Date(now).toISOString(),
    leagues,
    nhlReady,
    nhlEnabled: nhlReady ? prev.nhlEnabled : false,
    observeReady,
    observeOn: prev.observeOn ?? {},
    context,
    notes,
  };
  const history = [patch, ...(await getPatchHistory()).filter((h) => h.date !== today)].slice(0, HISTORY);
  await save(patch, history);
  await saveWeightLog(patch);
  return patch;
}

const pc = (w: number) => `${Math.round(w * 100)} %`;
const signed = (x: number) => `${x > 0 ? "+" : ""}${Math.round(x * 10) / 10}`;

/** Nombre para las notas: "Serie A", "NBA", "Fútbol (general)". */
function groupName(key: string) {
  if (key === "soccer") return "Fútbol (general)";
  if (key === "nba" || key === "nhl" || key === "nfl") return key.toUpperCase();
  return ALL_LEAGUES.find((l) => l.espn === key)?.name ?? key;
}

/** Notas de la capa de contexto: qué factores entraron, cuáles salieron y, si no hay ninguno, por qué. */
function contextNotes(prev: LearnedContext | undefined, cur: LearnedContext): string[] {
  const out: string[] = [];
  let active = 0;
  for (const [key, weights] of Object.entries(cur)) {
    for (const [f, w] of Object.entries(weights) as [FactorId, FactorWeight][]) {
      if (w.source) continue; // heredado del fútbol general: ya sale en su nota
      const was = prev?.[key]?.[f]?.w ?? 0;
      if (w.w !== 0) active++;
      if (w.w !== 0 && was === 0)
        out.push(
          `🧭 ${groupName(key)} · ${FACTOR_LABEL[f]}: entra con peso ${w.w} (bajó el Brier ${w.gain} por partido en ${w.nVal} partidos de comprobación).`,
        );
      else if (w.w === 0 && was !== 0) out.push(`🧭 ${groupName(key)} · ${FACTOR_LABEL[f]}: sale (ya no mejora el Brier con claridad). Queda como información.`);
      else if (w.w !== 0 && Math.abs(w.w - was) >= 10) out.push(`🧭 ${groupName(key)} · ${FACTOR_LABEL[f]}: peso ${was} → ${w.w}.`);
    }
  }
  if (!active)
    out.push(
      `🧭 Contexto: ningún factor mejoró el Brier con claridad en la prueba (se pide una mejora de ${T_MIN} errores estándar). Todos salen en la nota de cada partido como información, sin mover la probabilidad.`,
    );
  return out;
}

/** Mezcla del 1X2 que menos se hubiera equivocado, jalada hacia 50/50 si hay pocos partidos. */
function bestWeight(rows: Row[]) {
  const n = rows.length;
  if (n < MIN_N) return { w: 0.5, raw: 0.5, n };
  let best = 0.5, bestErr = Infinity;
  for (let w = 0.3; w <= 0.7001; w += 0.05) {
    let err = 0;
    for (const r of rows) {
      const m = [num(r.model_hp), num(r.model_dp), num(r.model_ap)];
      const k = [num(r.mkt_hp), num(r.mkt_dp ?? 0), num(r.mkt_ap)];
      const mix = m.map((x, i) => w * x + (1 - w) * k[i]);
      const s = mix.reduce((a, b) => a + b, 0) || 1;
      const actual = [r.result === "Local", r.result === "Empate", r.result === "Visitante"].map(Number);
      err += mix.reduce((a, x, i) => a + (x / s - actual[i]) ** 2, 0);
    }
    if (err < bestErr) [best, bestErr] = [w, err];
  }
  // Se encoge hacia 50/50 igual que lo demás: × n/(n+60).
  const shrunk = 0.5 + (best - 0.5) * (n / (n + SHRINK));
  return { w: Math.round(shrunk * 20) / 20, raw: best, n };
}

/** Cuántos puntos se estaba quedando corto (o pasando) el modelo en un tipo de apuesta. */
function shiftFor(rows: Row[]) {
  const n = rows.length;
  if (n === 0) return { shift: 0, n, pred: 0, real: 0, diff: 0 };
  const pred = rows.reduce((a, r) => a + num(r.p), 0) / n;
  const real = (rows.filter((r) => r.res === "win").length / n) * 100;
  const diff = real - pred;
  if (n < MIN_N) return { shift: 0, n, pred, real, diff };
  const raw = diff * (n / (n + SHRINK));
  const shift = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, Math.round(raw * 2) / 2));
  return { shift, n, pred, real, diff };
}

export function leagueLabel(id: string) {
  const l = getLeague(id);
  return l ? l.name : id;
}
