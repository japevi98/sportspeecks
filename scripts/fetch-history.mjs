// Descarga resultados pasados de ESPN (gratis) para probar el modelo.
// Uso: node scripts/fetch-history.mjs  → crea scripts/history.json
import { writeFileSync } from "node:fs";

const LEAGUES = ["eng.1", "esp.1", "ger.1", "ita.1", "uefa.champions", "mex.1", "usa.1"];
const months = [];
for (let y = 2022; y <= 2026; y++) for (let m = 1; m <= 12; m++) {
  const k = `${y}${String(m).padStart(2, "0")}`;
  if (k >= "202207" && k <= "202611") months.push(k);
}
const jobs = LEAGUES.flatMap((l) => months.map((m) => [l, m]));
const out = [];
let done = 0;
async function run([l, m]) {
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${l}/scoreboard?dates=${m}&limit=500`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const season = data.leagues?.[0]?.season?.displayName ?? "";
      for (const e of data.events ?? []) {
        const c = e.competitions?.[0];
        const h = c?.competitors?.find((x) => x.homeAway === "home");
        const a = c?.competitors?.find((x) => x.homeAway === "away");
        if (!h || !a || e.status?.type?.state !== "post") continue;
        const hs = Number(h.score), as = Number(a.score);
        if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
        out.push({ league: l, id: e.id, date: e.date, season: e.season?.slug ?? season, neutral: !!c.neutralSite,
          homeId: h.team.id, awayId: a.team.id, home: h.team.displayName, away: a.team.displayName, hs, as });
      }
      break;
    } catch (err) {
      if (attempt === 2) console.error("fallo", l, m, err.message);
    }
  }
  if (++done % 50 === 0) console.log(`${done}/${jobs.length}`);
}
const queue = [...jobs];
await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await run(queue.shift()); }));
const uniq = [...new Map(out.map((x) => [x.league + x.id, x])).values()].sort((a, b) => a.date.localeCompare(b.date));
writeFileSync(new URL("./history.json", import.meta.url), JSON.stringify(uniq));
console.log("partidos:", uniq.length);
