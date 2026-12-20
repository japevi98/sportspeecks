import "server-only";
import { cacheLife } from "next/cache";
import { arr, obj, str } from "./espn";
import type { BookLine } from "./stats";

// Momios de props de jugador. ESPN copia gratis los de DraftKings (sin API key)
// en su API "core". Solo salen el día del partido (a veces un poco antes) y
// solo para NBA, NHL y NFL. Cada partido es 1 petición, guardada 15 min.
//
// OJO NFL (revisado el 20 dic 2026): ESPN manda la LÍNEA de cada prop de NFL pero
// SIN momio (0 de 1,617 en DET @ MIN). NBA sí trae momios. Sin momio guardamos
// solo la línea, y la página de props pone la cajita para escribir el de tu casa.
//
// Cómo vienen:
//  - "Total Points" llega en pares con la misma línea: el primero es Over y el
//    segundo Under (lo revisamos contra los "Milestones").
//  - "Points Milestones" son líneas alternativas: "20+" = Over 19.5 con su momio.
//  - "Anytime Goalscorer" / "Anytime Touchdown Scorer" = Over 0.5.

const PROVIDER = "100"; // DraftKings

/** Nombre del mercado en ESPN → ids de nuestros props (ver nba.ts, nhl.ts, nfl.ts). */
const MARKETS: Record<string, Record<string, string[]>> = {
  "basketball/nba": {
    "Total Points": ["pts"],
    "Total Rebounds": ["reb"],
    "Total Assists": ["ast"],
    "Total 3-Point Field Goals": ["threes"],
    "Total Points, Rebounds, and Assists": ["pra"],
    "Total Points and Rebounds": ["pr"],
    "Total Points and Assists": ["pa"],
    "Total Assists and Rebounds": ["ra"],
    "To Record a Double Double": ["dd"],
    "Points Milestones": ["pts"],
    "Rebounds Milestones": ["reb"],
    "Assists Milestones": ["ast"],
    "3-Point Field Goals Milestones": ["threes"],
    "Points + Assists + Rebounds Milestones": ["pra"],
    "Points + Rebounds Milestones": ["pr"],
    "Points + Assists Milestones": ["pa"],
    "Rebounds + Assists Milestones": ["ra"],
  },
  "hockey/nhl": {
    "Total Points": ["pts"],
    "Total Assists": ["ast"],
    "Total Shots on Goal": ["sog"],
    "Anytime Goalscorer": ["goals"],
    "Points Milestones": ["pts"],
    "Assists Milestones": ["ast"],
    "Shots on Goal Milestones": ["sog"],
    "Goals Milestones": ["goals"],
    "Total Saves": ["saves"],
  },
  "football/nfl": {
    "Total Passing Yards": ["passYds"],
    "Total Pass Completions": ["completions"],
    "Total Passing Touchdowns": ["passTD"],
    "Total Passing Interceptions": ["passInt"],
    "Total Carries": ["rushAtt"],
    "Total Rushing Yards": ["rushYds", "qbRush"],
    "Total Receiving Yards": ["recYds"],
    "Total Receptions": ["rec"],
    "Total Tackles Plus Assists": ["tackles"],
    "Total Sacks": ["sacks"],
    "Anytime Touchdown Scorer": ["anyTD"],
    "Passing Yards Milestones": ["passYds"],
    "Receiving Yards Milestones": ["recYds"],
    "Rushing Yards Milestones": ["rushYds", "qbRush"],
    "Passing Touchdown Milestones": ["passTD"],
    "Receptions Milestones": ["rec"],
    // Nombres que ESPN usa para NFL desde dic 2026 (revisado con DET @ MIN, 20 dic):
    "Rushing Attempts Milestones": ["rushAtt"],
    "Passing Completions Milestones": ["completions"],
    "Interceptions Thrown Milestones": ["passInt"],
    "Tackles + Assists Milestones": ["tackles"],
    "Sacks Milestones": ["sacks"],
    "Total Field Goals Made": ["fg"],
    "Field Goals Made Milestones": ["fg"],
  },
};

const american = (v: unknown) => {
  const t = str(v).trim().toUpperCase();
  if (t === "EVEN") return 100;
  const n = Number(t);
  return Number.isFinite(n) && Math.abs(n) >= 100 ? n : NaN;
};

type Raw = { athlete: string; market: string; target: number; odds: number; milestone: boolean };

/**
 * Momios de props de un partido, por "idJugador-idProp" (la misma llave que
 * usan las tarjetas). Si ESPN no tiene nada, regresa {}.
 */
export async function getBookProps(espnPath: string, eventId: string): Promise<Record<string, BookLine>> {
  "use cache";
  const markets = MARKETS[espnPath];
  if (!markets) {
    cacheLife("days");
    return {};
  }
  const [sport, league] = espnPath.split("/");
  const url = (page: number) =>
    `https://sports.core.api.espn.com/v2/sports/${sport}/leagues/${league}/events/${eventId}/competitions/${eventId}/odds/${PROVIDER}/propBets?limit=1000&page=${page}`;

  const raw: Raw[] = [];
  try {
    for (let page = 1, pages = 1; page <= pages && page <= 5; page++) {
      const res = await fetch(url(page), { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) break; // 404 = todavía no hay props de este partido
      const data = obj(await res.json());
      pages = Number(data.pageCount) || 1;
      for (const it of arr(data.items).map(obj)) {
        const athlete = /athletes\/(\d+)/.exec(str(obj(it.athlete).$ref))?.[1];
        const market = str(obj(it.type).name).replace(/\s*\(incl\. overtime\)\s*$/i, "");
        if (!athlete || !markets[market]) continue;
        const odds = american(obj(obj(it.odds).american).value);
        const target = Number(obj(obj(it.current).target).value);
        raw.push({ athlete, market, target, odds, milestone: /milestones$/i.test(market) });
      }
    }
  } catch (err) {
    console.error(`[momios props] ${espnPath} ${eventId}:`, err);
    cacheLife({ stale: 30, revalidate: 120, expire: 600 });
    return {};
  }

  const out: Record<string, BookLine> = {};
  const get = (athlete: string, market: string) =>
    markets[market].map((id) => (out[`${athlete}-${id}`] ??= { alts: [] }));

  // 1) Milestones y "anytime": siempre son Over (N+ = más de N − 0.5).
  for (const r of raw) {
    if (!Number.isFinite(r.odds)) continue; // sin momio todavía: solo sirve la línea principal
    if (r.milestone && Number.isFinite(r.target)) {
      for (const b of get(r.athlete, r.market)) b.alts.push({ line: r.target - 0.5, odds: r.odds });
    } else if (/anytime|double double/i.test(r.market)) {
      for (const b of get(r.athlete, r.market)) b.alts.push({ line: 0.5, odds: r.odds });
    }
  }

  // 2) Líneas principales: pares Over/Under con la misma línea.
  const pairs = new Map<string, Raw[]>();
  for (const r of raw) {
    if (r.milestone || /anytime|double double/i.test(r.market) || !Number.isFinite(r.target)) continue;
    const k = `${r.athlete}|${r.market}|${r.target}`;
    pairs.set(k, [...(pairs.get(k) ?? []), r]);
  }
  for (const [, list] of pairs) {
    if (list.length !== 2) continue;
    let [over, under] = list;
    const books = get(over.athlete, over.market);
    // Revisión: el milestone de la misma línea es un Over; si se parece más al segundo, los volteamos.
    const m = books[0].alts.find((a) => a.line === over.target);
    if (m && Number.isFinite(over.odds) && Number.isFinite(under.odds) && Math.abs(m.odds - under.odds) < Math.abs(m.odds - over.odds)) [over, under] = [under, over];
    for (const b of books) {
      b.line = over.target;
      // Al principio DraftKings publica la línea sin momio: guardamos solo la línea.
      if (Number.isFinite(over.odds) && Number.isFinite(under.odds)) {
        b.over = over.odds;
        b.under = under.odds;
      }
    }
  }

  for (const b of Object.values(out)) b.alts.sort((x, y) => x.line - y.line);
  cacheLife({ stale: 300, revalidate: 900, expire: 3600 }); // los momios se mueven: ~15 min
  return out;
}
