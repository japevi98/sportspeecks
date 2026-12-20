import "server-only";
import { cacheLife } from "next/cache";

// Cuotas de las casas de apuestas con The Odds API (plan gratis: 500 consultas al mes).
// Para qué sirven:
//  1) Saber qué probabilidad le da "el mercado" a cada resultado. Usamos
//     Pinnacle si está (es la casa más afilada del mundo); si no, el promedio
//     de todas. Les quitamos el margen de la casa para que sumen 100 %.
//  2) Encontrar "valor": cuando nuestro modelo le da a un resultado más
//     probabilidad que la cuota, apostar ahí gana dinero a la larga (EV positivo).
//
// Gasto: cada consulta de una liga cuesta 1 crédito (región "eu", mercado 1X2).
// Se guarda en caché 24 h → unas 10 consultas al día como máximo (~300 al mes).
// La clave va en la variable de entorno ODDS_API_KEY (nunca en el código).

const BASE = "https://api.the-odds-api.com/v4/sports";

/** Liga de ESPN → nombre de la liga en The Odds API. */
const SPORT_KEYS: Record<string, string> = {
  "soccer/eng.1": "soccer_epl",
  "soccer/esp.1": "soccer_spain_la_liga",
  "soccer/ger.1": "soccer_germany_bundesliga",
  "soccer/ita.1": "soccer_italy_serie_a",
  "soccer/fra.1": "soccer_france_ligue_one",
  "soccer/uefa.champions": "soccer_uefa_champs_league",
  "soccer/uefa.europa": "soccer_uefa_europa_league",
  "soccer/uefa.europa.conf": "soccer_uefa_europa_conference_league",
  "soccer/mex.1": "soccer_mexico_ligamx",
  "soccer/usa.1": "soccer_usa_mls",
  "basketball/nba": "basketball_nba",
  "hockey/nhl": "icehockey_nhl",
  "football/nfl": "americanfootball_nfl",
};

export type Side = "home" | "draw" | "away";

export type MarketEvent = {
  home: string;
  away: string;
  kickoff: string;
  /** Probabilidad del mercado (0–1), ya sin el margen de la casa */
  fair: Partial<Record<Side, number>>;
  /** La mejor cuota (decimal) que encontramos para cada resultado, y en qué casa */
  best: Partial<Record<Side, { price: number; book: string }>>;
  /** "Pinnacle" o "promedio de 12 casas" */
  source: string;
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function hasOddsKey() {
  return Boolean(process.env.ODDS_API_KEY);
}

/** Probabilidades sin margen: 1/cuota de cada resultado, escaladas para que sumen 1. */
function devig(prices: Partial<Record<Side, number>>) {
  const inv = Object.entries(prices).map(([k, p]) => [k, 1 / (p as number)] as const);
  const total = inv.reduce((s, [, x]) => s + x, 0);
  return Object.fromEntries(inv.map(([k, x]) => [k, x / total])) as Partial<Record<Side, number>>;
}

/** Cuotas de una liga. Se guardan 24 h para no gastar consultas. */
export async function getMarketOdds(espnPath: string): Promise<MarketEvent[]> {
  "use cache: remote";
  const key = process.env.ODDS_API_KEY;
  const sport = SPORT_KEYS[espnPath];
  if (!key || !sport) {
    cacheLife("minutes");
    return [];
  }
  cacheLife({ stale: 3600, revalidate: 24 * 3600, expire: 36 * 3600 });

  const url = `${BASE}/${sport}/odds?apiKey=${encodeURIComponent(key)}&regions=eu&markets=h2h&oddsFormat=decimal`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`The Odds API respondió ${res.status}`);
  console.log(`[cuotas] ${sport}: quedan ${res.headers.get("x-requests-remaining")} consultas este mes`);

  const out: MarketEvent[] = [];
  for (const raw of arr(await res.json())) {
    const e = obj(raw);
    const home = str(e.home_team), away = str(e.away_team);
    const sideOf = (name: string): Side | null => (name === home ? "home" : name === away ? "away" : name === "Draw" ? "draw" : null);

    const books: { name: string; prices: Partial<Record<Side, number>> }[] = [];
    for (const b of arr(e.bookmakers).map(obj)) {
      const h2h = arr(b.markets).map(obj).find((m) => m.key === "h2h");
      const prices: Partial<Record<Side, number>> = {};
      for (const o of arr(h2h?.outcomes).map(obj)) {
        const side = sideOf(str(o.name));
        if (side && typeof o.price === "number" && o.price > 1) prices[side] = o.price;
      }
      if (prices.home && prices.away) books.push({ name: str(b.title) || str(b.key), prices });
    }
    if (books.length === 0) continue;

    // Mercado: Pinnacle si está; si no, el promedio de todas las casas.
    const pinnacle = books.find((b) => /pinnacle/i.test(b.name));
    let fair: Partial<Record<Side, number>>;
    if (pinnacle) fair = devig(pinnacle.prices);
    else {
      const sum: Partial<Record<Side, number>> = {};
      const each = books.map((b) => devig(b.prices));
      for (const f of each) for (const [k, v] of Object.entries(f)) sum[k as Side] = (sum[k as Side] ?? 0) + (v as number);
      fair = Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, (v as number) / each.length]));
    }

    const best: MarketEvent["best"] = {};
    for (const b of books)
      for (const [k, p] of Object.entries(b.prices)) {
        const side = k as Side;
        if (!best[side] || (p as number) > best[side]!.price) best[side] = { price: p as number, book: b.name };
      }

    out.push({
      home,
      away,
      kickoff: str(e.commence_time),
      fair,
      best,
      source: pinnacle ? "Pinnacle" : `promedio de ${books.length} casas`,
    });
  }
  return out;
}

// ── Emparejar con los partidos de ESPN ─────────────────
// Los nombres no son iguales en las dos fuentes ("Man United" vs "Manchester
// United", "América" vs "Club America"), así que comparamos palabras sueltas y
// la hora del partido (± 3 horas).

const STOP = new Set(["fc", "cf", "sc", "ac", "afc", "cd", "ud", "club", "de", "del", "la", "el", "the", "real", "deportivo", "sporting", "fk", "ssc", "as", "us", "1"]);

function words(name: string) {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

/** Cuántas palabras comparten dos nombres (0 = no es el mismo equipo). */
function overlap(a: string, b: string) {
  const wa = words(a), wb = words(b);
  if (wa.length === 0 || wb.length === 0) return a.toLowerCase() === b.toLowerCase() ? 1 : 0;
  return wa.filter((x) => wb.some((y) => x === y || (x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x))))).length;
}

/** El partido de las casas que corresponde a un partido de ESPN (o undefined). */
export function findMarket<T extends { home: string; away: string; kickoff: string }>(events: T[], home: string, away: string, kickoff: string) {
  const t = Date.parse(kickoff);
  let best: T | undefined, bestScore = 0;
  for (const e of events) {
    if (Math.abs(Date.parse(e.kickoff) - t) > 3 * 3600 * 1000) continue;
    const h = overlap(e.home, home), a = overlap(e.away, away);
    if (h > 0 && a > 0 && h + a > bestScore) { best = e; bestScore = h + a; }
  }
  return best;
}
