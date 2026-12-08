"use client";

import { useSyncExternalStore } from "react";
import { TIME_ZONE } from "@/lib/leagues";

// Letrero "🕒 Datos actualizados a las 01:45 (hace 7 min)".
// La hora sale de cuándo se descargaron los datos de ESPN y de las casas (la caché
// los refresca sola cada ~10 min). El "hace X min" se calcula en tu navegador y se
// actualiza cada minuto, así siempre es correcto aunque la página quede abierta.

const timeFmt = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
const dayFmt = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, day: "numeric", month: "short" });

function ago(ms: number) {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 1) return "hace menos de 1 min";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  return `hace ${h} h${min % 60 ? ` ${min % 60} min` : ""}`;
}

// Reloj que avisa cada 30 s; el valor se redondea al minuto para no redibujar de más.
function subscribe(cb: () => void) {
  const t = setInterval(cb, 30_000);
  return () => clearInterval(t);
}
const minuteNow = () => Math.floor(Date.now() / 60000) * 60000;

export function UpdatedAt({ iso, note = "se refrescan solos cada ~10 min" }: { iso: string; note?: string }) {
  const now = useSyncExternalStore(subscribe, minuteNow, () => null);

  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const sameDay = now !== null && dayFmt.format(d) === dayFmt.format(new Date(now));
  return (
    <p className="mb-2 text-[11px] text-muted" title="Hora de Mérida">
      🕒 Datos actualizados {sameDay || now === null ? "" : `el ${dayFmt.format(d)} `}a las {timeFmt.format(d)}
      {now !== null && ` (${ago(now - d.getTime())})`}
      {note && ` · ${note}`}
    </p>
  );
}
