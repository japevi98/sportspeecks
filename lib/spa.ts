import "server-only";
import { cacheLife } from "next/cache";
import { buildClubRatings, loadHistory, type HistMatch } from "./club-elo";
import { alignRates, DEFAULT_PROFILE, spaProbs, whoLed, type SpaProfile, type StateMult } from "./spa-math";

// SPA (Súper Pago Anticipado de Playdoit): qué tan probable es que cada equipo se
// ponga 1 gol arriba en algún momento. La cuenta está en lib/spa-math.ts; aquí
// aprendemos de los partidos pasados (ESPN, con el minuto de cada gol):
//  1) Cuándo caen los goles en cada liga (minuto a minuto).
//  2) Cuánto ataca más el que va perdiendo y cuánto se cierra el que va ganando.
//  3) Calibración: con los 2 últimos años, "dijimos 60 %, ¿se cobró el 60 %?".
//     Si el modelo se pasa o se queda corto, corregimos esos puntos (máx. ±8).

/** Partidos mínimos con minutos de gol para darle a una liga su propio perfil. */
const MIN_LEAGUE_MATCHES = 200;
/** "Partidos imaginarios" con valor 1 que suavizan los multiplicadores (para no exagerar con pocos datos). */
const PRIOR = 30;
/** Calibración: años hacia atrás y corrección máxima en puntos. */
const CALIB_DAYS = 730;
const MAX_SHIFT = 8;
/** Ligas nuevas (League.spaCalibrate): para recomendar su SPA, la prueba necesita esto. */
const READY_MIN_MATCHES = 100;
const READY_MAX_GAP = 3;
const DAY = 24 * 60 * 60 * 1000;

export type SpaBin = { from: number; n: number; pred: number; real: number };
export type SpaLeagueCalib = { n: number; pred: number; real: number; bins: SpaBin[] };

export type SpaModel = {
  /** Perfil por liga (ruta de ESPN, p. ej. "soccer/eng.1") */
  profiles: Record<string, SpaProfile>;
  /** Cómo le fue al modelo con temporadas pasadas, por liga (ya con la corrección puesta) */
  backtest: Record<string, SpaLeagueCalib>;
};

type Sample = { m: HistMatch & { goals: NonNullable<HistMatch["goals"]> }; xh: number; xa: number };

/** Perfiles del SPA aprendidos del historial. Se recalculan una vez al día. */
export async function getSpaModel(): Promise<SpaModel> {
  "use cache: remote";
  cacheLife("days");
  const history = await loadHistory();
  // Goles esperados de antes de cada partido según el Elo de ese momento.
  const samples: Sample[] = [];
  buildClubRatings(history, (m, xh, xa) => {
    if (m.goals) samples.push({ m: m as Sample["m"], xh, xa });
  });

  const leagues = [...new Set(history.map((m) => m.league))];
  const pooledW = minuteWeights(history);
  const pooledMult = stateMults(samples, pooledW);

  const profiles: Record<string, SpaProfile> = {};
  const backtest: Record<string, SpaLeagueCalib> = {};
  const since = Date.now() - CALIB_DAYS * DAY;
  for (const league of leagues) {
    const lh = history.filter((m) => m.league === league && m.goals);
    const ls = samples.filter((s) => s.m.league === league);
    const own = lh.length >= MIN_LEAGUE_MATCHES;
    const w = own ? minuteWeights(lh) : pooledW;
    const mult = own ? stateMults(ls, w) : pooledMult;
    const base: SpaProfile = { w, mult, shift: { home: 0, away: 0 }, n: lh.length };

    // Calibración con los últimos 2 años
    const recent = ls.filter((s) => Date.parse(s.m.date) >= since);
    const rows = recent.map((s) => {
      const p = spaProbs(s.xh, s.xa, base);
      const led = whoLed(s.m.goals);
      return { ph: p.home * 100, pa: p.away * 100, rh: led.home ? 100 : 0, ra: led.away ? 100 : 0 };
    });
    const shiftOf = (pred: number[], real: number[]) => {
      if (pred.length === 0) return 0;
      const gap = avg(real) - avg(pred);
      const shrink = pred.length / (pred.length + 100); // con pocos partidos, corrige menos
      return clamp(Math.round(gap * shrink * 10) / 10, -MAX_SHIFT, MAX_SHIFT);
    };
    const shift = { home: shiftOf(rows.map((r) => r.ph), rows.map((r) => r.rh)), away: shiftOf(rows.map((r) => r.pa), rows.map((r) => r.ra)) };
    profiles[league] = { ...base, shift };

    // Resultado de la prueba (ya corregido): los dos lados juntos
    const pts = rows.flatMap((r) => [
      { p: clamp(r.ph + shift.home, 1, 99), y: r.rh },
      { p: clamp(r.pa + shift.away, 1, 99), y: r.ra },
    ]);
    backtest[league] = { n: rows.length, pred: avg(pts.map((x) => x.p)), real: avg(pts.map((x) => x.y)), bins: bins(pts) };
  }
  return { profiles, backtest };
}

/**
 * ¿Ya se puede recomendar el SPA de una liga nueva? Sí, si la prueba con temporadas
 * pasadas tiene 100+ partidos y lo que dimos quedó a ±3 puntos de lo que pasó.
 */
export function spaReady(model: SpaModel | null, espnPath: string) {
  const b = model?.backtest[espnPath];
  return Boolean(b && b.n >= READY_MIN_MATCHES && Math.abs(b.real - b.pred) <= READY_MAX_GAP);
}

/** % (enteros) de SPA de un partido. `raw` = sin la corrección de la calibración. */
export function matchSpa(model: SpaModel | null, espnPath: string, xh: number, xa: number, hp: number, ap: number) {
  const prof = model?.profiles[espnPath] ?? DEFAULT_PROFILE;
  const { lh, la } = alignRates(xh, xa, hp, ap);
  const p = spaProbs(lh, la, prof);
  const rawHome = p.home * 100, rawAway = p.away * 100;
  return {
    home: Math.round(clamp(rawHome + prof.shift.home, 1, 99)),
    away: Math.round(clamp(rawAway + prof.shift.away, 1, 99)),
    rawHome: Math.round(rawHome),
    rawAway: Math.round(rawAway),
  };
}

// ── Aprendizaje ───────────────────────────────────────

/** Parte de los goles en cada minuto, suavizada (promedio de 5 minutos; el 45 y el 90 van solos por la reposición). */
function minuteWeights(matches: HistMatch[]) {
  const c = new Array(90).fill(0);
  for (const m of matches) for (const g of m.goals ?? []) c[g.min - 1]++;
  const total = c.reduce((a, b) => a + b, 0);
  if (total < 100) return DEFAULT_PROFILE.w;
  const sm = c.map((v, i) => {
    if (i === 44 || i === 89) return v;
    const win: number[] = [];
    for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < 90 && k !== 44 && k !== 89) win.push(c[k]);
    return avg(win);
  });
  const s = sm.reduce((a, b) => a + b, 0);
  return sm.map((v) => v / s);
}

/**
 * Multiplicadores por marcador: goles que de verdad metió cada lado yendo
 * ganando / empatado / perdiendo, contra los que "tocaban" por sus goles
 * esperados y el minuto. Ej.: 1.25 = yendo perdiendo mete 25 % más.
 */
function stateMults(samples: Sample[], w: number[]): { home: StateMult; away: StateMult } {
  const E = { home: [0, 0, 0], away: [0, 0, 0] };
  const O = { home: [0, 0, 0], away: [0, 0, 0] };
  const st = (d: number) => (d > 0 ? 0 : d === 0 ? 1 : 2);
  for (const { m, xh, xa } of samples) {
    let d = 0, gi = 0;
    for (let min = 1; min <= 90; min++) {
      E.home[st(d)] += xh * w[min - 1];
      E.away[st(-d)] += xa * w[min - 1];
      while (gi < m.goals.length && m.goals[gi].min === min) {
        const g = m.goals[gi++];
        if (g.side === "home") O.home[st(d)]++;
        else O.away[st(-d)]++;
        d += g.side === "home" ? 1 : -1;
      }
    }
  }
  const mk = (o: number[], e: number[]) => o.map((v, i) => clamp((v + PRIOR) / (e[i] + PRIOR), 0.6, 1.6)) as StateMult;
  return { home: mk(O.home, E.home), away: mk(O.away, E.away) };
}

function bins(pts: { p: number; y: number }[]): SpaBin[] {
  const out: SpaBin[] = [];
  for (let from = 0; from < 100; from += 10) {
    const b = pts.filter((x) => x.p >= from && (x.p < from + 10 || (from === 90 && x.p <= 100)));
    if (b.length) out.push({ from, n: b.length, pred: avg(b.map((x) => x.p)), real: avg(b.map((x) => x.y)) });
  }
  return out;
}

const avg = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
