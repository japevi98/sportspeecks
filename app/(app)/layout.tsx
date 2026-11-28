import { Suspense } from "react";
import { verifySession } from "@/lib/session";
import { logout } from "@/app/login/actions";
import { AppShell } from "./_components/app-shell";

// Todo lo que esté dentro de app/(app)/ es privado.
// AppShell dibuja el encabezado, el sidebar y el área de contenido.
// La parte que lee la sesión (tu usuario y el botón Salir) llega un instante
// después dentro de <Suspense>.
export default function PrivateLayout({ children }: LayoutProps<"/">) {
  return (
    <AppShell
      userMenu={
        <Suspense fallback={null}>
          <UserMenu />
        </Suspense>
      }
    >
      {children}
    </AppShell>
  );
}

async function UserMenu() {
  const session = await verifySession();
  return (
    <form action={logout} className="flex items-center gap-3">
      <span className="hidden text-sm text-muted sm:inline">{session.user}</span>
      <button
        type="submit"
        className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-card2"
      >
        Salir
      </button>
    </form>
  );
}
