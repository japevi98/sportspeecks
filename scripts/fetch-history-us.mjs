// Descarga resultados pasados de NBA, NHL y NFL desde ESPN (gratis) para probar el modelo.
// Usa el calendario de cada equipo (pocas peticiones) y va despacio para que ESPN no bloquee.
// Uso: node scripts/fetch-history-us.mjs  → crea scripts/history-us.json
import { writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const execFileP = promisify(execFile);

const LEAGUES = { "basketball/nba": [2023, 2024, 2025, 2026, 2027], "hockey/nhl": [2023, 2024, 2025, 2026, 2027], "football/nfl": [2022, 2023, 2024, 2025, 2026] };
const BASE = "https://site.api.espn.com/apis/site/v2/sports";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;

async function getJson(url) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { stdout } = await execFileP("curl.exe", ["-s", "-L", "--max-time", "20", "-w", "\n%{http_code}", url], { maxBuffer: 50 * 1024 * 1024 });
      const cut = stdout.lastIndexOf("\n");
      const status = stdout.slice(cut + 1).trim();
      if (status !== "200") throw new Error(status);
      return JSON.parse(stdout.slice(0, cut));
    } catch (err) {
      if (attempt === 4) { fails++; console.error("fallo", url, err.message); return null; }
      await sleep(5000 * (attempt + 1));
    }
  }
}

const out = new Map();
for (const [league, seasons] of Object.entries(LEAGUES)) {
  const teamsData = await getJson(`${BASE}/${league}/teams?limit=100`);
  const teams = (teamsData?.sports?.[0]?.leagues?.[0]?.teams ?? []).map((t) => t.team.id);
  console.log(league, "equipos:", teams.length);
  for (const season of seasons) {
    for (const seasontype of [2, 3]) {
      for (const id of teams) {
        const s = await getJson(`${BASE}/${league}/teams/${id}/schedule?season=${season}&seasontype=${seasontype}`);
        await sleep(250);
        for (const e of s?.events ?? []) {
          const c = e.competitions?.[0];
          const h = c?.competitors?.find((x) => x.homeAway === "home");
          const a = c?.competitors?.find((x) => x.homeAway === "away");
          if (!h || !a || c?.status?.type?.state !== "post") continue;
          const hs = Number(h.score?.value ?? h.score), as = Number(a.score?.value ?? a.score);
          if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
          out.set(league + e.id, { league, id: e.id, date: e.date, year: season, type: e.seasonType?.type ?? seasontype, neutral: !!c.neutralSite,
            homeId: h.team?.id ?? h.id, awayId: a.team?.id ?? a.id, hs, as });
        }
      }
      console.log(league, season, "tipo", seasontype, "→ total", out.size);
    }
  }
}
const list = [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
writeFileSync(new URL("./history-us.json", import.meta.url), JSON.stringify(list));
const count = {};
for (const m of list) count[`${m.league} ${m.year} tipo${m.type}`] = (count[`${m.league} ${m.year} tipo${m.type}`] ?? 0) + 1;
console.log("partidos:", list.length, "fallos:", fails, count);
