"use client";

import { useState, type ReactNode } from "react";
import { Sidebar } from "./sidebar";

// El "esqueleto" de la parte privada: encabezado arriba, sidebar a la izquierda
// y el contenido de cada página a la derecha.
// Es un componente de cliente ("use client") porque recuerda dos cosas que
// cambian con tus clics: si el sidebar está colapsado (computadora) y si el
// menú está abierto (celular).
export function AppShell({ userMenu, logos, children }: { userMenu: ReactNode; logos: Record<string, string>; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex shrink-0 items-center justify-between gap-2 glass relative z-40 border-b border-line px-3 py-2.5 md:px-4">
        <div className="flex items-center gap-2">
          {/* Botón ☰: solo se ve en celular */}
          <button
            type="button"
            onClick={() => setMobileOpen((o) => !o)}
            aria-label={mobileOpen ? "Cerrar menú" : "Abrir menú"}
            aria-expanded={mobileOpen}
            className="rounded-lg p-1.5 text-lg leading-none hover:bg-card2 md:hidden"
          >
            {mobileOpen ? "✕" : "☰"}
          </button>
          <span className="text-xl">⚡</span>
          <span className="font-extrabold">
            Sports <span className="text-brand">Peecks</span>
          </span>
          <span className="hidden rounded-md bg-card2 px-1.5 py-0.5 text-[10px] font-semibold text-muted sm:inline">
            v0.3
          </span>
        </div>
        {userMenu}
      </header>

      <div className="relative flex min-h-0 flex-1">
        {/* Fondo oscuro detrás del menú en celular; al tocarlo se cierra */}
        {mobileOpen && (
          <div
            className="absolute inset-0 z-20 bg-black/50 backdrop-blur-sm md:hidden"
            onClick={() => setMobileOpen(false)}
            aria-hidden
          />
        )}

        <aside
          className={[
            "glass z-30 flex shrink-0 flex-col border-r border-line transition-all duration-200",
            // Celular: panel que se desliza encima del contenido
            "absolute inset-y-0 left-0 w-64",
            mobileOpen ? "translate-x-0" : "-translate-x-full",
            // Computadora: siempre visible, ancho según si está colapsado
            "md:static md:translate-x-0",
            collapsed ? "md:w-16" : "md:w-64",
          ].join(" ")}
        >
          <Sidebar collapsed={collapsed} logos={logos} onNavigate={() => setMobileOpen(false)} />

          {/* Botón para colapsar: solo en computadora */}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="hidden items-center gap-2 border-t border-line px-4 py-3 text-sm text-muted hover:bg-card2 hover:text-text md:flex"
            aria-label={collapsed ? "Expandir menú" : "Colapsar menú"}
          >
            <span className="text-base">{collapsed ? "»" : "«"}</span>
            {!collapsed && <span>Colapsar</span>}
          </button>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
