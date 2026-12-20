"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// Forma: los últimos 5 partidos en circulitos (verde gana, rojo pierde, gris empate).
// Al pasar el mouse (compu) o tocar un circulito (celular) sale un globito con
// rival, marcador, fecha y competencia.
//
// El globito se dibuja "afuera" de la tabla (portal al <body>, posición fija):
// así nunca lo corta una tarjeta ni queda detrás de otra. Tiene fondo sólido,
// borde y sombra, y se acomoda para no salirse de la pantalla del celular.

export type FormDot = { color: string; text: string };

const GAP = 6; // px entre el circulito y el globito
const EDGE = 8; // px mínimos contra la orilla de la pantalla

export function FormDots({ dots }: { dots: FormDot[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const [pinned, setPinned] = useState(false); // abierto con un toque (no con el mouse)
  const btns = useRef<(HTMLButtonElement | null)[]>([]);
  const tip = useRef<HTMLDivElement | null>(null);

  const close = () => {
    setOpen(null);
    setPinned(false);
  };

  // Pone el globito arriba del circulito (o abajo si no cabe) sin salirse de la
  // pantalla. Corre antes de que se pinte, así no "brinca".
  useLayoutEffect(() => {
    if (open === null) return;
    const b = btns.current[open];
    const t = tip.current;
    if (!b || !t) return;
    const r = b.getBoundingClientRect();
    const w = t.offsetWidth;
    const h = t.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const left = Math.min(Math.max(r.left + r.width / 2 - w / 2, EDGE), vw - w - EDGE);
    const top = r.top - GAP - h < EDGE ? r.bottom + GAP : r.top - GAP - h;
    t.style.left = `${left}px`;
    t.style.top = `${top}px`;
    t.style.visibility = "visible";
  }, [open]);

  // Se cierra al hacer scroll, cambiar el tamaño, tocar afuera o con Esc.
  useEffect(() => {
    if (open === null) return;
    const onDown = (e: PointerEvent) => {
      if (!btns.current.some((b) => b?.contains(e.target as Node))) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!dots.length) return null;
  return (
    <span className="ml-0.5 flex shrink-0 items-center gap-[3px]" aria-label="Últimos 5 partidos">
      {dots.map((d, i) => (
        <button
          key={i}
          ref={(el) => {
            btns.current[i] = el;
          }}
          type="button"
          className="relative flex h-3.5 w-2.5 items-center justify-center"
          aria-label={d.text}
          aria-expanded={open === i}
          onMouseEnter={() => !pinned && setOpen(i)}
          onMouseLeave={() => !pinned && close()}
          onClick={() => {
            if (open === i && pinned) return close();
            setOpen(i);
            setPinned(true);
          }}
        >
          <span className={`block h-2 w-2 rounded-full ${d.color}`} />
        </button>
      ))}
      {open !== null &&
        createPortal(
          <div
            ref={tip}
            role="tooltip"
            className="pointer-events-none fixed z-[1000] max-w-[min(18rem,calc(100vw-16px))] rounded-lg border border-white/20 bg-[#181818] px-2.5 py-1.5 text-[11px] leading-snug font-medium text-text shadow-[0_8px_24px_rgba(0,0,0,0.6)]"
            // Nace invisible en la esquina para medirlo; el efecto de arriba lo acomoda.
            style={{ left: 0, top: 0, visibility: "hidden" }}
          >
            {dots[open].text}
          </div>,
          document.body,
        )}
    </span>
  );
}
