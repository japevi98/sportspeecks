import { runDailyPatch } from "@/lib/patch";
import { recordAll } from "@/lib/tracker";
import { recordProps, settleProps } from "@/lib/props/tracker";

// Vercel llama esta dirección una vez al día (ver vercel.json) para guardar
// las predicciones de los próximos partidos y los resultados de los que ya
// terminaron, aunque no hayas abierto la app ese día.
//
// Para que nadie más pueda llamarla, Vercel manda la clave CRON_SECRET en el
// encabezado "Authorization". Si no coincide, respondemos 401 (no autorizado).
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("No autorizado", { status: 401 });
  }
  const result = await recordAll();
  // Tracker de props (v0.5.2): guarda los de hoy y califica los que ya terminaron.
  const props = await Promise.all([recordProps(), settleProps()]).catch((err) => {
    console.error("[tracker props]", err);
    return null;
  });
  // Después de calificar: el parche diario del modelo (solo corre una vez al día, desde las 4 AM de Mérida).
  const patch = await runDailyPatch().catch((err) => {
    console.error("[parche]", err);
    return null;
  });
  return Response.json({ ok: true, result, props, patch: patch ? { date: patch.date, notes: patch.notes } : "ya corrió hoy" });
}
