// Compara el modelo actual de NBA/NHL/NFL (Pitágoras + log5) contra Elo.
// Uso: node scripts/backtest-us.mjs   (necesita scripts/history-us.json)
import { readFileSync } from "node:fs";

const all = JSON.parse(readFileSync(new URL("./history-us.json", import.meta.url), "utf8"))
  .filter((m) => m.type === 2 || m.type === 3)
  .sort((a, b) => a.date.localeCompare(b.date));
const TEST_FROM = "2023-09-01";
const US = {
  "basketball/nba": { exp: 14, shrink: 6, home: 0.25 },
  "hockey/nhl": { exp: 2.05, shrink: 6, home: 0.15 },
  "football/nfl": { exp: 2.37, shrink: 3, home: 0.2 },
};

function current(league) {
  const prm = US[league]; const t = new Map();
  const py = (s) => { if (!s || s.gp === 0 || s.pf + s.pa === 0) return 0.5; const raw = s.pf ** prm.exp / (s.pf ** prm.exp + s.pa ** prm.exp); return (raw * s.gp + 0.5 * prm.shrink) / (s.gp + prm.shrink); };
  return {
    predict(m) {
      const ph = py(t.get(m.year + "|" + m.homeId)), pa = py(t.get(m.year + "|" + m.awayId));
      const l5 = (ph - ph * pa) / (ph + pa - 2 * ph * pa);
      return 1 / (1 + Math.exp(-(Math.log(l5 / (1 - l5)) + prm.home)));
    },
    update(m) {
      if (m.type !== 2) return; // la tabla de ESPN es de temporada regular
      for (const [id, pf, pa] of [[m.homeId, m.hs, m.as], [m.awayId, m.as, m.hs]]) {
        const k = m.year + "|" + id; const s = t.get(k) ?? { gp: 0, pf: 0, pa: 0 }; s.gp++; s.pf += pf; s.pa += pa; t.set(k, s);
      }
    },
  };
}

function elo({ K, HFA, REG, MOV }) {
  const r = new Map(), season = new Map();
  const get = (id, year) => {
    if (!r.has(id)) r.set(id, 1500);
    if (season.has(id) && season.get(id) !== year) r.set(id, r.get(id) - REG * (r.get(id) - 1500));
    season.set(id, year);
    return r.get(id);
  };
  return {
    predict(m) { const d = get(m.homeId, m.year) - get(m.awayId, m.year) + (m.neutral ? 0 : HFA); return 1 / (1 + 10 ** (-d / 400)); },
    update(m) {
      const rh = get(m.homeId, m.year), ra = get(m.awayId, m.year);
      const d = rh - ra + (m.neutral ? 0 : HFA);
      const exp = 1 / (1 + 10 ** (-d / 400));
      const res = m.hs > m.as ? 1 : m.hs === m.as ? 0.5 : 0;
      const mov = Math.abs(m.hs - m.as);
      const winDiff = res === 1 ? d : res === 0 ? -d : 0;
      const mult = MOV ? Math.log(mov + 1) * (2.2 / (winDiff * 0.001 + 2.2)) : 1;
      const ch = K * mult * (res - exp);
      r.set(m.homeId, rh + ch); r.set(m.awayId, ra - ch);
    },
  };
}

function evaluate(league, model) {
  const s = { n: 0, ll: 0, hit: 0, hiN: 0, hiHit: 0 };
  for (const m of all) {
    if (m.league !== league) continue;
    const p = model.predict(m);
    if (m.date >= TEST_FROM && m.hs !== m.as) {
      const o = m.hs > m.as ? 1 : 0; const q = o ? p : 1 - p;
      s.n++; s.ll -= Math.log(Math.max(q, 1e-9)); if (q > 0.5) s.hit++;
      if (Math.max(p, 1 - p) >= 0.65) { s.hiN++; if (q >= 0.65) s.hiHit++; }
    }
    model.update(m);
  }
  return s;
}
const fmt = (s) => `n=${s.n} logloss=${(s.ll / s.n).toFixed(4)} aciertos=${((100 * s.hit) / s.n).toFixed(1)}% alta(>=65%)=${s.hiHit}/${s.hiN}`;

console.log("partidos:", all.length, "| prueba desde", TEST_FROM);
for (const league of Object.keys(US)) {
  console.log(`\n== ${league} ==`);
  console.log("MODELO ACTUAL:", fmt(evaluate(league, current(league))));
  const res = [];
  for (const K of [4, 6, 8, 12, 16, 20, 25, 30]) for (const HFA of [0, 25, 50, 75, 100]) for (const REG of [0, 0.25, 0.5]) for (const MOV of [false, true]) {
    res.push({ K, HFA, REG, MOV, s: evaluate(league, elo({ K, HFA, REG, MOV })) });
  }
  res.sort((a, b) => a.s.ll / a.s.n - b.s.ll / b.s.n);
  for (const x of res.slice(0, 5)) console.log(`K=${x.K} HFA=${x.HFA} REG=${x.REG} MOV=${x.MOV} →`, fmt(x.s));
}
