import { Suspense } from "react";
import { verifySession } from "@/lib/session";
import { logout } from "@/app/login/actions";

// Todo lo que esté dentro de app/(app)/ es privado.
// El encabezado se muestra al instante; la parte que lee la sesión (tu
// usuario y el botón Salir) llega un instante después dentro de <Suspense>.
export default function PrivateLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="flex items-center justify-between border-b border-line bg-card px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-xl">⚡</span>
          <span className="font-extrabold">
            Sports <span className="text-brand">Peecks</span>
          </span>
          <span className="rounded-md bg-card2 px-1.5 py-0.5 text-[10px] font-semibold text-muted">
            v0.3
          </span>
        </div>
        <Suspense fallback={null}>
          <UserMenu />
        </Suspense>
      </header>
      {children}
    </div>
  );
}

async function UserMenu() {
  const session = await verifySession();
  return (
    <form action={logout} className="flex items-center gap-3">
      <span className="text-sm text-muted">{session.user}</span>
      <button
        type="submit"
        className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-card2"
      >
        Salir
      </button>
    </form>
  );
}
