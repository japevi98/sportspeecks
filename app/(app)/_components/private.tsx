import type { ReactNode } from "react";
import { verifySession } from "@/lib/session";

// "Segundo portero": aunque proxy.ts ya revisa la cookie, cada página privada
// vuelve a verificar la sesión antes de mostrar datos. Como lee la cookie,
// siempre debe ir dentro de <Suspense> (lo exige Cache Components).
export async function Private({ children }: { children: ReactNode }) {
  await verifySession();
  return <>{children}</>;
}

/** Lo que se ve una fracción de segundo mientras se verifica la sesión. */
export function LoadingTable() {
  return <div className="h-40 animate-pulse rounded-lg border border-line bg-card" />;
}
