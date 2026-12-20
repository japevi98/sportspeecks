import "server-only";
import { cacheLife } from "next/cache";
import { arr, getJson, obj, str, type Injury, type PlayerProps, type TeamProps } from "./espn";

// Alineaciones y lesiones de HOY para los props (plan v0.5.2, punto 3).
//
// Qué da ESPN gratis (revisado el 20 dic 2026):
//  - NFL, NBA, NHL: lesionados con estado (Out, Questionable…) y el depth chart
//    (orden de cada posición). Los inactivos de NFL salen como "Out" ~90 min antes.
//  - NHL: los 2 porteros de cada equipo, pero sin marcar "confirmado": tomamos
//    como PROBABLE al primero que no esté lesionado.
//  - NBA: no da titulares antes del partido (usamos lesionados + depth chart).
//  - Fútbol: no da lesionados, pero sí la alineación (~1 h antes).
//
// Qué hacemos con eso:
//  1) El jugador Out queda en gris, al final y sin edge.
//  2) Su carga (lo que promedia en cada prop) se reparte entre los de su misma
//     posición: el siguiente en el depth chart se lleva la mitad y el resto se
//     reparte según lo que ya hace cada quien. Sus partidos pasados se escalan
//     con ese factor, así la proyección, el % y el edge se recalculan solos.
//  3) Fútbol: con la alineación, el titular de hoy sube (y el que va a la banca
//     baja) según qué tan seguido es titular.
//  Todo esto es una ESTIMACIÓN con los últimos 10 partidos, no un dato oficial.

const site = (path: string) => `https://site.api.espn.com/apis/site/v2/sports/${path}`;

/** Parte de la carga del Out que se lleva el siguiente en el depth chart. */
const NEXT_SHARE = 0.5;
/** Nadie sube más de +60 % (evita locuras cuando alguien casi no tenía números). */
const MAX_FACTOR = 1.6;
/**
 * Props que NO se reparten: defensa (sacks, tacleadas), pateador y porteros, y los
 * de "rudeza" en NHL. El plan pide repartir uso: targets, acarreos, minutos, tiros.
 */
const NO_SHARE = new Set(["sacks", "tackles", "fg", "saves", "ga", "pen", "hits", "blk"]);
/** Fútbol: fracción de su producción que hace alguien que entra de cambio (~25 de 90 min). */
const SUB_SHARE = 0.3;

export type DepthSlot = { group: string; rank: number };

export type Lineup = {
  /** Lesionados frescos (reemplazan a los del resumen guardado 30 min) */
  injuries: Injury[];
  /** NHL: portero probable por equipo (abbr → nombre) */
  goalies: Record<string, string>;
  /** Fútbol: titulares de hoy por equipo (id de equipo → ids de jugadores), si ya salió la alineación */
  starters: Record<string, string[]>;
  /** id de jugador → posición y lugar en el depth chart */
  depth: Record<string, DepthSlot>;
  /** Cuándo se leyó (ISO) */
  updatedAt: string;
};

/** "wr2" → "wr", "pg" → "G", "lw" → "F"… para saber quién reemplaza a quién. */
function groupOf(sport: string, key: string) {
  const k = key.toLowerCase().replace(/\d+$/, "");
  if (sport === "basketball") return k === "pg" || k === "sg" ? "G" : k === "c" ? "C" : "F";
  if (sport === "hockey") return k === "g" ? "G" : k === "d" || k === "ld" || k === "rd" ? "D" : "F";
  if (k === "fb") return "rb";
  return k;
}

/** Depth chart de un equipo (cambia poco: 6 h de caché). */
async function getDepth(espnPath: string, teamId: string): Promise<Record<string, DepthSlot>> {
  "use cache: remote";
  cacheLife({ stale: 1800, revalidate: 6 * 3600, expire: 24 * 3600 });
  const sport = espnPath.split("/")[0];
  const out: Record<string, DepthSlot> = {};
  try {
    const d = await getJson(`${site(espnPath)}/teams/${teamId}/depthcharts`);
    for (const f of arr(d.depthchart).map(obj)) {
      if (/special/i.test(str(f.name))) continue; // pateadores y regresadores no cuentan
      for (const [key, pos] of Object.entries(obj(f.positions))) {
        arr(obj(pos).athletes)
          .map(obj)
          .forEach((a, i) => {
            const id = str(a.id);
            const slot = { group: groupOf(sport, key), rank: i + 1 };
            if (id && (!out[id] || slot.rank < out[id].rank)) out[id] = slot;
          });
      }
    }
  } catch (err) {
    console.error(`[depth chart] ${espnPath} ${teamId}:`, err);
    cacheLife({ stale: 60, revalidate: 600, expire: 1800 });
  }
  return out;
}

/**
 * Lesionados, porteros y alineación de hoy. El día del partido (desde 3 h antes)
 * se vuelve a leer cada ~10 min; antes, cada 30 min.
 */
export async function getLineup(espnPath: string, eventId: string, kickoff: string, teamIds: string[]): Promise<Lineup | null> {
  "use cache: remote";
  const t = Date.parse(kickoff);
  const soon = Number.isFinite(t) && t - Date.now() < 3 * 3600 * 1000;
  cacheLife(soon ? { stale: 60, revalidate: 600, expire: 3600 } : { stale: 300, revalidate: 1800, expire: 6 * 3600 });
  try {
    const soccer = espnPath.startsWith("soccer/");
    const [s, ...depths] = await Promise.all([
      getJson(`${site(espnPath)}/summary?event=${eventId}`),
      ...(soccer ? [] : teamIds.map((id) => getDepth(espnPath, id))),
    ]);

    const injuries: Injury[] = arr(s.injuries).flatMap((tm) => {
      const team = str(obj(obj(tm).team).abbreviation);
      return arr(obj(tm).injuries).map((raw) => {
        const i = obj(raw);
        const d = obj(i.details);
        return { team, name: str(obj(i.athlete).displayName), status: str(i.status), detail: [str(d.type), str(d.detail)].filter((x) => x && x !== "Not Specified").join(", ") };
      });
    });

    // NHL: porteros (el primero que no esté lesionado = probable).
    const goalies: Record<string, string> = {};
    const abbrOf: Record<string, string> = {};
    for (const c of arr(obj(arr(obj(s.header).competitions)[0]).competitors).map(obj)) abbrOf[str(obj(c.team).id)] = str(obj(c.team).abbreviation);
    for (const g of Object.values(obj(s.goalies)).map(obj)) {
      const abbr = abbrOf[str(g.teamId)];
      const hurt = new Set(injuries.filter((i) => i.team === abbr && isOut(i.status)).map((i) => i.name));
      const first = arr(g.athletes).map(obj).map((a) => str(a.displayName)).find((n) => n && !hurt.has(n));
      if (abbr && first) goalies[abbr] = first;
    }

    // Fútbol: titulares, si ya salió la alineación (11 por equipo).
    const starters: Record<string, string[]> = {};
    for (const r of arr(s.rosters).map(obj)) {
      const ids = arr(r.roster).map(obj).filter((p) => p.starter === true).map((p) => str(obj(p.athlete).id));
      if (ids.length >= 11) starters[str(obj(r.team).id)] = ids;
    }

    return { injuries, goalies, starters, depth: Object.assign({}, ...depths), updatedAt: new Date().toISOString() };
  } catch (err) {
    console.error(`[alineación] ${espnPath} ${eventId}:`, err);
    cacheLife({ stale: 30, revalidate: 120, expire: 600 });
    return null;
  }
}

/** Out de verdad: fuera, lista de lesionados larga o suspendido. "Questionable"/"Doubtful" no. */
export function isOut(status: string) {
  return /^(out|injured reserve|suspen|inactive)/i.test(status);
}

const avgOf = (p: PlayerProps["props"][number]) => (p.games.length ? p.games.reduce((s, g) => s + g.value, 0) / p.games.length : 0);
/** "123-recYds" → "recYds" */
const propKey = (pl: PlayerProps, propId: string) => propId.slice(pl.id.length + 1);

function scale(pl: PlayerProps, propId: string, factor: number): PlayerProps {
  return {
    ...pl,
    props: pl.props.map((p) =>
      propKey(pl, p.id) === propId && p.kind !== "yesno" ? { ...p, games: p.games.map((g) => ({ ...g, value: Math.round(g.value * factor * 10) / 10 })) } : p,
    ),
  };
}

const pct = (f: number) => `${f >= 1 ? "+" : ""}${Math.round((f - 1) * 100)} %`;

/**
 * Aplica la alineación de hoy a un equipo. Regresa el equipo ajustado y los
 * avisos para la página ("Cambio: X fuera → Y titular (proyección ajustada)").
 */
export function applyLineup(team: TeamProps, lineup: Lineup, sport: string): { team: TeamProps; notes: string[] } {
  const notes: string[] = [];
  const injuryOf = (name: string) => lineup.injuries.find((i) => i.team === team.abbr && i.name === name);
  let players: PlayerProps[] = team.players.map((pl) => {
    const inj = injuryOf(pl.name);
    return { ...pl, injury: inj ? `${inj.status}${inj.detail ? ` (${inj.detail})` : ""}` : undefined };
  });

  // ── Fútbol: alineación de hoy ──
  const xi = lineup.starters[team.id];
  if (sport === "soccer" && xi) {
    const surprises: string[] = [], benched: string[] = [];
    players = players.map((pl) => {
      if (pl.startRate === undefined) return pl;
      const r = pl.startRate;
      const usual = r + (1 - r) * SUB_SHARE; // lo que hace en promedio, como fracción de un partido completo
      const today = xi.includes(pl.id) ? 1 : SUB_SHARE;
      const f = today / usual;
      if (Math.abs(f - 1) < 0.1) return pl;
      if (today === 1 && r < 0.5) surprises.push(pl.name);
      if (today < 1 && r >= 0.5) benched.push(pl.name);
      let out = pl;
      const text = `${today === 1 ? "Titular" : "Banca"} hoy: minutos esperados ${pct(f)}`;
      for (const p of pl.props) out = scale(out, propKey(pl, p.id), f);
      return { ...out, adjusted: Object.fromEntries(pl.props.map((p) => [propKey(pl, p.id), text])) };
    });
    if (benched.length || surprises.length)
      notes.push(
        `Cambio: ${benched.length ? `${benched.join(", ")} a la banca` : "sin bajas de titulares"} → ${surprises.length ? `${surprises.join(", ")} titular` : "titulares de siempre"} (proyección ajustada)`,
      );
    return { team: { ...team, players }, notes };
  }

  // ── NHL: el portero que no es el probable no juega ──
  const goalie = lineup.goalies[team.abbr];
  if (sport === "hockey" && goalie) {
    players = players.map((pl) =>
      pl.props.some((p) => propKey(pl, p.id) === "saves") && pl.name !== goalie && !pl.injury ? { ...pl, injury: `No es el portero probable (${goalie})` } : pl,
    );
    notes.push(`Portero probable de ${team.abbr}: ${goalie} (ESPN no lo marca como confirmado)`);
  }

  // ── NFL / NBA / NHL: repartir la carga de los Out ──
  const out = players.filter((pl) => pl.injury && (isOut(pl.injury) || /^No es el portero/.test(pl.injury)));
  const outIds = new Set(out.map((pl) => pl.id));
  // Si ya se había perdido partidos, los números de sus compañeros en esos partidos
  // ya traen su ausencia: solo se reparte la parte de los partidos que SÍ jugó.
  const teamGames = team.teamProps[0]?.games.length ?? 0;
  for (const gone of out) {
    const played = teamGames ? Math.min(1, (gone.props[0]?.games.length ?? 0) / teamGames) : 1;
    const slot = lineup.depth[gone.id];
    const gets: Record<string, number> = {}; // id → factor más alto que recibió (para el aviso)
    for (const p of gone.props) {
      const propId = propKey(gone, p.id);
      const load = avgOf(p) * played;
      if (load <= 0 || p.kind === "yesno" || NO_SHARE.has(propId)) continue;
      // Quién lo puede recibir: activos con ese prop, de su misma posición si sabemos cuál es.
      const has = (pl: PlayerProps) => !outIds.has(pl.id) && pl.props.some((x) => propKey(pl, x.id) === propId);
      const can = players.filter((pl) => has(pl) && (!slot || lineup.depth[pl.id]?.group === slot.group));
      const pool = can.length ? can : players.filter(has);
      if (!pool.length) continue;
      const own = (pl: PlayerProps) => avgOf(pl.props.find((x) => propKey(pl, x.id) === propId)!);
      const next = slot ? pool.filter((pl) => lineup.depth[pl.id]).sort((a, b) => lineup.depth[a.id].rank - lineup.depth[b.id].rank)[0] : undefined;
      const poolIds = new Set(pool.map((pl) => pl.id));
      const rest = pool.filter((pl) => pl.id !== next?.id);
      const restTotal = rest.reduce((s, pl) => s + own(pl), 0);
      const share = (pl: PlayerProps) =>
        (pl.id === next?.id ? NEXT_SHARE * load : 0) + (pl.id !== next?.id && restTotal > 0 ? ((next ? 1 - NEXT_SHARE : 1) * load * own(pl)) / restTotal : 0);
      players = players.map((pl) => {
        if (!poolIds.has(pl.id)) return pl;
        const base = own(pl);
        if (base <= 0) return pl;
        const f = Math.min(MAX_FACTOR, 1 + share(pl) / base);
        if (f < 1.03) return pl;
        gets[pl.id] = Math.max(gets[pl.id] ?? 1, f);
        const scaled = scale(pl, propId, f);
        const before = pl.adjusted?.[propId];
        return { ...scaled, adjusted: { ...pl.adjusted, [propId]: [before, `${pct(f)} por la baja de ${gone.name}`].filter(Boolean).join(" · ") } };
      });
    }
    const top = Object.entries(gets).sort((a, b) => b[1] - a[1])[0];
    const who = top && players.find((pl) => pl.id === top[0]);
    if (who) notes.push(`Cambio: ${gone.name} fuera → ${who.name} ${sport === "basketball" ? "con más minutos" : "titular"} (proyección ajustada)`);
  }
  return { team: { ...team, players }, notes };
}
