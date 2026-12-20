"use client";

import { useState } from "react";
import { expectedValue, parseOdds } from "@/lib/odds";
import {
  bestBookPick,
  blendProb,
  bookOdds,
  defaultLine,
  mean,
  modelLines,
  noVigProb,
  ONE_SIDE_MARGIN,
  otherSide,
  overProbability,
  venueWeights,
  type Prop,
} from "@/lib/props/stats";

const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);

// Tarjeta de un prop: barras con los últimos partidos y una línea que puedes
// mover. Verde = pasó la línea (over), rojo = no la pasó (under).
// Es de cliente para que todo se recalcule al instante al mover la línea.

type Filter = "todos" | "local" | "visita" | "rival";

export function PropCard({ prop, isHome, rival }: { prop: Prop; isHome: boolean; rival: string }) {
  const all = prop.games;
  const yesno = prop.kind === "yesno"; // doble-doble: sí o no, sin línea que mover
  // Si DraftKings ya tiene línea, empezamos ahí; si no, en la mediana.
  const [line, setLine] = useState(() => (yesno ? 0.5 : (prop.book?.line ?? defaultLine(all.map((g) => g.value)))));
  const [filter, setFilter] = useState<Filter>("todos");
  const [oddsText, setOddsText] = useState("");
  const [side, setSide] = useState<"over" | "under">("over");

  const games = all.filter((g) =>
    filter === "local" ? g.home : filter === "visita" ? !g.home : filter === "rival" ? g.opp === rival : true,
  );
  const values = games.map((g) => g.value);
  // Córners con "Todos": los partidos de local (o de visita, según hoy) pesan el doble.
  const mult = prop.venue && filter === "todos" ? venueWeights(games, isHome) : undefined;
  const overs = values.filter((v) => v > line).length;
  const pOver = overProbability(values, line, prop.kind, prop.minCv, mult);
  const pSide = pOver === null ? null : side === "over" ? pOver : 1 - pOver;
  // Momio: el que escribas tú; si no escribes nada, el de DraftKings para esa línea (si hay).
  const autoOdds = bookOdds(prop.book, line, side);
  const odds = oddsText ? parseOdds(oddsText) : autoOdds !== undefined ? parseOdds(fmtOdds(autoOdds)) : null;
  // v0.5.1: con momio, el % final es 50 % modelo + 50 % casa sin margen (como el 1X2).
  const other = oddsText ? undefined : otherSide(prop.book, line, side);
  const noVig = odds ? (autoOdds !== undefined && !oddsText ? noVigProb(autoOdds, other) : 1 / odds / ONE_SIDE_MARGIN) : null;
  const pFinal = pSide !== null && noVig !== null ? blendProb(pSide, noVig) : pSide;
  const ev = odds && pFinal !== null ? expectedValue(pFinal, odds) : null;
  // ¿DraftKings ya puso momios? (al principio a veces solo publica la línea)
  const hasOdds = Boolean(prop.book && (prop.book.over !== undefined || prop.book.alts.length));
  const bookPick = hasOdds ? bestBookPick(values, prop.kind, prop.book!, prop.minCv, mult) : null;
  const pick = hasOdds ? null : modelLines(values, prop.kind, prop.minCv, mult);
  // Promedio de local y de visita (solo para córners)
  const venueAvg = (home: boolean) => {
    const v = all.filter((g) => g.home === home).map((g) => g.value);
    return v.length ? mean(v).toFixed(1) : "—";
  };
  const choose = (l: number, s: "over" | "under") => {
    setLine(l);
    setSide(s);
  };

  // Escala de las barras: el valor más alto o 1.5× la línea.
  const max = Math.max(...all.map((g) => g.value), line * 1.5, 1);
  const step = prop.step ?? (prop.kind === "count" ? 1 : 5);
  const shown = [...games].reverse(); // de más viejo (izquierda) a más reciente (derecha)

  return (
    <div className="rounded-lg border border-line bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm font-semibold">{prop.label}</div>
        <div className="text-right text-xs text-muted">
          {yesno ? `${Math.round(mean(values) * 100)}% de las veces` : `Prom. ${mean(values).toFixed(1)}`}
          {prop.venue && (
            <div title={`El modelo le da el doble de peso a sus partidos de ${isHome ? "local" : "visita"}, porque hoy juega así`}>
              Local {venueAvg(true)} · Visita {venueAvg(false)}
            </div>
          )}
        </div>
      </div>

      {/* Con momios de DraftKings: la mejor apuesta real según el modelo */}
      {prop.book && (
        <div className="mt-2 rounded bg-card2 px-2 py-1 text-xs">
          <div className="text-muted">
            💵 DraftKings:{" "}
            {prop.book.line !== undefined && prop.book.over !== undefined && prop.book.under !== undefined
              ? `${prop.book.line} (Over ${fmtOdds(prop.book.over)} / Under ${fmtOdds(prop.book.under)})`
              : prop.book.alts.length
                ? `${yesno || prop.book.alts[0].line === 0.5 ? "Sí" : `Over ${prop.book.alts[0].line}`} ${fmtOdds(prop.book.alts[0].odds)}`
                : `línea ${prop.book.line} (sin momio todavía)`}
          </div>
          {hasOdds && <div
            className="mt-1 flex flex-wrap items-center gap-1"
            title="Entre todas las opciones de DraftKings (línea principal y líneas alternativas), las que el modelo ve con 55 % o más, y de esas la que mejor paga. 💰 = EV de 5 % o más sin alejarse mucho de la casa."
          >
            <span className="font-semibold">🎯 Pick:</span>
            {bookPick ? (
              <button
                type="button"
                onClick={() => {
                  choose(bookPick.line, bookPick.side);
                  setOddsText("");
                }}
                className={`rounded border px-1.5 ${bookPick.ev > 0 ? "border-brand/60 text-brand hover:bg-brand/10" : "border-line text-muted hover:bg-card"}`}
              >
                {yesno || (bookPick.line === 0.5 && bookPick.side === "over") ? "Sí" : bookPick.side === "over" ? `Over ${bookPick.line}` : `Under ${bookPick.line}`}{" "}
                {fmtOdds(bookPick.odds)} · {bookPick.prob}% · EV {bookPick.ev > 0 ? "+" : ""}
                {Math.round(bookPick.ev * 100)}% {bookPick.value && "💰"}
              </button>
            ) : (
              <span className="text-muted">ninguna opción llega a 55 %</span>
            )}
          </div>}
        </div>
      )}

      {/* Pick del modelo sin momios: línea justa y las líneas donde ya hay ventaja clara (≥ 65 %) */}
      {pick && (
        <div
          className="mt-2 flex flex-wrap items-center gap-1 rounded bg-card2 px-2 py-1 text-xs"
          title="Línea justa = donde el modelo ve 50/50. Si tu casa pone la línea en el número de Over o más abajo, el modelo va Over; si la pone en el de Under o más arriba, va Under. En medio no hay ventaja clara. Toca un botón para mover la línea ahí."
        >
          <span className="font-semibold">🎯 Modelo:</span>
          {yesno ? (
            <button type="button" onClick={() => choose(0.5, pick.yes! >= 50 ? "over" : "under")} className="rounded border border-line px-1.5 hover:bg-card">
              {pick.yes! >= 50 ? `Sí ${pick.yes}%` : `No ${100 - pick.yes!}%`}
            </button>
          ) : (
            <>
              <span className="text-muted">justa {pick.fair}</span>
              {pick.over && (
                <button type="button" onClick={() => choose(pick.over!.line, "over")} className="rounded border border-brand/60 px-1.5 text-brand hover:bg-brand/10">
                  Over {pick.over.line} · {pick.over.prob}%
                </button>
              )}
              {pick.under && (
                <button type="button" onClick={() => choose(pick.under!.line, "under")} className="rounded border border-danger/60 px-1.5 text-danger hover:bg-danger/10">
                  Under {pick.under.line} · {pick.under.prob}%
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Filtros */}
      <div className="mt-2 flex flex-wrap gap-1 text-xs">
        {(
          [
            ["todos", "Todos"],
            ["local", "Local"],
            ["visita", "Visita"],
            ["rival", `vs ${rival}`],
          ] as const
        ).map(([f, label]) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`rounded-full border px-2 py-0.5 ${filter === f ? "border-brand bg-brand/15 text-brand" : "border-line text-muted hover:bg-card2"} ${f === (isHome ? "local" : "visita") ? "font-semibold" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Barras */}
      {shown.length === 0 ? (
        <p className="mt-3 text-xs text-muted">Sin partidos con este filtro.</p>
      ) : (
        <div className="relative mt-3 flex h-28 items-end gap-1">
          {!yesno && <div
            className="pointer-events-none absolute right-0 left-0 border-t border-dashed border-text/60"
            style={{ bottom: `${(line / max) * 100}%` }}
          />}
          {shown.map((g) => (
            <div key={g.eventId} className="flex h-full flex-1 flex-col items-center justify-end" title={`${g.home ? "vs" : "@"} ${g.opp} · ${g.date.slice(0, 10)}`}>
              <span className="text-[10px] tabular-nums text-muted">{yesno ? (g.value ? "Sí" : "No") : g.value}</span>
              <div
                className={`w-full rounded-t ${g.value > line ? "bg-brand" : "bg-danger/80"}`}
                style={{ height: `${yesno ? (g.value ? 100 : 15) : Math.max((g.value / max) * 100, 2)}%` }}
              />
              <span className="mt-0.5 truncate text-[9px] text-muted">{g.opp}</span>
            </div>
          ))}
        </div>
      )}

      {/* Línea */}
      {!yesno && (
      <div className="mt-3 flex items-center gap-2 text-xs">
        <button type="button" className="rounded border border-line px-2" onClick={() => setLine((l) => Math.max(0.5, l - step))}>
          −
        </button>
        <input
          type="range"
          min={0.5}
          max={Math.ceil(max) + 0.5}
          step={0.5}
          value={line}
          onChange={(e) => setLine(Number(e.target.value))}
          className="flex-1 accent-[var(--green)]"
        />
        <button type="button" className="rounded border border-line px-2" onClick={() => setLine((l) => l + step)}>
          +
        </button>
        <span className="w-12 text-right font-bold tabular-nums">{line}</span>
      </div>
      )}

      {/* Resultado */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span>
          {yesno ? "Sí" : "Over"}: <b className="tabular-nums">{overs}/{values.length}</b>
          {pOver !== null && (
            <>
              {" "}· estimado <b className="tabular-nums">{Math.round(pOver * 100)}%</b>
            </>
          )}
        </span>
        <span className="flex items-center gap-1">
          <select
            value={side}
            onChange={(e) => setSide(e.target.value as "over" | "under")}
            className="rounded border border-line bg-card2 px-1 py-0.5"
          >
            <option value="over">{yesno ? "Sí" : "Over"}</option>
            <option value="under">{yesno ? "No" : "Under"}</option>
          </select>
          <input
            value={oddsText}
            onChange={(e) => setOddsText(e.target.value)}
            placeholder={autoOdds !== undefined ? fmtOdds(autoOdds) : "Cuota"}
            inputMode="decimal"
            className="w-16 rounded border border-line bg-card2 px-1 py-0.5"
          />
        </span>
      </div>
      {ev !== null && (
        <div className={`mt-1 text-xs font-semibold ${ev > 0 ? "text-brand" : "text-danger"}`}>
          EV {ev > 0 ? "+" : ""}
          {Math.round(ev * 100)}% {ev > 0.12 ? "· ⚠️ revisar (demasiado bueno)" : ev > 0.05 ? "· 💰 hay valor" : ev > 0 ? "· valor chico" : "· sin valor"}
        </div>
      )}
    </div>
  );
}
