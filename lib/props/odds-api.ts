import "server-only";
import { cacheLife } from "next/cache";
import { findMarket } from "@/lib/market";
import type { BookLine } from "./stats";

// Momios de props de NFL desde The Odds API (los de DraftKings).
//
// Por qué: desde dic 2026 ESPN manda la línea de los props de NFL pero SIN momio
// (ver book.ts). Arturo eligió The Odds API para tener el momio real (20 dic 2026).
//
// Cuidado con la cuota (plan gratis = 500 consultas al mes, y el 1X2 ya usa ~300):
//  - La lista de partidos de The Odds API es gratis (no cuenta).
//  - Los momios de un partido cuestan 1 consulta por cada mercado que traiga
//    (aquí pedimos 5 → máximo 5 por partido).
//  - Solo se piden cuando ABRES la página de props de un partido de NFL, si falta
//    menos de 30 h para que empiece y todavía no empieza.
//  - Se guardan 3 h en caché: abrir el mismo partido otra vez no gasta nada.
//  - Si quedan menos de RESERVA consultas en el mes, ya no se piden (se guardan
//    para el 1X2) y queda la cajita para escribir tu momio.

const BASE = "https://api.the-odds-api.com/v4/sports/americanfootball_nfl";
const RESERVA = 80;

/** Mercado de The Odds API → ids de nuestros props de NFL (lib/props/nfl.ts). */
const MARKETS: Record<string, string[]> = {
  player_pass_yds: ["passYds"],
  player_rush_yds: ["rushYds", "qbRush"],
  player_receptions: ["rec"],
  player_reception_yds: ["recYds"],
  player_anytime_td: ["anyTD"],
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Nombre de jugador sin acentos, puntos ni "Jr."/"III", para emparejar con ESPN. */
export function playerKey(name: string) {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z ]/g, "")
    .split(/\s+/)
    .filter((w) => w && !["jr", "sr", "ii", "iii", "iv", "v"].includes(w))
    .join(" ");
}

export type OddsApiProps = {
  /** playerKey(nombre) → id del prop (passYds…) → línea y momios */
  players: Record<string, Record<string, BookLine>>;
  /** Consultas que le quedan al mes (si The Odds API lo dijo) */
  remaining?: number;
  /** Por qué no hay momios, si no hay */
  skipped?: string;
};

/**
 * Momios de DraftKings de los props de un partido de NFL.
 * `home`, `away` y `kickoff` son los de ESPN (se emparejan por nombre y hora).
 */
export async function getOddsApiProps(home: string, away: string, kickoff: string): Promise<OddsApiProps> {
  "use cache: remote";
  const key = process.env.ODDS_API_KEY;
  const start = Date.parse(kickoff);
  const now = Date.now();
  if (!key) {
    cacheLife("hours");
    return { players: {}, skipped: "falta ODDS_API_KEY" };
  }
  if (!Number.isFinite(start) || now >= start || start - now > 30 * 3600 * 1000) {
    cacheLife({ stale: 1800, revalidate: 3600, expire: 3 * 3600 });
    return { players: {}, skipped: now >= start ? "el partido ya empezó" : "falta más de 30 h" };
  }

  try {
    // 1) Lista de partidos (gratis) y cuántas consultas quedan.
    const evRes = await fetch(`${BASE}/events?apiKey=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15_000) });
    if (!evRes.ok) throw new Error(`eventos: The Odds API respondió ${evRes.status}`);
    const left = Number(evRes.headers.get("x-requests-remaining"));
    const remaining = Number.isFinite(left) ? left : undefined;
    const events = arr(await evRes.json())
      .map(obj)
      .map((e) => ({ id: str(e.id), home: str(e.home_team), away: str(e.away_team), kickoff: str(e.commence_time) }));
    const ev = findMarket(events, home, away, kickoff);
    if (!ev) {
      cacheLife({ stale: 600, revalidate: 1800, expire: 3600 });
      return { players: {}, remaining, skipped: "no encontré el partido en The Odds API" };
    }
    if (remaining !== undefined && remaining < RESERVA) {
      cacheLife({ stale: 1800, revalidate: 3 * 3600, expire: 6 * 3600 });
      return { players: {}, remaining, skipped: `quedan ${remaining} consultas este mes (se guardan para el 1X2)` };
    }

    // 2) Momios del partido (cuesta 1 consulta por mercado que traiga).
    const url = `${BASE}/events/${encodeURIComponent(ev.id)}/odds?apiKey=${encodeURIComponent(key)}&bookmakers=draftkings&markets=${Object.keys(MARKETS).join(",")}&oddsFormat=american`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`props: The Odds API respondió ${res.status}`);
    const after = Number(res.headers.get("x-requests-remaining"));
    console.log(`[props NFL] ${away} @ ${home}: gastó ${res.headers.get("x-requests-last")}, quedan ${res.headers.get("x-requests-remaining")} consultas`);

    const players: OddsApiProps["players"] = {};
    const get = (player: string, market: string) => {
      const p = (players[playerKey(player)] ??= {});
      return MARKETS[market].map((id) => (p[id] ??= { alts: [] }));
    };
    for (const b of arr(obj(await res.json()).bookmakers).map(obj)) {
      for (const m of arr(b.markets).map(obj)) {
        const market = str(m.key);
        if (!MARKETS[market]) continue;
        for (const o of arr(m.outcomes).map(obj)) {
          const player = str(o.description), side = str(o.name), price = Number(o.price), point = Number(o.point);
          if (!player || !Number.isFinite(price)) continue;
          if (market === "player_anytime_td") {
            // "Yes" = anota TD = Over 0.5.
            if (side === "Yes") for (const bl of get(player, market)) bl.alts.push({ line: 0.5, odds: price });
            continue;
          }
          if (!Number.isFinite(point)) continue;
          for (const bl of get(player, market)) {
            bl.line = point;
            if (side === "Over") bl.over = price;
            else if (side === "Under") bl.under = price;
          }
        }
      }
    }
    cacheLife({ stale: 1800, revalidate: 3 * 3600, expire: 12 * 3600 }); // ~3 h: así se gasta poco
    return { players, remaining: Number.isFinite(after) ? after : remaining };
  } catch (err) {
    console.error(`[props NFL] ${away} @ ${home}:`, err);
    cacheLife({ stale: 300, revalidate: 900, expire: 1800 });
    return { players: {}, skipped: "The Odds API no respondió" };
  }
}
