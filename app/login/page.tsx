import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Entrar · Sports Peecks" };

export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-card p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <span className="text-3xl">⚡</span>
          <div>
            <div className="text-xl font-extrabold">
              Sports <span className="text-brand">Peecks</span>
            </div>
            <div className="text-xs font-medium text-muted">
              Predictions &amp; Analytics
            </div>
          </div>
        </div>
        <LoginForm />
        <p className="mt-6 text-center text-xs text-muted">
          v0.5 · Acceso privado
        </p>
      </div>
    </main>
  );
}
