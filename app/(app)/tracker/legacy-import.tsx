"use client";

import { useEffect, useState, useTransition } from "react";
import { importLegacyBets } from "./actions";

// La versión anterior de la app guardaba tus apuestas en el navegador
// (localStorage "sp_bets"). Si este navegador las tiene, ofrecemos pasarlas a
// la base de datos. Solo aparece si hay algo que importar.

const KEY = "sp_bets";
const DONE_KEY = "sp_bets_imported";

export function LegacyImport() {
  const [json, setJson] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    try {
      if (localStorage.getItem(DONE_KEY)) return;
      const raw = localStorage.getItem(KEY);
      const list = raw ? JSON.parse(raw) : [];
      if (Array.isArray(list) && list.length > 0) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- leer localStorage solo es posible en el navegador
        setJson(raw);
        setCount(list.length);
      }
    } catch {
      // navegador sin localStorage o datos dañados: no ofrecemos importar
    }
  }, []);

  if (!json) return message ? <p className="mb-4 text-sm text-brand">{message}</p> : null;

  return (
    <div className="mb-6 flex flex-col gap-2 rounded-lg border border-warn/50 bg-card p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <span>
        📦 Este navegador tiene <b>{count}</b> apuestas de la versión anterior de la app. ¿Las pasamos al tracker?
      </span>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const r = await importLegacyBets(json);
            if (r.error) {
              setMessage(`⚠️ ${r.error}`);
              return;
            }
            try {
              localStorage.setItem(DONE_KEY, new Date().toISOString());
            } catch {}
            setMessage(`✓ Se importaron ${r.imported} apuestas.`);
            setJson(null);
          })
        }
        className="rounded-lg bg-warn px-3 py-1.5 font-bold text-black disabled:opacity-50"
      >
        {pending ? "Importando…" : "Importar"}
      </button>
    </div>
  );
}
