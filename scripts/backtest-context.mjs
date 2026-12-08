// Prueba de la capa de contexto (plan v0.5, punto 4) con partidos pasados.
// Usa la misma matemática que la app (lib/context.ts) y una copia del Elo.
// Uso: node scripts/backtest-context.mjs   (necesita scripts/history.json y scripts/history-us.json)
import { readFileSync } from "node:fs";
import { collectSamples, learnSport, FACTOR_LABEL, SOCCER_SLOPE } from "../lib/context.ts";

const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));

// ── Fútbol: copia del Elo de lib/club-elo.ts (K 20, casa 75, mín. 8 partidos) ──
const SEED = { "soccer/eng.1": 1600, "soccer/esp.1": 1580, "soccer/ger.1": 1560, "soccer/ita.1": 1560, "soccer/fra.1": 1540, "soccer/mex.1": 1500, "soccer/usa.1": 1500 };
function soccerBase(games) {
  const r = new Map(), n = new Map(), goals = new Map(), firstSeen = new Map(), base = new Map();
  const get = (id, league, t) => {
    if (!r.has(id)) {
      const b = SEED[league] ?? 1450;
      const late = league in SEED && t - (firstSeen.get(league) ?? Infinity) > 300 * 864e5;
      r.set(id, late ? b - 80 : b);
    }
    return r.get(id);
  };
  for (const m of games) {
    const t = Date.parse(m.date);
    if (!firstSeen.has(m.league)) firstSeen.set(m.league, t);
    const rh = get(m.homeId, m.league, t), ra = get(m.awayId, m.league, t);
    if ((n.get(m.homeId) ?? 0) >= 8 && (n.get(m.awayId) ?? 0) >= 8) {
      const g = goals.get(m.league);
      const [bh, ba] = g && g.n >= 30 ? [g.h / g.n, g.a / g.n] : [1.5, 1.15];
      base.set(m, { kind: "soccer", xgH: bh * Math.exp((SOCCER_SLOPE * (rh - ra)) / 400), xgA: ba * Math.exp((-SOCCER_SLOPE * (rh - ra)) / 400) });
    }
    const exp = 1 / (10 ** (-(rh - ra + 75) / 400) + 1);
    const res = m.hs > m.as ? 1 : m.hs === m.as ? 0.5 : 0;
    const gd = Math.abs(m.hs - m.as);
    const ch = 20 * (gd <= 1 ? 1 : gd === 2 ? 1.5 : (11 + gd) / 8) * (res - exp);
    r.set(m.homeId, rh + ch); r.set(m.awayId, ra - ch);
    for (const id of [m.homeId, m.awayId]) n.set(id, (n.get(id) ?? 0) + 1);
    const g = goals.get(m.league) ?? { n: 0, h: 0, a: 0 }; g.n++; g.h += m.hs; g.a += m.as; goals.set(m.league, g);
  }
  return base;
}

// ── NBA/NHL/NFL: copia del Elo de lib/us-elo.ts ──
const PRM = { "basketball/nba": { k: 12, home: 50, regress: 0.5 }, "hockey/nhl": { k: 8, home: 25, regress: 0.25 }, "football/nfl": { k: 20, home: 25, regress: 0.5 } };
function usBase(league, games) {
  const p = PRM[league], r = new Map(), season = new Map(), n = new Map(), base = new Map();
  const get = (id, s) => {
    if (!r.has(id)) r.set(id, 1500);
    if (season.has(id) && season.get(id) !== s) r.set(id, r.get(id) - p.regress * (r.get(id) - 1500));
    season.set(id, s); return r.get(id);
  };
  for (const g of games) {
    const rh = get(g.homeId, g.season), ra = get(g.awayId, g.season);
    const diff = rh - ra + (g.neutral ? 0 : p.home);
    if ((n.get(g.homeId) ?? 0) >= 10 && (n.get(g.awayId) ?? 0) >= 10) base.set(g, { kind: "us", diff });
    const exp = 1 / (1 + 10 ** (-diff / 400));
    const res = g.hs > g.as ? 1 : g.hs === g.as ? 0.5 : 0;
    const wd = res === 1 ? diff : res === 0 ? -diff : 0;
    const ch = p.k * Math.log(Math.abs(g.hs - g.as) + 1) * (2.2 / (wd * 0.001 + 2.2)) * (res - exp);
    r.set(g.homeId, rh + ch); r.set(g.awayId, ra - ch);
    for (const id of [g.homeId, g.awayId]) n.set(id, (n.get(id) ?? 0) + 1);
  }
  return base;
}

function report(title, weights) {
  console.log(`\n=== ${title} ===`);
  for (const [f, w] of Object.entries(weights)) {
    const tag = w.w !== 0 ? `✅ peso ${w.w}${w.source ? ` (${w.source})` : ""}` : `— peso 0 (probó ${w.tried})`;
    console.log(`  ${FACTOR_LABEL[f].padEnd(28)} ${tag.padEnd(34)} prueba ${String(w.nTrain).padStart(5)} · comprobación ${String(w.nVal).padStart(4)} · mejora Brier ${w.gain} (t ${w.t})`);
  }
}

const soccer = read("./history.json")
  .filter((m) => !/all-star/.test(m.season ?? ""))
  .map((m) => ({ league: `soccer/${m.league}`, date: m.date, homeId: m.homeId, awayId: m.awayId, hs: m.hs, as: m.as, neutral: m.neutral }))
  .sort((a, b) => a.date.localeCompare(b.date));
const sb = soccerBase(soccer);
const sw = learnSport("soccer", collectSamples("soccer", soccer, (g) => sb.get(g) ?? null));
for (const [k, w] of Object.entries(sw)) report(k === "soccer" ? "Fútbol (todas las ligas)" : k, w);

const us = read("./history-us.json").filter((m) => m.type === 2 || m.type === 3);
for (const [league, sport] of [["basketball/nba", "nba"], ["hockey/nhl", "nhl"], ["football/nfl", "nfl"]]) {
  const games = us.filter((m) => m.league === league).map((m) => ({ league, date: m.date, homeId: m.homeId, awayId: m.awayId, hs: m.hs, as: m.as, neutral: m.neutral, season: m.year })).sort((a, b) => a.date.localeCompare(b.date));
  const ub = usBase(league, games);
  const w = learnSport(sport, collectSamples(sport, games, (g) => ub.get(g) ?? null));
  report(sport.toUpperCase(), w[sport]);
}
