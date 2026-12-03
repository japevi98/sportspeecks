"use client";

import { useRef, useState, useTransition } from "react";
import {
  CONTRARY_MIN_EV,
  CONTRARY_MIN_PROB,
  expectedValue,
  fairAmerican,
  parseOdds,
  recommendSpa,
  type SpaSide,
} from "@/lib/spa-math";
import type { SpaMatchInfo } from "@/lib/spa-tracker";
import { saveSpaOddsAction } from "../actions";

// Celda "SPA recomendado" (solo fútbol). Muestra el % de que cada equipo se ponga
// 1 gol arriba en algún momento, su momio justo y una cajita para escribir el
// momio del SPA de Playdoit. Con el momio escrito calcula al instante si vale y
// si conviene el SPA del no favorito (regla: % ≥ 40 y ganancia esperada ≥ 5 %).
// Se guarda solo al salir de la cajita (o con Enter).

const fmt = (o: number) => (o > 0 ? `+${o}` : `${o}`);

export function SpaBox({
  info,
  initial,
  canSave,
  started,
  observe = false,
  calibrating = false,
}: {
  info: SpaMatchInfo;
  initial: { home: number | null; away: number | null };
  canSave: boolean;
  /** true si el partido ya empezó (ya no se puede cambiar el momio) */
  started: boolean;
  /** Liga en modo observación: muestra los %, pero no recomienda */
  observe?: boolean;
  /** SPA de liga nueva que todavía no pasa la prueba con temporadas pasadas */
  calibrating?: boolean;
}) {
  const [text, setText] = useState({ home: initial.home != null ? fmt(initial.home) : "", away: initial.away != null ? fmt(initial.away) : "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Lo último que quedó guardado (para no guardar dos veces lo mismo)
  const saved = useRef({ ...initial });

  const odds = { home: parseOdds(text.home), away: parseOdds(text.away) };
  const probs = { home: info.probs.home, away: info.probs.away };
  const rec = recommendSpa(probs, odds);
  const name = (s: SpaSide) => (s === "home" ? info.home : info.away);

  const save = (side: SpaSide) => {
    if (!canSave || started) return;
    const before = saved.current[side];
    const now = odds[side];
    if (now === before || (text[side].trim() && now === null)) {
      if (text[side].trim() && now === null) setMsg("Momio no válido (ej. -250, +200 o 1.40)");
      return;
    }
    start(async () => {
      const r = await saveSpaOddsAction(info, side, text[side]);
      setMsg(r.ok ? "Guardado ✓" : r.error);
      if (r.ok) saved.current[side] = r.odds;
    });
  };

  const verdict =
    rec.ev === undefined
      ? null
      : rec.ev >= CONTRARY_MIN_EV
        ? { t: "🟢 vale", c: "text-brand" }
        : rec.ev >= 0
          ? { t: "🟡 justo", c: "text-warn" }
          : { t: "🔴 caro", c: "text-danger" };

  return (
    <div className="space-y-1.5 text-xs" title="SPA: se cobra si ese equipo se pone 1 gol arriba en cualquier momento, aunque luego se lo empaten.">
      {/* Lo recomendado (en observación: nada) */}
      {observe ? (
        <div className="text-muted">👀 En observación: solo registra, todavía no recomienda.</div>
      ) : calibrating ? (
        <div className="text-muted" title="Se recomienda cuando la prueba con temporadas pasadas (en Aciertos) tenga 100+ partidos y quede a ±3 puntos">
          👀 SPA en calibración: se ve el %, todavía no se recomienda.
        </div>
      ) : (
      <div>
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="font-semibold text-text">{name(rec.side)}</span>
          <span className="rounded-md bg-warn px-1.5 py-0.5 font-bold text-black tabular-nums">{rec.prob}%</span>
        </div>
        <div className="mt-0.5 text-muted">
          {rec.kind === "contrario" ? (
            <span className="font-semibold text-brand">🔁 SPA contrario con valor</span>
          ) : (
            <span>Favorito</span>
          )}
          {" · justo "}
          {fmt(fairAmerican(rec.prob))}
          {rec.odds !== undefined && (
            <>
              {" · Playdoit "}
              {fmt(rec.odds)} <span className={verdict?.c}>{verdict?.t}</span>
              {rec.ev !== undefined && ` (EV ${rec.ev > 0 ? "+" : ""}${Math.round(rec.ev * 100)}%)`}
            </>
          )}
        </div>
      </div>
      )}

      {/* Los dos lados con su cajita */}
      <div className="space-y-1 border-t border-line/70 pt-1.5">
        {(["home", "away"] as const).map((s) => {
          const o = odds[s];
          const ev = o !== null ? expectedValue(probs[s], o) : null;
          return (
            <div key={s} className="flex items-center gap-1.5">
              <span className="w-3 text-[10px] font-bold text-muted">{s === "home" ? "L" : "V"}</span>
              <span className="w-8 text-right font-semibold tabular-nums">{probs[s]}%</span>
              <span className="w-12 text-muted tabular-nums" title="Momio justo: con este momio no ganas ni pierdes a la larga">
                {fmt(fairAmerican(probs[s]))}
              </span>
              <input
                aria-label={`Momio SPA de Playdoit para ${name(s)}`}
                placeholder="Playdoit"
                inputMode="text"
                disabled={!canSave || started}
                value={text[s]}
                onChange={(e) => setText((t) => ({ ...t, [s]: e.target.value }))}
                onBlur={() => save(s)}
                onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                className="w-[4.5rem] rounded-md border border-line bg-white/[0.04] px-1.5 py-0.5 tabular-nums outline-none focus:border-warn disabled:opacity-50"
              />
              {ev !== null && (
                <span className={`tabular-nums ${ev >= CONTRARY_MIN_EV ? "text-brand" : ev >= 0 ? "text-warn" : "text-danger"}`}>
                  {ev > 0 ? "+" : ""}
                  {Math.round(ev * 100)}%
                </span>
              )}
            </div>
          );
        })}
      </div>
      {(msg || pending) && <div className="text-[10px] text-muted">{pending ? "Guardando…" : msg}</div>}
      {started && <div className="text-[10px] text-muted">Ya empezó: el momio ya no se puede cambiar.</div>}
      <div className="text-[10px] text-muted/80">
        Contrario solo si su % ≥ {CONTRARY_MIN_PROB} y EV ≥ {Math.round(CONTRARY_MIN_EV * 100)} %.
      </div>
    </div>
  );
}
