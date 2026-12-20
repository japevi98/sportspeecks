"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { DayRow } from "@/lib/props/day";

// Tabla de "Props del día" con filtros. Todo se filtra aquí en el navegador
// (los datos ya llegaron), así que mover un filtro es instantáneo.

const SPORT_LABEL: Record<string, string> = { football: "🏈 NFL", basketball: "🏀 NBA", hockey: "🏒 NHL", soccer: "⚽ Fútbol" };
const PAGE = 150;

const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);
const fmtEdge = (e?: number) => (e === undefined ? "—" : `${e > 0 ? "+" : ""}${e.toFixed(1)}`);
const pct = (x?: { hits: number; of: number }) => (x && x.of ? `${x.hits}/${x.of}` : "—");
const pickLabel = (r: DayRow) => (r.yesOnly ? "Sí" : r.yesNo ? (r.side === "over" ? "Sí" : "No") : `${r.side === "over" ? "Over" : "Under"} ${r.line}`);

function edgeTone(edge?: number) {
  if (edge === undefined) return "text-muted";
  if (edge >= 3) return "text-brand";
  if (edge > 0) return "text-warn";
  return "text-danger";
}

/** Color del acierto: verde si pegó 70 % o más, rojo si 40 % o menos. */
function hitTone(x?: { hits: number; of: number }) {
  if (!x || !x.of) return "text-muted";
  const r = x.hits / x.of;
  return r >= 0.7 ? "text-brand" : r <= 0.4 ? "text-danger" : "";
}

/** Mini-gráfica: sus últimos 10 (el más viejo a la izquierda) contra la línea. */
function Spark({ r }: { r: DayRow }) {
  const vals = [...r.values].reverse();
  if (!vals.length) return null;
  const W = 80, H = 24, bw = W / Math.max(vals.length, 1);
  const max = Math.max(...vals, r.line * 1.4, 1);
  const y = (v: number) => H - (v / max) * H;
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-label={`Últimos ${vals.length}: ${vals.join(", ")} (línea ${r.line})`}>
      {vals.map((v, i) => {
        const hit = r.side === "over" ? v > r.line : v < r.line;
        return <rect key={i} x={i * bw + 1} y={y(v)} width={bw - 2} height={Math.max(H - y(v), 1)} className={hit ? "fill-brand" : "fill-danger"} rx={1} />;
      })}
      <line x1={0} x2={W} y1={y(r.line)} y2={y(r.line)} className="stroke-text/70" strokeDasharray="3 2" strokeWidth={1} />
    </svg>
  );
}

function Why({ r }: { r: DayRow }) {
  const unclear = (r.edge ?? 0) > 0 && r.whyStrong === 0;
  return (
    <ul className="space-y-0.5 text-[10px] leading-snug text-muted">
      {r.why.map((l) => (
        <li key={l}>· {l}</li>
      ))}
      {unclear && <li className="font-semibold text-warn">⚠️ Edge sin razón clara: revisar</li>}
    </ul>
  );
}

export function DayTable({ rows }: { rows: DayRow[] }) {
  const [sport, setSport] = useState("");
  const [market, setMarket] = useState("");
  const [team, setTeam] = useState("");
  const [q, setQ] = useState("");
  const [edgeMin, setEdgeMin] = useState("");
  const [probMin, setProbMin] = useState("55");
  const [oddsMin, setOddsMin] = useState("");
  const [oddsMax, setOddsMax] = useState("");
  const [shown, setShown] = useState(PAGE);

  const sports = useMemo(() => [...new Set(rows.map((r) => r.sport))], [rows]);
  const markets = useMemo(() => [...new Set(rows.filter((r) => !sport || r.sport === sport).map((r) => r.marketLabel))].sort(), [rows, sport]);
  const teams = useMemo(() => [...new Set(rows.filter((r) => !sport || r.sport === sport).map((r) => r.team).filter(Boolean))].sort(), [rows, sport]);

  const list = useMemo(() => {
    const num = (t: string) => (t.trim() === "" ? undefined : Number(t));
    const eMin = num(edgeMin), pMin = num(probMin), oMin = num(oddsMin), oMax = num(oddsMax);
    const text = q.trim().toLowerCase();
    return rows
      .filter(
        (r) =>
          (!sport || r.sport === sport) &&
          (!market || r.marketLabel === market) &&
          (!team || r.team === team) &&
          (!text || r.player.toLowerCase().includes(text)) &&
          (eMin === undefined || (r.edge ?? -Infinity) >= eMin) &&
          (pMin === undefined || r.prob >= pMin) &&
          (oMin === undefined || (r.odds !== undefined && r.odds >= oMin)) &&
          (oMax === undefined || (r.odds !== undefined && r.odds <= oMax)),
      )
      .sort((a, b) => (b.edge ?? -999) - (a.edge ?? -999) || b.prob - a.prob);
  }, [rows, sport, market, team, q, edgeMin, probMin, oddsMin, oddsMax]);

  const input = "rounded-md border border-line bg-card2 px-2 py-1 text-xs outline-none focus:border-brand";
  const reset = () => setShown(PAGE);

  return (
    <div className="space-y-3">
      {/* Filtros */}
      <div className="glass flex flex-wrap items-end gap-2 rounded-2xl border border-line p-3 text-xs">
        <label className="flex flex-col gap-0.5">
          <span className="text-muted">Deporte</span>
          <select className={input} value={sport} onChange={(e) => (setSport(e.target.value), setMarket(""), setTeam(""), reset())}>
            <option value="">Todos</option>
            {sports.map((s) => (
              <option key={s} value={s}>
                {SPORT_LABEL[s] ?? s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-muted">Mercado</span>
          <select className={input} value={market} onChange={(e) => (setMarket(e.target.value), reset())}>
            <option value="">Todos</option>
            {markets.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-muted">Equipo</span>
          <select className={input} value={team} onChange={(e) => (setTeam(e.target.value), reset())}>
            <option value="">Todos</option>
            {teams.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-muted">Edge mín.</span>
          <input className={`${input} w-16`} inputMode="decimal" value={edgeMin} onChange={(e) => (setEdgeMin(e.target.value), reset())} placeholder="+3" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-muted">Prob. mín. %</span>
          <input className={`${input} w-16`} inputMode="numeric" value={probMin} onChange={(e) => (setProbMin(e.target.value), reset())} />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-muted">Momio de / a</span>
          <span className="flex gap-1">
            <input className={`${input} w-16`} inputMode="numeric" value={oddsMin} onChange={(e) => (setOddsMin(e.target.value), reset())} placeholder="-200" />
            <input className={`${input} w-16`} inputMode="numeric" value={oddsMax} onChange={(e) => (setOddsMax(e.target.value), reset())} placeholder="+150" />
          </span>
        </label>
        <label className="flex min-w-[140px] flex-1 flex-col gap-0.5">
          <span className="text-muted">Jugador</span>
          <input className={input} value={q} onChange={(e) => (setQ(e.target.value), reset())} placeholder="Buscar…" />
        </label>
      </div>

      <p className="text-xs text-muted">
        {list.length} props · ordenados por edge (los que no tienen momio van al final, por %). L5/L10 = cuántas veces pegó este lado en sus últimos 5/10;
        Temp. = esta temporada (hasta 20 partidos); vs rival = contra el rival de hoy esta temporada.
      </p>

      {/* Computadora */}
      <div className="glass hidden overflow-x-auto rounded-2xl border border-line md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] text-muted uppercase">
              <th className="px-3 py-2">Jugador · partido</th>
              <th className="px-2 py-2">Prop</th>
              <th className="px-2 py-2 text-right">Momio</th>
              <th className="px-2 py-2 text-right">Prob.</th>
              <th className="px-2 py-2 text-right">Edge</th>
              <th className="px-2 py-2 text-right">L5</th>
              <th className="px-2 py-2 text-right">L10</th>
              <th className="px-2 py-2 text-right">Temp.</th>
              <th className="px-2 py-2 text-right">vs rival</th>
              <th className="px-3 py-2">Últimos 10</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, shown).map((r) => (
              <tr key={`${r.gameId}-${r.key}`} className="border-t border-line align-top">
                <td className="max-w-[320px] px-3 py-1.5">
                  <div>
                    <span className="font-semibold">{r.player}</span> <span className="text-[11px] text-muted">{r.sub ?? r.team}</span>
                    {r.adjusted && <span className="ml-1 text-[11px] text-pick">🔄</span>}
                  </div>
                  <Link href={`/partido/${r.leagueId}/${r.gameId}`} className="text-[11px] text-muted hover:text-brand hover:underline">
                    {SPORT_LABEL[r.sport]?.split(" ")[0]} {r.game}
                  </Link>
                  <Why r={r} />
                </td>
                <td className="px-2 py-1.5 whitespace-nowrap">
                  <div className="text-[11px] text-muted">{r.marketLabel}</div>
                  <b>{pickLabel(r)}</b>
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{r.odds !== undefined ? fmtOdds(r.odds) : "—"}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{r.prob}%</td>
                <td className={`px-2 py-1.5 text-right font-semibold tabular-nums ${edgeTone(r.edge)}`}>
                  {fmtEdge(r.edge)}
                  {r.review && <span className="block text-[10px] text-warn">⚠️ revisar</span>}
                </td>
                <td className={`px-2 py-1.5 text-right tabular-nums ${hitTone(r.last5)}`}>{pct(r.last5)}</td>
                <td className={`px-2 py-1.5 text-right tabular-nums ${hitTone(r.last10)}`}>{pct(r.last10)}</td>
                <td className={`px-2 py-1.5 text-right tabular-nums ${hitTone(r.season)}`}>{pct(r.season)}</td>
                <td className={`px-2 py-1.5 text-right tabular-nums ${hitTone(r.vsRival)}`}>{pct(r.vsRival)}</td>
                <td className="px-3 py-1.5">
                  <Spark r={r} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Celular */}
      <ul className="space-y-1.5 md:hidden">
        {list.slice(0, shown).map((r) => (
          <li key={`${r.gameId}-${r.key}`} className="glass rounded-xl border border-line px-3 py-2 text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <span>
                <span className="font-semibold">{r.player}</span> <span className="text-[11px] text-muted">{r.sub ?? r.team}</span>
              </span>
              <span className={`font-bold tabular-nums ${edgeTone(r.edge)}`}>
                {fmtEdge(r.edge)}
                {r.review && <span className="ml-1 text-[10px] text-warn">⚠️</span>}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted">
              <Link href={`/partido/${r.leagueId}/${r.gameId}`} className="hover:text-brand">
                {r.game}
              </Link>
              <span>
                {r.marketLabel}: <b className="text-text">{pickLabel(r)}</b> {r.odds !== undefined && fmtOdds(r.odds)}
              </span>
              <span>{r.prob}%</span>
              <span>
                L5 {pct(r.last5)} · L10 {pct(r.last10)} · Temp {pct(r.season)} · vs {r.rival} {pct(r.vsRival)}
              </span>
              <Spark r={r} />
            </div>
            <Why r={r} />
          </li>
        ))}
      </ul>

      {list.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + PAGE)} className="rounded-full border border-line px-4 py-1.5 text-xs font-semibold text-muted hover:text-text">
          Mostrar {Math.min(PAGE, list.length - shown)} más
        </button>
      )}
    </div>
  );
}
