// "¿Por qué?" de cada pick (plan v0.5.2, punto 5).
//
// Reglas:
//  - Solo plantillas llenadas con datos que ya tenemos (modelo, mercado, capa de
//    contexto, forma, tabla, bajas). Nada de texto inventado.
//  - Los factores de contexto que movieron la probabilidad salen con su dirección
//    (+/− puntos para este lado).
//  - Si el edge solo viene de que el modelo no coincide con el mercado y no hay
//    nada más que lo respalde, se dice: "Edge sin razón clara: revisar".
//  - Máximo 3 razones (las más fuertes primero).
// Funciones puras: se usan en el servidor al dibujar la tabla.

import type { PickLeg } from "./bet-pick";
import type { FormGame } from "./form";
import type { UpcomingMatch } from "./picks";

export type Why = {
  /** 1 a 3 razones cortas */
  lines: string[];
  /** true = hay edge pero ninguna razón lo respalda (solo la diferencia con el mercado) */
  unclear: boolean;
};

export const UNCLEAR = "Edge sin razón clara: revisar";

const wins = (f?: FormGame[]) => (f ?? []).filter((g) => g.r === "W").length;
const losses = (f?: FormGame[]) => (f ?? []).filter((g) => g.r === "L").length;
/** "3-1" → 4 (puntos/goles totales del partido) */
const totalOf = (g: FormGame) => g.score.split("-").map(Number).reduce((s, x) => s + (Number.isFinite(x) ? x : 0), 0);
const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const fmtPts = (x: number) => `${x > 0 ? "+" : "−"}${Math.abs(Math.round(x * 10) / 10)} pts`;
/** "E3" / "(A4)" / "3" → 3 */
const posNum = (p?: string) => {
  const n = Number((p ?? "").replace(/\D/g, ""));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

type Reason = { text: string; strong: boolean; weight: number };

/** Razones de un pick de resultado (ML o hándicap) o de un over/under. */
export function pickWhy(m: UpcomingMatch, leg: PickLeg | undefined): Why | null {
  if (!leg || leg.prob === undefined) return null;
  const reasons: Reason[] = [];
  const hasEdge = (leg.ev ?? 0) > 0;

  if (leg.market === "total" && leg.line !== undefined) {
    const over = /^Más/.test(leg.label);
    if (m.pick?.projTotal !== undefined) {
      const diff = m.pick.projTotal - leg.line;
      reasons.push({
        text: `Total esperado del modelo ${m.pick.projTotal.toFixed(1)} vs línea ${leg.line}`,
        strong: over ? diff >= 2 : diff <= -2,
        weight: Math.abs(diff),
      });
    }
    // Forma: promedio de puntos/goles totales en sus últimos 5 partidos.
    const h = m.homeForm ?? [], a = m.awayForm ?? [];
    if (h.length >= 3 && a.length >= 3) {
      const ah = avg(h.map(totalOf)), aa = avg(a.map(totalOf));
      const sameSide = over ? ah > leg.line && aa > leg.line : ah < leg.line && aa < leg.line;
      reasons.push({
        text: `Últimos 5: los partidos de ${m.home} promedian ${ah.toFixed(1)} en total y los de ${m.away} ${aa.toFixed(1)}`,
        strong: sameSide,
        weight: sameSide ? 3 : 0.5,
      });
    }
  } else if (leg.team) {
    const mine = leg.team, rival = mine === "home" ? "away" : "home";
    const name = (s: "home" | "away") => (s === "home" ? m.home : m.away);
    const sign = mine === "home" ? 1 : -1;

    // 🧭 Capa de contexto: los factores que SÍ movieron la probabilidad, con su dirección.
    for (const it of m.context?.items ?? []) {
      if (!it.pts) continue;
      const pts = it.pts * sign;
      reasons.push({ text: `🧭 ${it.label}: ${it.text} (${fmtPts(pts)} para ${name(mine)})`, strong: pts > 0, weight: Math.abs(pts) + 2 });
    }

    // Bajas: las del rival ayudan; las propias van en contra.
    for (const al of m.alerts) {
      if (al.level !== "alta") continue;
      const helps = al.side === rival;
      reasons.push({ text: `${helps ? "" : "⚠️ "}${name(al.side)}: ${al.text}`, strong: helps, weight: helps ? 4 : 3 });
    }

    // Forma (últimos 5) y tabla. Solo se muestran: no entran al modelo, pero lo respaldan o no.
    const fMine = mine === "home" ? m.homeForm : m.awayForm, fRival = mine === "home" ? m.awayForm : m.homeForm;
    if ((fMine?.length ?? 0) >= 3 && (fRival?.length ?? 0) >= 3) {
      const good = wins(fMine) >= 4 || losses(fRival) >= 4 || wins(fMine) - wins(fRival) >= 3;
      if (good || wins(fRival) - wins(fMine) >= 3)
        reasons.push({
          text: `${name(mine)} ganó ${wins(fMine)} de sus últimos ${fMine!.length}; ${name(rival)} ${wins(fRival)} de ${fRival!.length}`,
          strong: good,
          weight: good ? 2.5 : 1,
        });
    }
    const pm = posNum(mine === "home" ? m.homePos : m.awayPos), pr = posNum(mine === "home" ? m.awayPos : m.homePos);
    if (pm && pr && Math.abs(pm - pr) >= 5)
      reasons.push({ text: `${name(mine)} va ${pm}º en la tabla y ${name(rival)} ${pr}º`, strong: pm < pr, weight: pm < pr ? 2 : 0.8 });

    // Modelo contra mercado: de aquí sale el edge, pero por sí solo no es una razón.
    const model = mine === "home" ? m.model.hp : m.model.ap;
    if (m.market) {
      const mk = mine === "home" ? m.market.hp : m.market.ap;
      reasons.push({ text: `Modelo ${Math.round(model)} % vs ${m.market.source} ${Math.round(mk)} % para ${name(mine)}`, strong: false, weight: 1.5 });
    } else {
      reasons.push({ text: `Modelo: ${Math.round(model)} % para ${name(mine)}`, strong: false, weight: 1 });
    }
  }

  if (!reasons.length) return null;
  const top = reasons.sort((a, b) => Number(b.strong) - Number(a.strong) || b.weight - a.weight).slice(0, 3);
  return { lines: top.map((r) => r.text), unclear: hasEdge && !reasons.some((r) => r.strong) };
}
