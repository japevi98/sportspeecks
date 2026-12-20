"use client";

import { useMemo, useState, type ReactNode } from "react";
import { bestProps, recommendSgp, type MarketDef, type MarketRow, type Sgp } from "@/lib/props/markets";
import { parseOdds } from "@/lib/odds";
import { blendProb, MAX_SANE_EDGE, ONE_SIDE_MARGIN } from "@/lib/props/stats";

// Props por mercado (plan v0.5, punto 3): arriba las 5 mejores, luego el SGP,
// luego una pestaña por mercado. El botón de arriba cambia a la vista por jugador
// (las tarjetas de siempre, que llegan ya armadas en `playersView`).
// Fútbol (manualOdds): no hay momios gratis de props, así que cada renglón tiene una
// cajita para escribir el momio de tu casa; con eso se calcula el edge, las 5 mejores
// y el SGP aquí mismo en el navegador (no se guarda nada).

const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);

function pickLabel(r: MarketRow) {
  if (r.yesOnly) return "Sí";
  if (r.yesNo) return r.side === "over" ? "Sí" : "No";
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

/** "¿Por qué?" de un prop (lib/props/markets.ts → propWhy). */
function WhyProp({ r }: { r: MarketRow }) {
  if (r.out || !r.why.length) return null;
  const unclear = (r.edge ?? 0) > 0 && r.whyStrong === 0;
  return (
    <ul className="mt-0.5 space-y-0.5 text-[10px] leading-snug text-muted">
      {r.why.map((l) => (
        <li key={l}>· {l}</li>
      ))}
      {unclear && <li className="font-semibold text-warn">⚠️ Edge sin razón clara: revisar</li>}
    </ul>
  );
}

/** ⚠️ Edge de más de +12: casi siempre es un error (línea vieja, baja que el modelo no sabe). No entra a Mejores ni al SGP. */
function Review({ r }: { r: MarketRow }) {
  if (!r.review) return null;
  return (
    <span className="ml-1 block text-[10px] font-semibold text-warn" title="Edge de más de +12: casi siempre es un error. No entra a Mejores props ni al SGP.">
      ⚠️ revisar
    </span>
  );
}

function Who({ r }: { r: MarketRow }) {
  return (
    <span>
      <span className="font-semibold">{r.player}</span> <span className="text-[11px] text-muted">{r.sub ?? r.team}</span>
      {r.injury && <span className={`ml-1 text-[11px] ${r.out ? "text-danger" : "text-warn"}`}>⚠️ {r.injury}</span>}
      {r.adjusted && !r.out && (
        <span className="ml-1 text-[11px] text-pick" title="Proyección ajustada por la alineación o las bajas de hoy">
          🔄 {r.adjusted}
        </span>
      )}
    </span>
  );
}

const toAmerican = (dec: number) => (dec >= 2 ? Math.round((dec - 1) * 100) : Math.round(-100 / (dec - 1)));

/**
 * Le pone a un renglón el momio que escribiste. % final = 50 % modelo + 50 % tu momio
 * sin margen; edge = % final − % del momio (con margen: más exigente).
 */
function withMyOdds(r: MarketRow, text: string | undefined): MarketRow {
  const dec = text ? parseOdds(text) : null;
  if (!dec || r.out) return r; // el jugador Out no lleva edge
  const implied = 1 / dec;
  const prob = blendProb(r.modelProb / 100, implied / ONE_SIDE_MARGIN);
  const edge = Math.round((prob - implied) * 1000) / 10;
  return { ...r, odds: toAmerican(dec), prob: Math.round(prob * 100), edge, review: edge > MAX_SANE_EDGE };
}

export function MarketTabs({
  liga,
  manualOdds = false,
  markets: baseMarkets,
  best: baseBest,
  sgp: baseSgp,
  sgpNote,
  playersView,
}: {
  /** Para las correlaciones del SGP ("soccer" en todas las ligas de fútbol) */
  liga: string;
  /** Fútbol: tú escribes los momios */
  manualOdds?: boolean;
  markets: { def: MarketDef; rows: MarketRow[] }[];
  best: MarketRow[];
  sgp: Sgp | null;
  /** Texto si no hay SGP (sin NHL, sin piernas suficientes…) */
  sgpNote: string;
  playersView: ReactNode;
}) {
  const [view, setView] = useState<"mercado" | "jugador">("mercado");
  const [tab, setTab] = useState(baseMarkets[0]?.def.id ?? "");
  const [myOdds, setMyOdds] = useState<Record<string, string>>({});

  // Con momios escritos a mano: se recalculan edge, las 5 mejores y el SGP.
  const { markets, best, sgp, byProb } = useMemo(() => {
    if (!manualOdds) return { markets: baseMarkets, best: baseBest, sgp: baseSgp, byProb: false };
    const markets = baseMarkets.map((m) => ({
      def: m.def,
      rows: m.rows
        .map((r) => withMyOdds(r, myOdds[r.key]))
        .sort((a, b) => Number(a.out) - Number(b.out) || (b.edge ?? -999) - (a.edge ?? -999) || b.prob - a.prob),
    }));
    const all = markets.flatMap((m) => m.rows);
    const withEdge = bestProps(all);
    // Sin ningún momio todavía: los 5 más probables (con la línea del modelo y "vale si" entre -250 y +250), para que sepas cuáles buscar.
    const fallback = all
      .filter((r) => !r.out && r.games >= 5 && r.prob >= 60 && r.valeSi !== undefined && Math.abs(r.valeSi) <= 250)
      .sort((a, b) => b.prob - a.prob).slice(0, 5);
    return { markets, best: withEdge.length ? withEdge : fallback, sgp: recommendSgp(liga, all), byProb: !withEdge.length };
  }, [manualOdds, baseMarkets, baseBest, baseSgp, myOdds, liga]);
  const setOdds = (key: string, text: string) => setMyOdds((o) => ({ ...o, [key]: text }));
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
          <Best rows={best} byProb={byProb} manualOdds={manualOdds} />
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
            {current && <MarketTable rows={current.rows} manualOdds={manualOdds} myOdds={myOdds} setOdds={setOdds} />}
          </section>
        </>
      )}
    </div>
  );
}

function Best({ rows, byProb, manualOdds }: { rows: MarketRow[]; byProb: boolean; manualOdds: boolean }) {
  return (
    <section className="rounded-2xl border border-brand/40 bg-brand/5 p-3">
      <h2 className="mb-2 text-sm font-bold text-brand">⭐ Mejores props del partido</h2>
      {manualOdds && byProb && rows.length > 0 && (
        <p className="mb-2 text-xs text-muted">
          Sin momios todavía: estos son los 5 más probables con la línea del modelo. Escribe el momio de tu casa en las pestañas de abajo y aquí salen
          los 5 con más edge. &quot;Vale si&quot; = el momio mínimo para que convenga.
        </p>
      )}
      {rows.length === 0 ? (
        <p className="text-xs text-muted">
          {manualOdds
            ? "Ningún prop llega a 60 % con la línea del modelo. Escribe tus momios en las pestañas para ver el edge."
            : "Todavía no hay momios de DraftKings para este partido (salen casi siempre el día del juego). Mientras, revisa las proyecciones en las pestañas."}
        </p>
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
              <div className="w-full pl-6">
                <WhyProp r={r} />
              </div>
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

function OddsCell({ r, manualOdds, myOdds, setOdds }: { r: MarketRow } & OddsProps) {
  if (!manualOdds) return <>{r.odds !== undefined ? fmtOdds(r.odds) : "—"}</>;
  const text = myOdds[r.key] ?? "";
  const bad = text.trim() !== "" && !parseOdds(text);
  return (
    <input
      value={text}
      onChange={(e) => setOdds(r.key, e.target.value)}
      inputMode="decimal"
      placeholder={r.valeSi !== undefined ? fmtOdds(r.valeSi) : "momio"}
      title={r.valeSi !== undefined ? `Vale si te pagan ${fmtOdds(r.valeSi)} o mejor` : "Escribe el momio de tu casa"}
      aria-label={`Momio de ${r.player} ${pickLabel(r)}`}
      className={`w-16 rounded-md border bg-card2 px-1.5 py-0.5 text-right text-xs tabular-nums outline-none focus:border-brand ${bad ? "border-danger" : "border-line"}`}
    />
  );
}

type OddsProps = { manualOdds: boolean; myOdds: Record<string, string>; setOdds: (key: string, text: string) => void };

function MarketTable({ rows, ...odds }: { rows: MarketRow[] } & OddsProps) {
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
                  <WhyProp r={r} />
                </td>
                <td className="px-2 py-1.5 font-semibold whitespace-nowrap">{pickLabel(r)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  <OddsCell r={r} {...odds} />
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{r.projection}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{r.prob}%</td>
                <td className={`px-2 py-1.5 text-right font-semibold tabular-nums ${edgeTone(r.edge)}`}>
                  {fmtEdge(r.edge)}
                  <Review r={r} />
                </td>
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
              <span className={`font-bold tabular-nums ${edgeTone(r.edge)}`}>
                {fmtEdge(r.edge)}
                <Review r={r} />
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
              <span>
                <b className="text-text">{pickLabel(r)}</b> {odds.manualOdds ? <OddsCell r={r} {...odds} /> : r.odds !== undefined && fmtOdds(r.odds)}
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
            <WhyProp r={r} />
          </li>
        ))}
      </ul>
    </>
  );
}
