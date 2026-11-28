"use client";

import { useActionState, useState } from "react";
import {
  expectedValue,
  impliedProbability,
  KELLY_FRACTION,
  kellyFraction,
  parseOdds,
  toAmerican,
} from "@/lib/odds";
import { addBet, type BetFormState } from "./actions";

// Calculadora + formulario para registrar una apuesta.
// Es un componente de cliente para que los números (EV, Kelly) se
// actualicen mientras escribes, sin recargar la página.

export type MatchOption = {
  key: string; // "pl|401879234"
  league: string;
  label: string; // "Leeds vs Coventry · sáb 28 nov, 09:00"
  home: string;
  away: string;
  hp: number;
  dp: number;
  ap: number;
  alerts: string[];
};

const SELECTIONS = [
  { id: "Local", label: "Local" },
  { id: "Empate", label: "Empate" },
  { id: "Visitante", label: "Visitante" },
] as const;

export function BetForm({ matches, bankroll }: { matches: MatchOption[]; bankroll: number }) {
  const [state, action, pending] = useActionState<BetFormState, FormData>(addBet, undefined);
  const [matchKey, setMatchKey] = useState("");
  const [selection, setSelection] = useState<"Local" | "Empate" | "Visitante">("Local");
  const [oddsText, setOddsText] = useState("");
  const [manualProb, setManualProb] = useState("");
  const [stakeText, setStakeText] = useState("");

  const manual = matchKey === "manual";
  const m = matches.find((x) => x.key === matchKey);
  const odds = parseOdds(oddsText);

  // Probabilidad del modelo para la selección elegida (o la que escribas a mano).
  const prob = m
    ? (selection === "Local" ? m.hp : selection === "Empate" ? m.dp : m.ap) / 100
    : manual && manualProb
      ? Number(manualProb.replace(",", ".")) / 100
      : null;
  const validProb = prob !== null && prob > 0 && prob < 1 ? prob : null;

  const ev = odds && validProb ? expectedValue(validProb, odds) : null;
  const kelly = odds && validProb ? kellyFraction(validProb, odds) : null;
  const suggested = kelly !== null ? Math.round(bankroll * kelly * KELLY_FRACTION) : null;

  // Agrupamos partidos por liga para el selector.
  const byLeague = new Map<string, MatchOption[]>();
  for (const x of matches) byLeague.set(x.league, [...(byLeague.get(x.league) ?? []), x]);

  return (
    <form action={action} className="rounded-xl border border-line bg-card p-4 md:p-5">
      <h2 className="mb-4 text-base font-bold">➕ Nueva apuesta / calculadora</h2>

      <div className="grid gap-4 md:grid-cols-2">
        {/* ── Columna izquierda: datos ── */}
        <div className="flex flex-col gap-3">
          <Field label="Partido">
            <select
              name="match"
              value={matchKey}
              onChange={(e) => setMatchKey(e.target.value)}
              required
              className={input}
            >
              <option value="">Elige un partido…</option>
              {[...byLeague.entries()].map(([league, list]) => (
                <optgroup key={league} label={league}>
                  {list.map((x) => (
                    <option key={x.key} value={x.key}>
                      {x.alerts.length ? "⚠️ " : ""}
                      {x.label}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value="manual">✏️ Otro partido (escribirlo a mano)</option>
            </select>
          </Field>

          {manual ? (
            <>
              <Field label="Partido">
                <input name="manualMatch" placeholder="Ej. Toluca vs Pumas" className={input} />
              </Field>
              <Field label="Tu selección">
                <input name="manualSelection" placeholder="Ej. Toluca gana, Más de 2.5…" className={input} />
              </Field>
              <Field label="Tu probabilidad estimada (%) — opcional">
                <input
                  name="manualProb"
                  inputMode="decimal"
                  placeholder="Ej. 55"
                  value={manualProb}
                  onChange={(e) => setManualProb(e.target.value)}
                  className={input}
                />
              </Field>
            </>
          ) : (
            <Field label="Selección">
              <div className="grid grid-cols-3 gap-2">
                {SELECTIONS.map((s) => {
                  const disabled = s.id === "Empate" && m?.dp === 0;
                  const pct = m ? (s.id === "Local" ? m.hp : s.id === "Empate" ? m.dp : m.ap) : null;
                  return (
                    <label
                      key={s.id}
                      className={`cursor-pointer rounded-lg border px-2 py-2 text-center text-sm ${
                        selection === s.id ? "border-brand bg-brand/15 font-semibold text-brand" : "border-line"
                      } ${disabled ? "pointer-events-none opacity-40" : ""}`}
                    >
                      <input
                        type="radio"
                        name="selection"
                        value={s.id}
                        checked={selection === s.id}
                        onChange={() => setSelection(s.id)}
                        className="sr-only"
                      />
                      <div>{s.id === "Local" && m ? m.home : s.id === "Visitante" && m ? m.away : s.label}</div>
                      {pct !== null && !disabled && <div className="text-xs text-muted">modelo {pct}%</div>}
                    </label>
                  );
                })}
              </div>
            </Field>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Cuota de Playdoit">
              <input
                name="odds"
                required
                inputMode="text"
                placeholder="1.85 / -150 / +200"
                value={oddsText}
                onChange={(e) => setOddsText(e.target.value)}
                className={input}
              />
            </Field>
            <Field label="Monto ($)">
              <input
                name="stake"
                required
                inputMode="decimal"
                placeholder={suggested ? String(suggested) : "100"}
                value={stakeText}
                onChange={(e) => setStakeText(e.target.value)}
                className={input}
              />
            </Field>
          </div>
        </div>

        {/* ── Columna derecha: resultado de la calculadora ── */}
        <div className="flex flex-col gap-2 rounded-lg bg-card2 p-3 text-sm">
          {m && m.alerts.length > 0 && (
            <div className="rounded bg-danger/15 p-2 text-xs font-semibold text-danger">
              ⚠️ Este partido tiene alertas: {m.alerts.join(" · ")}. El modelo no las toma en cuenta, así que el EV
              puede ser engañoso.
            </div>
          )}
          <Row label="Cuota decimal / americana" value={odds ? `${odds.toFixed(2)} / ${toAmerican(odds)}` : "—"} />
          <Row label="Probabilidad implícita (casa)" value={odds ? pctText(impliedProbability(odds)) : "—"} />
          <Row label="Probabilidad del modelo" value={validProb ? pctText(validProb) : "—"} />
          <Row
            label="Valor esperado (EV)"
            value={ev === null ? "—" : `${ev >= 0 ? "+" : ""}${(ev * 100).toFixed(1)}%`}
            tone={ev === null ? undefined : ev > 0 ? "good" : "bad"}
          />
          <Row label="Kelly completo" value={kelly === null ? "—" : pctText(kelly)} />
          <Row
            label={`Monto sugerido (¼ Kelly de $${bankroll.toLocaleString("es-MX")})`}
            value={suggested === null ? "—" : suggested > 0 ? `$${suggested.toLocaleString("es-MX")}` : "No apostar"}
            tone={suggested === null ? undefined : suggested > 0 ? "good" : "bad"}
          />
          <p className="mt-1 text-xs text-muted">
            {ev === null
              ? "Elige partido, selección y cuota para ver si la apuesta tiene valor."
              : ev > 0
                ? "✅ Tiene valor: según el modelo, la cuota paga más de lo que debería."
                : "❌ Sin valor: la cuota paga menos de lo que el modelo cree justo."}
          </p>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-lg bg-brand px-4 py-2 text-sm font-bold text-black disabled:opacity-50"
        >
          {pending ? "Guardando…" : "Guardar apuesta"}
        </button>
        <p aria-live="polite" className={`text-sm ${state?.error ? "text-danger" : "text-brand"}`}>
          {state?.error ?? (state?.ok ? "✓ Apuesta guardada" : "")}
        </p>
      </div>
    </form>
  );
}

const input = "w-full rounded-lg border border-line bg-card2 px-3 py-2 text-sm outline-none focus:border-brand";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
      {label}
      {children}
    </label>
  );
}

function Row({ label, value, tone }: { label: string; value: string; tone?: "good" | "bad" }) {
  return (
    <div className="flex justify-between gap-2 border-b border-line py-1">
      <span className="text-muted">{label}</span>
      <span className={`font-bold tabular-nums ${tone === "good" ? "text-brand" : tone === "bad" ? "text-danger" : ""}`}>
        {value}
      </span>
    </div>
  );
}

function pctText(p: number) {
  return `${(p * 100).toFixed(1)}%`;
}
