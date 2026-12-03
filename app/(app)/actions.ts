"use server";

import { revalidatePath } from "next/cache";
import { setNhlEnabled, setObserveOn } from "@/lib/patch";
import { verifySession } from "@/lib/session";
import { saveSpaOdds, type SpaMatchInfo } from "@/lib/spa-tracker";
import { parseOdds, type SpaSide } from "@/lib/spa-math";

/** Botón de Inicio: meter (o sacar) la NHL del parlay del día. */
export async function toggleNhl(formData: FormData) {
  await verifySession();
  await setNhlEnabled(formData.get("on") === "1");
  revalidatePath("/");
}

/** Botón de Inicio: sacar (o regresar) una liga del modo observación. */
export async function toggleObserve(formData: FormData) {
  await verifySession();
  await setObserveOn(String(formData.get("league")), formData.get("on") === "1");
  revalidatePath("/");
}

/**
 * Cajita del SPA: guarda el momio de Playdoit que escribiste (texto vacío = borrarlo).
 * Regresa el momio leído, o un error en palabras.
 */
export async function saveSpaOddsAction(info: SpaMatchInfo, side: SpaSide, text: string) {
  await verifySession();
  const odds = parseOdds(text);
  if (text.trim() && odds === null) return { ok: false as const, error: "Momio no válido (ej. -250, +200 o 1.40)" };
  try {
    const ok = await saveSpaOdds(info, side, odds);
    return ok ? { ok: true as const, odds } : { ok: false as const, error: "El partido ya empezó" };
  } catch (err) {
    console.error("[spa] guardar momio:", err);
    return { ok: false as const, error: "No se pudo guardar" };
  }
}
