import type { LegResult, SavedLeg } from "@/lib/tracker";

// Cómo le fue a un pick ya calificado: ✓ ganó, ✗ perdió, ↩ push (se devolvió).
// Lo usan "Aciertos del modelo" y "Resultados recientes" de cada liga.

const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);
const GRADE_ICON: Record<string, string> = { derecha: "🟢", parlay: "🟢", caro: "🟡", no: "🔴" };

/** Un pick guardado con su ✓ / ✗ / ↩ (push). */
export function LegResultCell({ leg }: { leg: SavedLeg | null }) {
  if (!leg) return <span className="text-xs text-muted">—</span>;
  const icon = !leg.isPick ? "🔴" : leg.grade ? GRADE_ICON[leg.grade] ?? "" : "";
  return (
    <div>
      <ResultBadge result={leg.result} muted={!leg.isPick}>
        {`${icon ? icon + " " : ""}${leg.label}${leg.prob !== null ? ` · ${leg.prob}%` : ""}`}
      </ResultBadge>
      {leg.odds !== null && <div className="mt-0.5 text-[11px] text-muted tabular-nums">momio {fmtOdds(leg.odds)}</div>}
    </div>
  );
}

export function ResultBadge({ result, muted = false, children }: { result: LegResult | null; muted?: boolean; children: string }) {
  const r = result ? RESULT[result] : { icon: "…", cls: "border-line text-muted" };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${r.cls} ${muted ? "opacity-70" : ""}`}
    >
      <span>{r.icon}</span>
      {children}
    </span>
  );
}

const RESULT: Record<LegResult, { icon: string; cls: string }> = {
  win: { icon: "✓", cls: "border-brand/60 bg-brand/15 text-brand" },
  lose: { icon: "✗", cls: "border-danger/60 bg-danger/15 text-danger" },
  push: { icon: "↩", cls: "border-line bg-card2 text-muted" },
};
