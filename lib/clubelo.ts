import "server-only";
import { cacheLife } from "next/cache";
import { MIN_GAMES, type ClubRatings } from "./club-elo";
import { TIME_ZONE } from "./leagues";

// ClubElo (clubelo.com): Elo gratis de casi todos los clubes de Europa.
// Lo usamos SOLO de respaldo, para equipos que nuestro Elo todavía no conoce
// bien (menos de 8 partidos), sobre todo en la Conference League.
// Dos detalles:
//  - Su escala es otra: convertimos su número al nuestro comparando los clubes
//    que salen en los dos (una recta: nuestro = a + b × ClubElo).
//  - Sus nombres son otros ("Crvena Zvezda" vs "Red Star Belgrade"): se emparejan
//    solos por nombre y, si no se puede, con la lista ALIASES de abajo.
// Si ClubElo no responde (el 3 dic 2026 no respondió desde la PC de Arturo),
// todo sigue igual que antes: esos equipos usan el modelo de la tabla.

const API = "http://api.clubelo.com";

/** Nombre de ESPN (ya normalizado) → nombre de ClubElo (normalizado). Agrega aquí los que no empaten solos. */
const ALIASES: Record<string, string> = {
  "red star belgrade": "crvena zvezda",
  "heart of midlothian": "hearts",
  "ajax amsterdam": "ajax",
  "brighton hove albion": "brighton",
  "paris saint germain": "paris sg",
  "manchester city": "man city",
  "manchester united": "man united",
};

type Row = { club: string; country: string; elo: number };

/** Tabla de ClubElo de hoy. Si falla, regresa [] y lo vuelve a intentar en una hora. */
async function getClubEloTable(day: string): Promise<Row[]> {
  "use cache: remote";
  try {
    const res = await fetch(`${API}/${day}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`ClubElo respondió ${res.status}`);
    const text = await res.text();
    // Rank,Club,Country,Level,Elo,From,To
    const rows: Row[] = [];
    for (const line of text.split("\n").slice(1)) {
      const c = line.split(",");
      const elo = Number(c[4]);
      if (c[1] && Number.isFinite(elo)) rows.push({ club: c[1], country: c[2], elo });
    }
    if (rows.length < 100) throw new Error(`ClubElo dio solo ${rows.length} clubes`);
    cacheLife("days");
    return rows;
  } catch (err) {
    console.error("[clubelo]", err);
    cacheLife("hours");
    return [];
  }
}

/** "F.C. København" → "kobenhavn"; "Brighton & Hove Albion" → "brighton hove albion" */
export function normName(name: string) {
  const s = name
    .toLowerCase()
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, " ");
  const drop = new Set(["fc", "cf", "ac", "as", "sc", "afc", "sk", "fk", "kaa", "if", "bk", "cd", "ud", "rc", "sv", "aif", "the", "f", "c", "de"]);
  return s
    .split(/\s+/)
    .filter((t) => t && !drop.has(t))
    .join(" ");
}

export type ClubEloBackup = {
  /** id de ESPN → rating ya convertido a nuestra escala */
  ratings: Record<string, number>;
  /** Equipos que no se pudieron emparejar con ClubElo (para corregirlos a mano en ALIASES) */
  unmatched: string[];
  /** false si ClubElo no respondió */
  available: boolean;
};

/**
 * Ratings de respaldo para los equipos de `teams` (id + nombre de ESPN) que
 * nuestro Elo todavía no conoce bien.
 */
export async function clubEloBackup(cr: ClubRatings, teams: { id: string; name: string }[]): Promise<ClubEloBackup> {
  const need = teams.filter((t) => (cr.games[t.id] ?? 0) < MIN_GAMES);
  if (need.length === 0) return { ratings: {}, unmatched: [], available: true };
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(Date.now());
  const table = await getClubEloTable(day);
  if (table.length === 0) return { ratings: {}, unmatched: need.map((t) => t.name), available: false };

  const byName = new Map<string, Row[]>();
  for (const r of table) {
    const k = normName(r.club);
    byName.set(k, [...(byName.get(k) ?? []), r]);
  }
  const find = (espnName: string): Row | undefined => {
    const k = normName(espnName);
    const alias = ALIASES[k];
    const exact = byName.get(alias ?? k);
    if (exact?.length === 1) return exact[0];
    // Si todas las palabras de uno están en el otro y hay un solo candidato, también vale.
    const words = k.split(" ");
    const cands = [...byName.entries()].filter(([n]) => {
      const nw = n.split(" ");
      return words.every((w) => nw.includes(w)) || nw.every((w) => words.includes(w));
    });
    return cands.length === 1 && cands[0][1].length === 1 ? cands[0][1][0] : undefined;
  };

  // Recta para pasar de su escala a la nuestra, con los clubes que conocemos bien.
  const pairs: [number, number][] = [];
  for (const [id, ours] of Object.entries(cr.ratings)) {
    if ((cr.games[id] ?? 0) < 30 || !cr.names[id]) continue;
    const r = find(cr.names[id]);
    if (r) pairs.push([r.elo, ours]);
  }
  let a = 0, b = 1;
  if (pairs.length >= 15) {
    const mx = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
    const my = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
    const sxy = pairs.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0);
    const sxx = pairs.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
    b = Math.min(1.5, Math.max(0.5, sxx ? sxy / sxx : 1));
    a = my - b * mx;
  } else if (pairs.length > 0) {
    a = pairs.reduce((s, p) => s + (p[1] - p[0]), 0) / pairs.length;
  } else {
    return { ratings: {}, unmatched: need.map((t) => t.name), available: true };
  }

  const ratings: Record<string, number> = {};
  const unmatched: string[] = [];
  for (const t of need) {
    const r = find(t.name);
    if (r) ratings[t.id] = a + b * r.elo;
    else unmatched.push(t.name);
  }
  return { ratings, unmatched, available: true };
}
