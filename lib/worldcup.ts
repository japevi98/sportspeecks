import "server-only";
import { cacheLife } from "next/cache";
import { eloChange, HOME_ELO, predictFromElo, START_ELO, type MatchPrediction } from "./elo";
import { toPercents } from "./model";

// Mundial 2026 con el dataset público de resultados internacionales
// (github.com/martj42/international_results, licencia libre, gratis).
// Recorremos TODOS los partidos desde 1872 calculando el Elo de cada selección.
// Para cada partido del Mundial guardamos el Elo que tenían ANTES de jugarlo:
// así la predicción es honesta (el modelo no "sabía" el resultado).

const DATA = "https://raw.githubusercontent.com/martj42/international_results/master";

export type Stage = "grupos" | "dieciseisavos" | "octavos" | "cuartos" | "semis" | "tercer" | "final";

export const STAGES: { id: Stage; name: string; count: number }[] = [
  { id: "grupos", name: "Fase de grupos", count: 72 },
  { id: "dieciseisavos", name: "Dieciseisavos", count: 16 },
  { id: "octavos", name: "Octavos", count: 8 },
  { id: "cuartos", name: "Cuartos", count: 4 },
  { id: "semis", name: "Semifinales", count: 2 },
  { id: "tercer", name: "Tercer lugar", count: 1 },
  { id: "final", name: "Final", count: 1 },
];

export type Outcome = "H" | "D" | "A";

export type WcMatch = {
  n: number; // 1..104
  date: string; // "2026-06-11"
  stage: Stage;
  /** Índice del grupo (solo fase de grupos) */
  group?: number;
  home: string;
  away: string;
  homeGoals: number;
  awayGoals: number;
  /** Quién ganó en penales, si hubo */
  shootoutWinner?: string;
  city: string;
  eloHome: number;
  eloAway: number;
  /** % (enteros que suman 100) */
  pct: { home: number; draw: number; away: number };
  pred: MatchPrediction;
  pick: Outcome;
  result: Outcome;
  hit: boolean;
};

export type WcSummary = {
  played: number;
  hits: number;
  /** Brier: error promedio de las probabilidades (0 = perfecto, 0.667 = adivinar 1/3 a todo) */
  brier: number;
  /** Aciertos por nivel de confianza del pick */
  byConfidence: { label: string; hits: number; total: number }[];
  /** Cuántos marcadores exactos estaban en el top 5 del modelo */
  exactInTop5: number;
};

export type WorldCup =
  | { ok: true; matches: WcMatch[]; groups: string[][]; summary: WcSummary; champion?: string }
  | { ok: false; error: string };

// ── Lectura del CSV (maneja comillas, p. ej. "Washington, D.C.") ──
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const cells: string[] = [];
    let cur = "", quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted;
      } else if (c === "," && !quoted) { cells.push(cur); cur = ""; }
      else cur += c;
    }
    cells.push(cur);
    rows.push(cells);
  }
  return rows.slice(1); // sin encabezado
}

async function getText(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`GitHub respondió ${res.status}`);
  return res.text();
}

const outcomeOf = (h: number, a: number): Outcome => (h > a ? "H" : h === a ? "D" : "A");

export async function getWorldCup(): Promise<WorldCup> {
  "use cache";
  try {
    const [resultsCsv, shootoutsCsv] = await Promise.all([getText(`${DATA}/results.csv`), getText(`${DATA}/shootouts.csv`)]);

    const shootouts = new Map<string, string>();
    for (const [date, home, away, winner] of parseCsv(shootoutsCsv)) shootouts.set(`${date}|${home}|${away}`, winner);

    const elo = new Map<string, number>();
    const get = (t: string) => elo.get(t) ?? START_ELO;
    const wc: Omit<WcMatch, "n" | "stage" | "group">[] = [];

    for (const [date, home, away, hs, as, tournament, city, , neutral] of parseCsv(resultsCsv)) {
      const h = Number(hs), a = Number(as);
      if (!Number.isFinite(h) || !Number.isFinite(a) || hs === "" || as === "") continue; // partidos sin jugar ("NA")
      const eloHome = get(home), eloAway = get(away);
      const diff = eloHome - eloAway + (neutral === "TRUE" ? 0 : HOME_ELO);

      if (tournament === "FIFA World Cup" && date.startsWith("2026")) {
        const pred = predictFromElo(diff);
        const [ph, pd, pa] = toPercents([pred.home, pred.draw, pred.away]);
        const pick: Outcome = ph >= pd && ph >= pa ? "H" : pa >= pd ? "A" : "D";
        const result = outcomeOf(h, a);
        wc.push({
          date, home, away, homeGoals: h, awayGoals: a, city,
          shootoutWinner: shootouts.get(`${date}|${home}|${away}`),
          eloHome: Math.round(eloHome), eloAway: Math.round(eloAway),
          pct: { home: ph, draw: pd, away: pa }, pred, pick, result, hit: pick === result,
        });
      }

      const change = eloChange(diff, h, a, tournament);
      elo.set(home, eloHome + change);
      elo.set(away, eloAway - change);
    }

    if (wc.length === 0) throw new Error("El dataset todavía no trae partidos del Mundial 2026");

    // Fase de cada partido según su orden (72 de grupos, 16, 8, 4, 2, 1, 1).
    wc.sort((x, y) => x.date.localeCompare(y.date));
    const stageOf: Stage[] = STAGES.flatMap((s) => Array<Stage>(s.count).fill(s.id));
    const matches: WcMatch[] = wc.map((m, i) => ({ ...m, n: i + 1, stage: stageOf[i] ?? "final" }));

    // Grupos: los equipos que jugaron entre sí en la fase de grupos.
    const groups: string[][] = [];
    for (const m of matches.filter((x) => x.stage === "grupos")) {
      let g = groups.findIndex((teams) => teams.includes(m.home) || teams.includes(m.away));
      if (g === -1) { groups.push([]); g = groups.length - 1; }
      for (const t of [m.home, m.away]) if (!groups[g].includes(t)) groups[g].push(t);
      m.group = g;
    }

    // ¿Qué tan bueno fue el modelo?
    let brier = 0, exactInTop5 = 0;
    const buckets = [
      { label: "Alta (≥ 65 %)", min: 65, hits: 0, total: 0 },
      { label: "Media (50–64 %)", min: 50, hits: 0, total: 0 },
      { label: "Baja (< 50 %)", min: 0, hits: 0, total: 0 },
    ];
    for (const m of matches) {
      const p = [m.pred.home, m.pred.draw, m.pred.away];
      const o = [m.result === "H" ? 1 : 0, m.result === "D" ? 1 : 0, m.result === "A" ? 1 : 0];
      brier += p.reduce((s, pi, i) => s + (pi - o[i]) ** 2, 0);
      if (m.pred.topScores.some((s) => s.home === m.homeGoals && s.away === m.awayGoals)) exactInTop5++;
      const top = Math.max(m.pct.home, m.pct.draw, m.pct.away);
      const b = buckets.find((x) => top >= x.min)!;
      b.total++;
      if (m.hit) b.hits++;
    }

    const final = matches.find((m) => m.stage === "final");
    const champion = final
      ? final.shootoutWinner ?? (final.homeGoals > final.awayGoals ? final.home : final.homeGoals < final.awayGoals ? final.away : undefined)
      : undefined;

    cacheLife("days"); // el Mundial ya terminó: basta con revisar una vez al día
    return {
      ok: true,
      matches,
      groups,
      champion,
      summary: {
        played: matches.length,
        hits: matches.filter((m) => m.hit).length,
        brier: brier / matches.length,
        byConfidence: buckets.map(({ label, hits, total }) => ({ label, hits, total })),
        exactInTop5,
      },
    };
  } catch (err) {
    console.error("[mundial]", err);
    cacheLife({ stale: 30, revalidate: 60, expire: 300 });
    return { ok: false, error: "No se pudieron descargar los datos del Mundial en este momento." };
  }
}

// Nombres en español de las 48 selecciones (el dataset viene en inglés).
const ES: Record<string, string> = {
  Algeria: "Argelia", Argentina: "Argentina", Australia: "Australia", Austria: "Austria", Belgium: "Bélgica",
  "Bosnia and Herzegovina": "Bosnia", Brazil: "Brasil", Canada: "Canadá", "Cape Verde": "Cabo Verde",
  Colombia: "Colombia", Croatia: "Croacia", Curaçao: "Curazao", "Czech Republic": "Chequia", "DR Congo": "RD Congo",
  Ecuador: "Ecuador", Egypt: "Egipto", England: "Inglaterra", France: "Francia", Germany: "Alemania", Ghana: "Ghana",
  Haiti: "Haití", Iran: "Irán", Iraq: "Irak", "Ivory Coast": "Costa de Marfil", Japan: "Japón", Jordan: "Jordania",
  Mexico: "México", Morocco: "Marruecos", Netherlands: "Países Bajos", "New Zealand": "Nueva Zelanda", Norway: "Noruega",
  Panama: "Panamá", Paraguay: "Paraguay", Portugal: "Portugal", Qatar: "Catar", "Saudi Arabia": "Arabia Saudita",
  Scotland: "Escocia", Senegal: "Senegal", "South Africa": "Sudáfrica", "South Korea": "Corea del Sur", Spain: "España",
  Sweden: "Suecia", Switzerland: "Suiza", Tunisia: "Túnez", Turkey: "Turquía", "United States": "Estados Unidos",
  Uruguay: "Uruguay", Uzbekistan: "Uzbekistán",
};

export const teamEs = (t: string) => ES[t] ?? t;
