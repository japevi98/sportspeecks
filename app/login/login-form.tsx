"use client";

import { useActionState } from "react";
import { login } from "./actions";

export function LoginForm() {
  const [state, formAction, pending] = useActionState(login, undefined);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
        Usuario
        <input
          name="user"
          type="text"
          required
          autoComplete="username"
          autoCapitalize="none"
          placeholder="tu usuario"
          className="rounded-xl border border-line bg-card2 px-4 py-3 text-base font-normal normal-case tracking-normal text-text outline-none focus:border-brand"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
        Contraseña
        <input
          name="password"
          type="password"
          required
          autoComplete="current-password"
          placeholder="••••••••"
          className="rounded-xl border border-line bg-card2 px-4 py-3 text-base font-normal normal-case tracking-normal text-text outline-none focus:border-brand"
        />
      </label>

      <p aria-live="polite" className="min-h-5 text-sm text-danger">
        {state?.error}
      </p>

      <button
        type="submit"
        disabled={pending}
        className="rounded-xl bg-brand py-3 font-bold text-black transition hover:opacity-90 active:scale-[0.98] disabled:opacity-60"
      >
        {pending ? "Verificando…" : "Entrar"}
      </button>
    </form>
  );
}
