import { NextResponse, type NextRequest } from "next/server";
import { decrypt, SESSION_COOKIE } from "@/lib/session";

// El "portero": corre antes de cada página.
// - Sin sesión válida → te manda a /login.
// - Con sesión y estás en /login → te manda al inicio.
// Las páginas privadas TAMBIÉN verifican la sesión (doble candado).
export default async function proxy(req: NextRequest) {
  const isLogin = req.nextUrl.pathname === "/login";
  const session = await decrypt(req.cookies.get(SESSION_COOKIE)?.value);

  if (!session && !isLogin) {
    return NextResponse.redirect(new URL("/login", req.nextUrl));
  }
  if (session && isLogin) {
    return NextResponse.redirect(new URL("/", req.nextUrl));
  }
  return NextResponse.next();
}

// No revisamos archivos internos de Next.js, el ícono, ni el cron diario
// (/api/cron se protege solo, con la clave CRON_SECRET).
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/cron).*)"],
};
