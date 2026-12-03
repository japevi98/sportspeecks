// Matemática del SPA (Súper Pago Anticipado de Playdoit). Sin descargas: solo
// cuentas, por eso la puede usar también el navegador (la cajita del momio).
//
// Regla del SPA: se cobra si tu equipo se pone 1 gol arriba EN CUALQUIER MOMENTO
// del tiempo regular, aunque después se lo empaten o lo volteen. En un mismo
// partido pueden cobrar los dos (va 1-0 y termina 1-2).
//
// Cómo lo calculamos: simulación minuto a minuto. En cada minuto cada equipo
// tiene una probabilidad chiquita de meter gol (sus goles esperados repartidos
// en los 90 minutos según cuándo caen los goles de verdad en esa liga). Además,
// el que va perdiendo se lanza al ataque y el que va ganando se cierra: eso
// cambia esas probabilidades según el marcador. Recorremos los 90 minutos con
// todas las combinaciones posibles (sin azar) y sumamos en cuáles cada equipo
// estuvo arriba alguna vez.

export type SpaSide = "home" | "away";

/** [va ganando, empatado, va perdiendo], desde el punto de vista de ese equipo */
export type StateMult = [number, number, number];

export type SpaProfile = {
  /** Qué parte de los goles cae en cada minuto (90 números que suman 1). El 45 y el 90 incluyen la reposición. */
  w: number[];
  /** Cuánto cambia el ritmo de gol de cada lado según vaya el marcador (1 = igual) */
  mult: { home: StateMult; away: StateMult };
  /** Corrección en puntos de % que salió de comparar con temporadas pasadas */
  shift: { home: number; away: number };
  /** Partidos con minutos de gol usados para aprender este perfil */
  n: number;
};

export const DEFAULT_PROFILE: SpaProfile = {
  w: Array.from({ length: 90 }, () => 1 / 90),
  mult: { home: [1, 1, 1], away: [1, 1, 1] },
  shift: { home: 0, away: 0 },
  n: 0,
};

const MAX_DIFF = 8;

/**
 * Probabilidad (0–1) de que cada equipo esté arriba por 1 gol o más en algún
 * momento. `both` = los dos (el partido se volteó o se fue y regresó).
 */
export function spaProbs(lh: number, la: number, prof: SpaProfile = DEFAULT_PROFILE) {
  const W = 2 * MAX_DIFF + 1;
  // dist[(d + MAX_DIFF) * 4 + flags]; flags: 1 = el local ya estuvo arriba, 2 = la visita ya estuvo arriba
  let dist = new Float64Array(W * 4);
  dist[MAX_DIFF * 4] = 1;
  const st = (d: number) => (d > 0 ? 0 : d === 0 ? 1 : 2);
  for (let i = 0; i < 90; i++) {
    const next = new Float64Array(W * 4);
    for (let di = 0; di < W; di++) {
      const d = di - MAX_DIFF;
      let ph = lh * prof.w[i] * prof.mult.home[st(d)];
      let pa = la * prof.w[i] * prof.mult.away[st(-d)];
      const tot = ph + pa;
      if (tot > 0.9) {
        ph *= 0.9 / tot;
        pa *= 0.9 / tot;
      }
      for (let f = 0; f < 4; f++) {
        const p = dist[di * 4 + f];
        if (p === 0) continue;
        next[di * 4 + f] += p * (1 - ph - pa);
        const dh = Math.min(d + 1, MAX_DIFF);
        next[(dh + MAX_DIFF) * 4 + (f | (dh > 0 ? 1 : 0))] += p * ph;
        const da = Math.max(d - 1, -MAX_DIFF);
        next[(da + MAX_DIFF) * 4 + (f | (da < 0 ? 2 : 0))] += p * pa;
      }
    }
    dist = next;
  }
  let home = 0, away = 0, both = 0;
  for (let di = 0; di < W; di++) {
    home += dist[di * 4 + 1] + dist[di * 4 + 3];
    away += dist[di * 4 + 2] + dist[di * 4 + 3];
    both += dist[di * 4 + 3];
  }
  return { home, away, both };
}

/** ¿Quién estuvo arriba alguna vez? Con los goles en orden (para calificar). */
export function whoLed(goals: { side: SpaSide }[]) {
  let d = 0, home = false, away = false;
  for (const g of goals) {
    d += g.side === "home" ? 1 : -1;
    if (d > 0) home = true;
    if (d < 0) away = true;
  }
  return { home, away };
}

function poisson(l: number) {
  const out: number[] = [];
  let p = Math.exp(-l);
  for (let k = 0; k <= 10; k++) {
    out.push(p);
    p *= l / (k + 1);
  }
  return out;
}

/**
 * Los goles esperados salen del Elo (solo modelo), pero la probabilidad final del
 * partido también trae al mercado. Aquí repartimos los mismos goles totales entre
 * los dos equipos para que "gana local − gana visita" cuadre con la final.
 */
export function alignRates(xh: number, xa: number, hp: number, ap: number) {
  const total = xh + xa;
  const target = (hp - ap) / 100;
  const edge = (s: number) => {
    const ph = poisson(total * s), pa = poisson(total * (1 - s));
    let e = 0;
    for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) if (i !== j) e += (i > j ? 1 : -1) * ph[i] * pa[j];
    return e;
  };
  let lo = 0.05, hi = 0.95;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    if (edge(mid) < target) lo = mid;
    else hi = mid;
  }
  const s = (lo + hi) / 2;
  return { lh: total * s, la: total * (1 - s) };
}

// ── Momios ────────────────────────────────────────────

/** Momio americano → decimal (-250 → 1.40, +200 → 3.00) */
export function toDecimal(american: number) {
  return american > 0 ? 1 + american / 100 : 1 + 100 / -american;
}

/** Probabilidad en % → "momio justo" americano (sin ganancia para la casa) */
export function fairAmerican(probPct: number) {
  const p = Math.min(Math.max(probPct, 1), 99) / 100;
  const dec = 1 / p;
  return Math.round(dec >= 2 ? (dec - 1) * 100 : -100 / (dec - 1));
}

/** Ganancia esperada apostando 1 (0.05 = +5 %) */
export function expectedValue(probPct: number, american: number) {
  return (probPct / 100) * toDecimal(american) - 1;
}

/** Lo que escribes en la cajita → momio americano. Acepta "-250", "+200", "200" o decimal "1.40". */
export function parseOdds(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  if (Math.abs(n) >= 100) return Math.round(n);
  if (n > 1 && n < 100) {
    // decimal
    return Math.round(n >= 2 ? (n - 1) * 100 : -100 / (n - 1));
  }
  return null;
}

// ── Recomendación ─────────────────────────────────────

/** Reglas acordadas con Arturo (3 dic 2026) para recomendar el SPA del NO favorito. */
export const CONTRARY_MIN_EV = 0.05;
export const CONTRARY_MIN_PROB = 40;

export type SpaRec = {
  /** El que se recomienda (el favorito, salvo que el contrario cumpla las reglas) */
  side: SpaSide;
  kind: "favorito" | "contrario";
  prob: number;
  /** Momio de Playdoit que escribiste para ese lado, y su ganancia esperada */
  odds?: number;
  ev?: number;
};

/**
 * Por defecto: el SPA del favorito (el de mayor %). El SPA contrario solo si
 * escribiste su momio de Playdoit, su % es de 40 o más y la ganancia esperada
 * es de 5 % o más.
 */
export function recommendSpa(probs: { home: number; away: number }, odds: { home?: number | null; away?: number | null }): SpaRec {
  const fav: SpaSide = probs.home >= probs.away ? "home" : "away";
  const other: SpaSide = fav === "home" ? "away" : "home";
  const oo = odds[other];
  if (oo != null && probs[other] >= CONTRARY_MIN_PROB) {
    const ev = expectedValue(probs[other], oo);
    if (ev >= CONTRARY_MIN_EV) return { side: other, kind: "contrario", prob: probs[other], odds: oo, ev };
  }
  const fo = odds[fav];
  return {
    side: fav,
    kind: "favorito",
    prob: probs[fav],
    odds: fo ?? undefined,
    ev: fo != null ? expectedValue(probs[fav], fo) : undefined,
  };
}
