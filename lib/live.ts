// Cálculo EN VIVO: con el marcador y el tiempo que falta, el modelo recalcula
// quién gana y el over/under. Funciones puras (no descargan nada).
//
// La idea, en corto: lo que falta del partido se juega "como lo esperaba el
// modelo antes de empezar", pero solo por el tiempo que queda.
//  - Fútbol: los goles esperados de cada equipo × lo que falta del partido,
//    con Poisson, encima del marcador actual.
//  - NBA/NFL/NHL: la ventaja esperada en puntos × lo que falta, con una curva
//    normal que se angosta conforme se acaba el tiempo.
// No usa momios en vivo (no hay gratis y confiables): da un "momio justo" para
// que lo compares con el de tu casa.

import { normalCdf, poissonPmf, usSpreadParams } from "./bet-pick";

export type LiveLeg = {
  label: string;
  /** % de ganar ahora (0–100) */
  prob: number;
  /** Momio americano "justo" (sin margen de casa) */
  fair: number;
  /** A partir de qué momio de tu casa vale la pena (3 puntos de colchón, como 🟢 Derecha) */
  valeSi: number;
};

export type LiveCalc = {
  /** "67'" o "Q3 4:32", y qué fracción del partido falta (0–1) */
  minute: string;
  left: number;
  hp: number;
  dp: number;
  ap: number;
  /** Over/under de la línea que se pronosticó antes del partido */
  total?: { line: number; over: number; under: number };
  /** El pick en vivo: lo más probable ahora, si llega a 66 % y todavía no está decidido */
  pick?: LiveLeg;
};

/** Momio americano justo para una probabilidad (0–1). */
export function fairAmerican(p: number) {
  const q = Math.min(Math.max(p, 0.01), 0.99);
  return q >= 0.5 ? -Math.round((100 * q) / (1 - q)) : Math.round((100 * (1 - q)) / q);
}

const PERIODS: Record<string, { n: number; len: number }> = {
  "basketball/nba": { n: 4, len: 12 },
  "football/nfl": { n: 4, len: 15 },
  "hockey/nhl": { n: 3, len: 20 },
};

/** "4:32" → 4.53 minutos */
function clockMinutes(clock?: string) {
  if (!clock) return undefined;
  const [m, s] = clock.split(":").map(Number);
  if (!Number.isFinite(m)) return undefined;
  return m + (Number.isFinite(s) ? s / 60 : 0);
}

/** Qué fracción del partido falta y cómo se escribe el minuto. */
export function timeLeft(espnPath: string, period?: number, clock?: string, detail = ""): { left: number; minute: string } {
  if (espnPath.startsWith("soccer/")) {
    if (/half\s*time|^HT$/i.test(detail)) return { left: 0.5, minute: "Medio tiempo" };
    const min = Number((clock ?? detail).match(/\d+/)?.[0]);
    if (!Number.isFinite(min)) return { left: period === 2 ? 0.25 : 0.75, minute: detail };
    return { left: Math.max(0, (90 - Math.min(min, 90)) / 90), minute: `${clock ?? min + "'"}` };
  }
  const cfg = PERIODS[espnPath] ?? { n: 4, len: 12 };
  const p = period ?? 1;
  const inPeriod = clockMinutes(clock) ?? cfg.len / 2;
  const total = cfg.n * cfg.len;
  const remaining = p > cfg.n ? 0 : (cfg.n - p) * cfg.len + Math.min(inPeriod, cfg.len);
  const name = p > cfg.n ? "Tiempo extra" : espnPath === "hockey/nhl" ? `P${p}` : `Q${p}`;
  return { left: Math.max(0, remaining / total), minute: `${name} ${clock ?? ""}`.trim() };
}

type Input = {
  espnPath: string;
  homeName: string;
  awayName: string;
  hs: number;
  as: number;
  period?: number;
  clock?: string;
  detail?: string;
  /** Lo que dijo el modelo antes del partido */
  pre: { hp: number; dp: number; ap: number; xgHome: number | null; xgAway: number | null; projTotal: number | null };
  /** Línea de over/under que se pronosticó (si hubo) */
  totalLine: number | null;
};

export function liveCalc(i: Input): LiveCalc {
  const { left, minute } = timeLeft(i.espnPath, i.period, i.clock, i.detail);
  let hp = 0, dp = 0, ap = 0;
  let total: LiveCalc["total"];

  if (i.espnPath.startsWith("soccer/")) {
    // Si no se guardaron los goles esperados, un partido "promedio" (1.45 – 1.15).
    const lh = (i.pre.xgHome ?? 1.45) * left;
    const la = (i.pre.xgAway ?? 1.15) * left;
    let over = 0;
    for (let x = 0; x <= 10; x++)
      for (let y = 0; y <= 10; y++) {
        const p = poissonPmf(lh, x) * poissonPmf(la, y);
        const h = i.hs + x, a = i.as + y;
        if (h > a) hp += p;
        else if (h === a) dp += p;
        else ap += p;
        if (i.totalLine !== null && h + a > i.totalLine) over += p;
      }
    const s = hp + dp + ap;
    hp /= s; dp /= s; ap /= s;
    if (i.totalLine !== null) total = { line: i.totalLine, over: over / s, under: 1 - over / s };
  } else {
    const prm = usSpreadParams(i.espnPath, i.pre.hp / 100);
    const sd = prm.sd * Math.sqrt(Math.max(left, 0.002));
    const mean = i.hs - i.as + prm.mean * left;
    // Sin empate: si la curva termina empatada, hay tiempo extra (mitad y mitad).
    hp = 1 - normalCdf((0 - mean) / sd);
    ap = 1 - hp;
    if (i.totalLine !== null && i.pre.projTotal) {
      const cur = i.hs + i.as;
      const exp = i.pre.projTotal * left;
      let over: number;
      if (prm.totalSd === "poisson") {
        // NHL: goles que faltan con Poisson
        over = 0;
        for (let k = 0; k <= 15; k++) if (cur + k > i.totalLine) over += poissonPmf(exp, k);
      } else {
        const tsd = prm.totalSd * Math.sqrt(Math.max(left, 0.002));
        over = 1 - normalCdf((i.totalLine - cur - exp) / tsd);
      }
      total = { line: i.totalLine, over, under: 1 - over };
    }
  }

  // Pick en vivo: la opción más probable, si llega a 66 % y no está ya decidida (≤ 97 %).
  const cands: { label: string; p: number }[] = [
    { label: `${i.homeName} gana`, p: hp },
    { label: `${i.awayName} gana`, p: ap },
  ];
  if (dp > 0) cands.push({ label: "Empate", p: dp });
  if (total) cands.push({ label: `Más de ${total.line}`, p: total.over }, { label: `Menos de ${total.line}`, p: total.under });
  const best = cands.filter((c) => c.p >= 0.66 && c.p <= 0.97).sort((a, b) => b.p - a.p)[0];
  const pick: LiveLeg | undefined = best && {
    label: best.label,
    prob: Math.round(best.p * 100),
    fair: fairAmerican(best.p),
    valeSi: fairAmerican(best.p - 0.03),
  };

  return {
    minute,
    left,
    hp: Math.round(hp * 100),
    dp: Math.round(dp * 100),
    ap: Math.round(ap * 100),
    total,
    pick,
  };
}

/** Cómo va AHORA un pick de antes del partido, con el marcador actual. */
export function legNow(
  leg: { market: "ml" | "spread" | "total"; team: "home" | "away" | null; line: number | null; kind: "over" | "under" | null },
  hs: number,
  as: number,
): "win" | "lose" | "push" {
  const sign = (v: number) => (Math.abs(v) < 1e-9 ? "push" : v > 0 ? "win" : "lose");
  if (leg.market === "total") {
    const v = (hs + as - (leg.line ?? 0)) * (leg.kind === "under" ? -1 : 1);
    return sign(v);
  }
  if (leg.market === "spread") {
    const diff = leg.team === "home" ? hs - as : as - hs;
    return sign(diff + (leg.line ?? 0));
  }
  if (leg.team === "home") return hs > as ? "win" : "lose";
  if (leg.team === "away") return as > hs ? "win" : "lose";
  return hs === as ? "win" : "lose";
}
