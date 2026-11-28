"use server";

import { createHash, timingSafeEqual } from "node:crypto";
import { redirect } from "next/navigation";
import { createSession, deleteSession } from "@/lib/session";

export type LoginState = { error?: string } | undefined;

// Compara dos textos sin filtrar pistas por el tiempo que tarda la comparación.
function safeEqual(a: string, b: string) {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export async function login(
  _prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const expectedUser = process.env.APP_USER;
  const expectedPass = process.env.APP_PASSWORD;
  if (!expectedUser || !expectedPass || !process.env.SESSION_SECRET) {
    return {
      error:
        "El servidor no tiene configuradas las variables APP_USER, APP_PASSWORD y SESSION_SECRET.",
    };
  }

  const user = String(formData.get("user") ?? "").trim().toLowerCase();
  const pass = String(formData.get("password") ?? "");

  // Se calculan ambos siempre para no revelar cuál de los dos falló.
  const userOk = safeEqual(user, expectedUser.trim().toLowerCase());
  const passOk = safeEqual(pass, expectedPass);

  if (!userOk || !passOk) {
    // Pausa de 1 s: hace muy lento probar contraseñas a lo bruto.
    await new Promise((r) => setTimeout(r, 1000));
    return { error: "Usuario o contraseña incorrectos" };
  }

  await createSession(user);
  redirect("/");
}

export async function logout() {
  await deleteSession();
  redirect("/login");
}
