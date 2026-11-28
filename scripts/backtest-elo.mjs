// Compara el modelo actual (tabla + Poisson) contra Elo de clubes, con
// partidos que ya se jugaron. Solo usa datos de ANTES de cada partido.
// Uso: node scripts/backtest-elo.mjs   (necesita scripts/history.json)
import { readFileSync } from "node:fs";

const all = JSON.parse(readFileSync(new URL("./history.json", import.meta.url), "utf8"))
  .filter((m) => !/all-star/.test(m.season))
  .map((m) => ({ ...m, season: seasonOf(m) }));
// Temporada como la arma la tabla de ESPN: Europa jul–jun, MLS año, Liga MX medio año.
function seasonOf(m) {
  const y = Number(m.date.slice(0, 4)), mo = Number(m.date.slice(5, 7));
  if (m.league === "usa.1") return String(y);
  if (m.league === "mex.1") return mo >= 7 ? `${y}A` : `${y}C`;
  return mo >= 7 ? String(y) : String(y - 1);
}
const TEST_FROM = "2024-07-01";
const SEED = { "eng.1": 1600, "esp.1": 1580, "ger.1": 1560, "ita.1": 1560, "mex.1": 1500, "usa.1": 1500 };
const DOMESTIC = Object.keys(SEED);
const DAY = 864e5;

function pmf(l, k) { let p = Math.exp(-l); for (let i = 1; i <= k; i++) p *= l / i; return p; }
function poisson(xh, xa) {
  let h = 0, d = 0, a = 0;
  for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) {
    const p = pmf(xh, i) * pmf(xa, j);
    if (i > j) h += p; else if (i === j) d += p; else a += p;
  }
  const t = h + d + a; return [h / t, d / t, a / t];
}
const outcome = (m) => (m.hs > m.as ? 0 : m.hs === m.as ? 1 : 2);

// ── Modelo actual (copia de lib/model.ts) ──
function tableModel() {
  const tables = new Map(); // league|season → Map(team → {gp,gf,ga})
  return {
    predict(m) {
      const t = tables.get(m.league + "|" + m.season) ?? new Map();
      let gp = 0, gf = 0; for (const s of t.values()) { gp += s.gp; gf += s.gf; }
      const avg = gp > 0 && gf > 0 ? gf / gp : 1.35;
      const st = (g, n) => (g + avg * 4) / (n + 4) / avg;
      const h = t.get(m.homeId) ?? { gp: 0, gf: 0, ga: 0 }, a = t.get(m.awayId) ?? { gp: 0, gf: 0, ga: 0 };
      return poisson(avg * st(h.gf, h.gp) * st(a.ga, a.gp) * 1.12, avg * st(a.gf, a.gp) * st(h.ga, h.gp) * 0.9);
    },
    update(m) {
      const k = m.league + "|" + m.season;
      if (!tables.has(k)) tables.set(k, new Map());
      const t = tables.get(k);
      for (const [id, gf, ga] of [[m.homeId, m.hs, m.as], [m.awayId, m.as, m.hs]]) {
        const s = t.get(id) ?? { gp: 0, gf: 0, ga: 0 }; s.gp++; s.gf += gf; s.ga += ga; t.set(id, s);
      }
    },
  };
}

// ── Elo de clubes ──
function eloModel({ K, HFA, SLOPE, REG }) {
  const r = new Map(), last = new Map(), home = new Map();
  const seenLeague = new Map(); // league → primera fecha
  const goals = new Map(); // league → {n, h, a}
  const get = (id, league, date) => {
    if (!r.has(id)) {
      const base = SEED[league] ?? 1450;
      const late = DOMESTIC.includes(league) && Date.parse(date) - (seenLeague.get(league) ?? Infinity) > 300 * DAY;
      r.set(id, late ? base - 80 : base);
    }
    if (REG && last.has(id) && Date.parse(date) - last.get(id) > 50 * DAY) {
      const mean = SEED[home.get(id)] ?? 1450; r.set(id, r.get(id) - REG * (r.get(id) - mean));
    }
    return r.get(id);
  };
  const base = (l) => { const g = goals.get(l); return g && g.n >= 30 ? [g.h / g.n, g.a / g.n] : [1.5, 1.15]; };
  return {
    predict(m) {
      const d = get(m.homeId, m.league, m.date) - get(m.awayId, m.league, m.date);
      let [bh, ba] = base(m.league);
      if (m.neutral) { const x = (bh + ba) / 2; bh = ba = x; }
      return poisson(bh * Math.exp((SLOPE * d) / 400), ba * Math.exp((-SLOPE * d) / 400));
    },
    update(m) {
      if (!seenLeague.has(m.league)) seenLeague.set(m.league, Date.parse(m.date));
      const rh = get(m.homeId, m.league, m.date), ra = get(m.awayId, m.league, m.date);
      const exp = 1 / (10 ** (-(rh - ra + (m.neutral ? 0 : HFA)) / 400) + 1);
      const res = m.hs > m.as ? 1 : m.hs === m.as ? 0.5 : 0;
      const gd = Math.abs(m.hs - m.as), mult = gd <= 1 ? 1 : gd === 2 ? 1.5 : (11 + gd) / 8;
      const ch = K * mult * (res - exp);
      r.set(m.homeId, rh + ch); r.set(m.awayId, ra - ch);
      const t = Date.parse(m.date); last.set(m.homeId, t); last.set(m.awayId, t);
      if (DOMESTIC.includes(m.league)) { home.set(m.homeId, m.league); home.set(m.awayId, m.league); }
      const g = goals.get(m.league) ?? { n: 0, h: 0, a: 0 };
      if (!m.neutral) { g.n++; g.h += m.hs; g.a += m.as; } goals.set(m.league, g);
    },
  };
}

function evaluate(models, weights) {
  // weights: lista de [wElo] para mezclar con el modelo de tabla
  const stats = weights.map(() => ({ n: 0, ll: 0, br: 0, hit: 0, hiN: 0, hiHit: 0, byL: {} }));
  for (const m of all) {
    const pt = models.table.predict(m), pe = models.elo.predict(m);
    if (m.date >= TEST_FROM) {
      const o = outcome(m);
      weights.forEach((w, i) => {
        const p = pt.map((x, k) => (1 - w) * x + w * pe[k]);
        const s = stats[i]; const best = p.indexOf(Math.max(...p));
        s.n++; s.ll -= Math.log(Math.max(p[o], 1e-9));
        s.br += p.reduce((acc, x, k) => acc + (x - (k === o ? 1 : 0)) ** 2, 0);
        if (best === o) s.hit++;
        if (p[best] >= 0.65) { s.hiN++; if (best === o) s.hiHit++; }
        const L = (s.byL[m.league] ??= { n: 0, ll: 0, hit: 0 }); L.n++; L.ll -= Math.log(Math.max(p[o], 1e-9)); if (best === o) L.hit++;
      });
    }
    models.table.update(m); models.elo.update(m);
  }
  return stats;
}
const fmt = (s) => `n=${s.n} logloss=${(s.ll / s.n).toFixed(4)} brier=${(s.br / s.n).toFixed(4)} aciertos=${((100 * s.hit) / s.n).toFixed(1)}% alta(>=65%)=${s.hiHit}/${s.hiN}`;

console.log("partidos totales:", all.length, "| prueba desde", TEST_FROM);
const res = [];
for (const K of [15, 20, 30]) for (const HFA of [50, 75]) for (const SLOPE of [0.4, 0.6, 0.8, 1.0, 1.2, 1.4]) for (const REG of [0, 0.2]) {
  const st = evaluate({ table: tableModel(), elo: eloModel({ K, HFA, SLOPE, REG }) }, [0, 1]);
  res.push({ K, HFA, SLOPE, REG, table: st[0], elo: st[1] });
}
res.sort((a, b) => a.elo.ll / a.elo.n - b.elo.ll / b.elo.n);
console.log("\nMODELO ACTUAL (tabla):", fmt(res[0].table));
console.log("\nTOP 8 combinaciones Elo:");
for (const x of res.slice(0, 8)) console.log(`K=${x.K} HFA=${x.HFA} SLOPE=${x.SLOPE} REG=${x.REG} →`, fmt(x.elo));
const b = res[0];
console.log("\nMEZCLAS con la mejor combinación (peso del Elo):");
const ws = [0, 0.25, 0.5, 0.75, 1];
const mix = evaluate({ table: tableModel(), elo: eloModel(b) }, ws);
ws.forEach((w, i) => console.log(`w=${w}:`, fmt(mix[i])));
console.log("\nPOR LIGA (tabla vs Elo):");
for (const l of Object.keys(mix[0].byL)) {
  const t = mix[0].byL[l], e = mix[4].byL[l];
  console.log(`${l}: n=${t.n} tabla ll=${(t.ll / t.n).toFixed(4)} ${((100 * t.hit) / t.n).toFixed(1)}% | elo ll=${(e.ll / e.n).toFixed(4)} ${((100 * e.hit) / e.n).toFixed(1)}%`);
}
