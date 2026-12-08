"use client";

import { useActionState, useState } from "react";
import { addManualPick, type ManualFormState } from "./actions";
import type { MatchOption } from "./bet-form";

// Botón + formulario para registrar un pick propio (plan v0.5, punto 5):
// partido, mercado, pick, momio y razón. No lleva dinero: sirve para medir
// tu % de aciertos contra el del modelo.

const MARKETS = [
  { id: "ml", label: "Ganador (ML)" },
  { id: "spread", label: "Hándicap" },
  { id: "total", label: "Total (O/U)" },
  { id: "prop", label: "Prop" },
  { id: "otro", label: "Otro" },
] as const;

const SPORTS = [
  { id: "soccer", label: "⚽ Fútbol" },
  { id: "basketball", label: "🏀 NBA" },
  { id: "hockey", label: "🏒 NHL" },
  { id: "american", label: "🏈 NFL" },
];

export function ManualPickForm({ matches }: { matches: MatchOption[] }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<ManualFormState, FormData>(addManualPick, undefined);
  const [matchKey, setMatchKey] = useState("");
  const [market, setMarket] = useState<(typeof MARKETS)[number]["id"]>("ml");
  const [side, setSide] = useState("");
  const manual = matchKey === "manual";
  const m = matches.find((x) => x.key === matchKey);
  const home = m?.home ?? "Local", away = m?.away ?? "Visita";
  const noDraw = m ? m.dp === 0 : false;

  const byLeague = new Map<string, MatchOption[]>();
  for (const x of matches) byLeague.set(x.league, [...(byLeague.get(x.league) ?? []), x]);

  const sides =
    market === "total"
      ? [
          ["over", "Más (Over)"],
          ["under", "Menos (Under)"],
        ]
      : market === "ml"
        ? [["home", home], ...(noDraw ? [] : [["draw", "Empate"]]), ["away", away]]
        : market === "spread"
          ? [
              ["home", home],
              ["away", away],
            ]
          : [];

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="rounded-lg border border-pick/60 bg-pick/10 px-4 py-2 text-sm font-bold text-pick hover:bg-pick/20">
        ✍️ Registrar pick propio
      </button>
    );

  return (
    <form action={action} className="rounded-xl border border-pick/50 bg-card p-4 md:p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-bold text-pick">✍️ Pick propio</h2>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-muted hover:text-text">
          cerrar ✕
        </button>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Partido">
          <select name="match" value={matchKey} onChange={(e) => setMatchKey(e.target.value)} required className={input}>
            <option value="">Elige un partido…</option>
            {[...byLeague.entries()].map(([league, list]) => (
              <optgroup key={league} label={league}>
                {list.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </optgroup>
            ))}
            <option value="manual">✏️ Otro partido (escribirlo a mano)</option>
          </select>
        </Field>

        {manual && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Partido">
              <input name="manualMatch" placeholder="Ej. Toluca vs Pumas" className={input} />
            </Field>
            <Field label="Deporte">
              <select name="sport" className={input} defaultValue="">
                <option value="">Elige…</option>
                {SPORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}

        <Field label="Mercado">
          <div className="flex flex-wrap gap-1">
            {MARKETS.map((x) => (
              <label key={x.id} className={`cursor-pointer rounded-full border px-3 py-1 text-xs ${market === x.id ? "border-pick bg-pick/15 font-semibold text-pick" : "border-line text-muted"}`}>
                <input
                  type="radio"
                  name="market"
                  value={x.id}
                  checked={market === x.id}
                  onChange={() => {
                    setMarket(x.id);
                    setSide("");
                  }}
                  className="sr-only"
                />
                {x.label}
              </label>
            ))}
          </div>
        </Field>

        {sides.length > 0 ? (
          <div className={`grid gap-2 ${market === "ml" ? "grid-cols-1" : "grid-cols-[1fr_6rem]"}`}>
            <Field label="Tu pick">
              <div className="flex flex-wrap gap-1">
                {sides.map(([id, label]) => (
                  <label key={id} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs ${side === id ? "border-pick bg-pick/15 font-semibold text-pick" : "border-line"}`}>
                    <input type="radio" name="side" value={id} checked={side === id} onChange={() => setSide(id)} className="sr-only" />
                    {label}
                  </label>
                ))}
              </div>
            </Field>
            {market !== "ml" && (
              <Field label="Línea">
                <input name="line" inputMode="decimal" placeholder={market === "total" ? "2.5" : "-1.5"} className={input} />
              </Field>
            )}
          </div>
        ) : (
          <Field label="Tu pick">
            <input name="pick" maxLength={120} placeholder="Ej. LeBron más de 25.5 puntos" className={input} />
          </Field>
        )}

        <Field label="Momio">
          <input name="odds" required placeholder="1.85 / -150 / +200" className={input} />
        </Field>
        <Field label="Razón (corta)">
          <input name="reason" maxLength={200} placeholder="Ej. el rival viene de jugar Champions" className={input} />
        </Field>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <button type="submit" disabled={pending} className="rounded-lg bg-pick px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
          {pending ? "Guardando…" : "Guardar pick"}
        </button>
        <p aria-live="polite" className={`text-sm ${state?.error ? "text-danger" : "text-brand"}`}>
          {state?.error ?? (state?.ok ? "✓ Pick guardado" : "")}
        </p>
      </div>
      {(market === "prop" || market === "otro" || manual) && (
        <p className="mt-2 text-xs text-muted">Este pick lo calificas tú con ✓ / ✗ cuando termine (no se puede revisar solo).</p>
      )}
    </form>
  );
}

const input = "w-full rounded-lg border border-line bg-card2 px-3 py-2 text-sm outline-none focus:border-pick";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
      {label}
      {children}
    </label>
  );
}
