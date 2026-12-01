"use server";

import { revalidatePath } from "next/cache";
import { setNhlEnabled } from "@/lib/patch";
import { verifySession } from "@/lib/session";

/** Botón de Inicio: meter (o sacar) la NHL del parlay del día. */
export async function toggleNhl(formData: FormData) {
  await verifySession();
  await setNhlEnabled(formData.get("on") === "1");
  revalidatePath("/");
}
