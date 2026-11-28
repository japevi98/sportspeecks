import { Suspense } from "react";
import { verifySession } from "@/lib/session";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <Suspense fallback={<p className="text-muted">Cargando…</p>}>
        <Welcome />
      </Suspense>
    </main>
  );
}

async function Welcome() {
  const session = await verifySession();
  return (
    <>
      <h1 className="text-2xl font-extrabold">Hola, {session.user} 👋</h1>
      <p className="text-muted">
        Login funcionando. Aquí irá la tabla de picks (siguiente paso).
      </p>
    </>
  );
}
