import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";

// La sesión es una "pulsera" (un JWT) firmada con SESSION_SECRET y guardada
// en una cookie httpOnly: el navegador la envía, pero JavaScript no puede
// leerla y nadie puede falsificarla sin conocer el secreto.
// Si cambias SESSION_SECRET en Vercel, TODAS las sesiones abiertas se cierran.

export const SESSION_COOKIE = "sp_session";
const SESSION_DAYS = 30;

type SessionPayload = { user: string };

function getKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "Falta SESSION_SECRET (mínimo 32 caracteres) en las variables de entorno.",
    );
  }
  return new TextEncoder().encode(secret);
}

export async function decrypt(token: string | undefined) {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify<SessionPayload>(token, getKey(), {
      algorithms: ["HS256"],
    });
    return typeof payload.user === "string" ? payload : null;
  } catch {
    // Firma inválida, cookie vencida o manipulada → sin sesión.
    return null;
  }
}

export async function createSession(user: string) {
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const token = await new SignJWT({ user })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(getKey());

  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    expires: expiresAt,
    path: "/",
  });
}

export async function deleteSession() {
  (await cookies()).delete(SESSION_COOKIE);
}

/** Úsalo en páginas privadas: si no hay sesión válida, manda a /login. */
export async function verifySession() {
  // Revisar la fecha de vencimiento del JWT usa la hora actual, y Next.js no
  // deja leer la hora mientras "pre-arma" páginas. connection() le dice:
  // "esto solo se calcula cuando llega una visita de verdad".
  await connection();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await decrypt(token);
  if (!session) redirect("/login");
  return session;
}

/** Para server actions: true si la cookie de sesión es válida (sin redirigir). */
export async function isLoggedIn() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return (await decrypt(token)) !== null;
}
