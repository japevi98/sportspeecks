"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { SPORTS } from "@/lib/leagues";
import { LeagueLogoImg } from "./league-logo-img";

type Props = {
  /** true = modo angosto (solo íconos), en computadora */
  collapsed: boolean;
  /** Logo oficial de cada liga (de ESPN), por id */
  logos: Record<string, string>;
  /** Se llama al tocar un enlace, para cerrar el menú en celular */
  onNavigate: () => void;
};

export function Sidebar({ collapsed, logos, onNavigate }: Props) {
  const pathname = usePathname();
  // Qué deportes están desplegados (por defecto, todos abiertos).
  const [closed, setClosed] = useState<Record<string, boolean>>({});

  // En celular el menú siempre se ve completo; el modo angosto es solo para md+.
  const label = collapsed ? "md:hidden" : "";

  return (
    <nav className="flex-1 overflow-y-auto px-2 py-3 text-sm">
      <NavLink href="/" icon="🏠" active={pathname === "/"} labelClass={label} onClick={onNavigate}>
        Inicio
      </NavLink>
      <NavLink href="/proximos" icon="📋" active={pathname === "/proximos"} labelClass={label} onClick={onNavigate}>
        Próximos 3 días
      </NavLink>
      <NavLink href="/props" icon="🎯" active={pathname === "/props"} labelClass={label} onClick={onNavigate}>
        Props del día
      </NavLink>

      <SectionTitle collapsed={collapsed}>Deportes</SectionTitle>
      {SPORTS.map((sport) => {
        const isOpen = !closed[sport.id];
        return (
          <div key={sport.id} className="mb-1">
            <button
              type="button"
              onClick={() => setClosed((c) => ({ ...c, [sport.id]: isOpen }))}
              title={sport.name}
              className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 font-semibold text-muted hover:bg-card2 hover:text-text ${collapsed ? "md:justify-center" : ""}`}
            >
              <span className="text-base">{sport.emoji}</span>
              <span className={`flex-1 text-left ${label}`}>{sport.name}</span>
              <span className={`text-xs transition-transform ${isOpen ? "rotate-90" : ""} ${label}`}>›</span>
            </button>

            {isOpen && (
              <div className={collapsed ? "md:pl-0" : "pl-3"}>
                {sport.leagues.map((league) => {
                  const href = `/liga/${league.id}`;
                  return (
                    <NavLink
                      key={league.id}
                      href={href}
                      icon={<LeagueLogoImg src={logos[league.id]} name={league.name} />}
                      active={pathname === href}
                      labelClass={label}
                      onClick={onNavigate}
                      title={league.name}
                    >
                      {league.name}
                    </NavLink>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      <SectionTitle collapsed={collapsed}>Herramientas</SectionTitle>
      <NavLink href="/mundial" icon="🏆" active={pathname === "/mundial"} labelClass={label} onClick={onNavigate}>
        Mundial 2026
      </NavLink>
      <NavLink href="/aciertos" icon="🎯" active={pathname === "/aciertos"} labelClass={label} onClick={onNavigate}>
        Aciertos del modelo
      </NavLink>
      <NavLink href="/aciertos/aprende" icon="🧠" active={pathname === "/aciertos/aprende"} labelClass={label} onClick={onNavigate}>
        ¿El modelo aprende?
      </NavLink>
      <NavLink href="/tracker" icon="📒" active={pathname === "/tracker"} labelClass={label} onClick={onNavigate}>
        Tracker de apuestas
      </NavLink>
    </nav>
  );
}

function SectionTitle({ collapsed, children }: { collapsed: boolean; children: string }) {
  return (
    <div className="mt-4 mb-1 px-2 text-[11px] font-bold tracking-wider text-muted uppercase">
      <span className={collapsed ? "md:hidden" : ""}>{children}</span>
      {collapsed && <hr className="hidden border-line md:block" />}
    </div>
  );
}

function NavLink(props: {
  href: string;
  icon: ReactNode;
  active: boolean;
  labelClass: string;
  onClick: () => void;
  title?: string;
  children: string;
}) {
  const { href, icon, active, labelClass, onClick, title, children } = props;
  return (
    <Link
      href={href}
      onClick={onClick}
      title={title ?? children}
      aria-current={active ? "page" : undefined}
      className={[
        "flex items-center gap-2 rounded-lg px-2 py-1.5",
        labelClass ? "md:justify-center" : "",
        active ? "bg-brand/15 font-semibold text-brand" : "text-text hover:bg-card2",
      ].join(" ")}
    >
      <span className="flex w-5 shrink-0 justify-center text-base">{icon}</span>
      <span className={`flex-1 truncate ${labelClass}`}>{children}</span>
    </Link>
  );
}
