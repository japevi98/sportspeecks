"use client";

import { useState, type ReactNode } from "react";
import type { MarketDef, MarketRow, Sgp } from "@/lib/props/markets";

// Props por mercado (plan v0.5, punto 3): arriba las 5 mejores, luego el SGP,
// luego una pestaña por mercado. El botón de arriba cambia a la vista por jugador
// (las tarjetas de siempre, que llegan ya armadas en `playersView`).

const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);

function pickLabel(r: MarketRow) {
  if (r.yesOnly) return "Sí";
  return `${r.side === "over" ? "Over" : "Under"} ${r.line}`;
}

function edgeTone(edge?: number) {
  if (edge === undefined) return "text-muted";
  if (edge >= 3) return "text-brand";
  if (edge > 0) return "text-warn";
  return "text-danger";
}

const fmtEdge = (e?: number) => (e === undefined ? "—" : `${e > 0 ? "+" : ""}${e.toFixed(1)}`);

/** Defensa rival: 1º = la que menos permite. Verde si le conviene a tu lado (Over contra defensa floja, Under contra defensa dura). */
function Defense({ r }: { r: MarketRow }) {
  if (!r.defense) return <span className="text-muted">—</span>;
  const { rank, teams, perGame, unit } = r.defense;
  const weak = rank > (teams * 2) / 3, strong = rank <= teams / 3;
  const good = r.side === "over" ? weak : strong;
  const bad = r.side === "over" ? strong : weak;
  return (
    <span
      className={`tabular-nums ${good ? "text-brand" : bad ? "text-danger" : ""}`}
      title={`El rival permite ${perGame} ${unit} por partido. 1º = la defensa que menos permite; ${teams}º = la que más.`}
    >
      {rank}º<span className="text-muted">/{teams}</span>
    </span>
  );
}

function Who({ r }: { r: MarketRow }) {
  return (
    <span>
      <span className="font-semibold">{r.player}</span> <span className="text-[11px] text-muted">{r.team}</span>
      {r.injury && <span className={`ml-1 text-[11px] ${r.out ? "text-danger" : "text-warn"}`}>⚠️ {r.injury}</span>}
    </span>
  );
}

export function MarketTabs({
  markets,
  best,
  sgp,
  sgpNote,
  playersView,
}: {
  markets: { def: MarketDef; rows: MarketRow[] }[];
  best: MarketRow[];
  sgp: Sgp | null;
  /** Texto si no hay SGP (sin NHL, sin piernas suficientes…) */
  sgpNote: string;
  playersView: ReactNode;
}) {
  const [view, setView] = useState<"mercado" | "jugador">("mercado");
  const [tab, setTab] = useState(markets[0]?.def.id ?? "");
  const current = markets.find((m) => m.def.id === tab) ?? markets[0];

  return (
    <div className="space-y-5">
      <div className="inline-flex rounded-full border border-line p-0.5 text-xs">
        {(
          [
            ["mercado", "Por mercado"],
            ["jugador", "Por jugador"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            className={`rounded-full px-3 py-1 font-semibold ${view === v ? "bg-brand text-black" : "text-muted hover:text-text"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {view === "jugador" ? (
        playersView
      ) : (
        <>
          <Best rows={best} />
          <SgpBox sgp={sgp} note={sgpNote} />

          <section>
            <div className="mb-2 flex flex-wrap gap-1">
              {markets.map((m) => (
                <button
                  key={m.def.id}
                  type="button"
                  onClick={() => setTab(m.def.id)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${m.def.id === current?.def.id ? "border-brand bg-brand/15 text-brand" : "border-line text-muted hover:bg-card2"}`}
                >
                  {m.def.label} <span className="font-normal opacity-70">({m.rows.length})</span>
                </button>
              ))}
            </div>
            {current && <MarketTable rows={current.rows} />}
          </section>
        </>
      )}
    </div>
  );
}

function Best({ rows }: { rows: MarketRow[] }) {
  return (
    <section className="rounded-2xl border border-brand/40 bg-brand/5 p-3">
      <h2 className="mb-2 text-sm font-bold text-brand">⭐ Mejores props del partido</h2>
      {rows.length === 0 ? (
        <p className="text-xs text-muted">Todavía no hay momios de DraftKings para este partido (salen casi siempre el día del juego). Mientras, revisa las proyecciones en las pestañas.</p>
      ) : (
        <ol className="space-y-1.5">
          {rows.map((r, i) => (
            <li key={r.key} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
              <span className="w-4 text-xs font-bold text-muted">{i + 1}.</span>
              <Who r={r} />
              <span className="text-muted">·</span>
              <span>
                {r.marketLabel}: <b>{pickLabel(r)}</b> {r.odds !== undefined && <span className="tabular-nums">{fmtOdds(r.odds)}</span>}
              </span>
              <span className="text-xs text-muted">
                {r.prob}% · edge <b className={edgeTone(r.edge)}>{fmtEdge(r.edge)}</b>
                {r.valeSi !== undefined && <> · vale si {fmtOdds(r.valeSi)} o mejor</>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function SgpBox({ sgp, note }: { sgp: Sgp | null; note: string }) {
  return (
    <section className="rounded-2xl border border-pick/50 bg-pick/5 p-3">
      <h2 className="mb-1 text-sm font-bold text-pick">🎟️ SGP recomendado</h2>
      {!sgp ? (
        <p className="text-xs text-muted">{note}</p>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted">
            Guion: partido <b>{sgp.script}</b> ({sgp.script === "abierto" ? "puros Over" : "puros Under"}). Solo piernas con edge ≥ +3 y 60 % o más.
          </p>
          <ul className="space-y-1 text-sm">
            {sgp.legs.map((r) => (
              <li key={r.key}>
                • <Who r={r} /> · {r.marketLabel}: <b>{pickLabel(r)}</b> <span className="tabular-nums">{fmtOdds(r.odds!)}</span>{" "}
                <span className="text-xs text-muted">
                  ({r.prob}%, edge {fmtEdge(r.edge)})
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm">
            Probabilidad de que peguen todas (simulada): <b className="text-pick">{sgp.simProb}%</b>
            <span className="text-xs text-muted">
              {" "}
              · multiplicando serían {sgp.naiveProb}% · momio si se multiplicaran {fmtOdds(sgp.parlayOdds)}
            </span>
          </p>
          <p className="mt-1 text-[11px] text-muted">
            La simulación toma en cuenta que algunas piernas suben juntas (p. ej. el QB y su receptor). En un SGP la casa casi siempre paga menos que
            multiplicar: vale la pena si su momio equivale a menos de {sgp.simProb}%.
          </p>
        </>
      )}
    </section>
  );
}

function MarketTable({ rows }: { rows: MarketRow[] }) {
  if (!rows.length) return <p className="text-xs text-muted">No hay jugadores con este mercado.</p>;
  return (
    <>
      {/* Computadora: tabla */}
      <div className="glass hidden overflow-x-auto rounded-2xl border border-line md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] text-muted uppercase">
              <th className="px-3 py-2">Jugador</th>
              <th className="px-2 py-2">Línea</th>
              <th className="px-2 py-2 text-right">Momio</th>
              <th className="px-2 py-2 text-right" title="Promedio con más peso a los partidos recientes">Proyección</th>
              <th className="px-2 py-2 text-right">Prob.</th>
              <th className="px-2 py-2 text-right" title="% del modelo − % del momio sin margen">Edge</th>
              <th className="px-2 py-2 text-right" title="Veces que pegó este lado en sus últimos 5 partidos">Últ. 5</th>
              <th className="px-3 py-2 text-right" title="1º = la defensa que menos permite">Def. rival</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={`border-t border-line ${r.out ? "opacity-50" : ""}`}>
                <td className="px-3 py-1.5">
                  <Who r={r} />
                </td>
                <td className="px-2 py-1.5 font-semibold whitespace-nowrap">{pickLabel(r)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{r.odds !== undefined ? fmtOdds(r.odds) : "—"}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{r.projection}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{r.prob}%</td>
                <td className={`px-2 py-1.5 text-right font-semibold tabular-nums ${edgeTone(r.edge)}`}>{fmtEdge(r.edge)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  {r.last5.hits}/{r.last5.of}
                </td>
                <td className="px-3 py-1.5 text-right">
                  <Defense r={r} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Celular: una tarjetita por jugador (sin deslizar de lado) */}
      <ul className="space-y-1.5 md:hidden">
        {rows.map((r) => (
          <li key={r.key} className={`glass rounded-xl border border-line px-3 py-2 text-sm ${r.out ? "opacity-50" : ""}`}>
            <div className="flex items-baseline justify-between gap-2">
              <Who r={r} />
              <span className={`font-bold tabular-nums ${edgeTone(r.edge)}`}>{fmtEdge(r.edge)}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
              <span>
                <b className="text-text">{pickLabel(r)}</b> {r.odds !== undefined && fmtOdds(r.odds)}
              </span>
              <span>proy. {r.projection}</span>
              <span>{r.prob}%</span>
              <span>
                últ. 5: {r.last5.hits}/{r.last5.of}
              </span>
              <span>
                def. <Defense r={r} />
              </span>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
