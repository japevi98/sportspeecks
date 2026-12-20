import Link from "next/link";
import type { ReactNode } from "react";
import { TIME_ZONE, type League } from "@/lib/leagues";
import type { FormGame } from "@/lib/form";
import type { ContextNote } from "@/lib/context-data";
import type { MatchPick, PickGrade, PickLeg } from "@/lib/bet-pick";
import { PROPS_LEAGUES } from "@/lib/props/stats";
import { LeagueLogo } from "./league-logo";
import { SpaBox } from "./spa-box";
import { FormDots } from "./form-dots";
import { pickWhy, UNCLEAR } from "@/lib/why";
import { getSpaOdds } from "@/lib/spa-tracker";
import { hasDb } from "@/lib/db";
import {
  confidenceOf,
  recProbability,
  type Confidence,
  type UpcomingMatch,
} from "@/lib/picks";

// Tabla de picks con estilo "vidrio". Cada liga es un panel; cada partido es
// una fila con 7 columnas:
//   Partido · Probabilidad · Ganador (con su confianza) · Pick ML · Pick Hándicap · Pick O/U · Pick recomendado
// "Pick recomendado" (en morado) = la mejor apuesta de resultado del partido (ML o hándicap).
// En fútbol, antes del Pick recomendado va "SPA recomendado" (Súper Pago Anticipado de Playdoit, ver lib/spa.ts).
// En celular, en vez de tabla, cada partido es una tarjeta (no hay que deslizar).

const CONF: Record<Confidence, { label: string; pill: string; dot: string }> = {
  alta: { label: "Alta", pill: "bg-brand text-black", dot: "bg-brand" },
  media: { label: "Media", pill: "bg-warn text-black", dot: "bg-warn" },
  baja: { label: "Baja", pill: "bg-danger text-white", dot: "bg-danger" },
};

type SpaOddsMap = Map<string, { home: number | null; away: number | null }>;

export async function PicksGroup({
  league,
  matches,
  showLeagueLink = false,
}: {
  league: League;
  matches: UpcomingMatch[];
  showLeagueLink?: boolean;
}) {
  // SPA: momios de Playdoit que ya escribiste (solo fútbol)
  const showSpa = league.kind === "soccer" && matches.some((m) => m.spa);
  const spaOdds: SpaOddsMap = showSpa
    ? await getSpaOdds(league.id, matches.map((m) => m.id)).catch((err) => {
        console.error("[spa] momios:", err);
        return new Map();
      })
    : new Map();
  const spa = showSpa ? { odds: spaOdds, canSave: hasDb() } : undefined;
  return (
    <section className="mb-8">
      <GroupTitle league={league} count={matches.length} link={showLeagueLink} />
      {matches.length === 0 ? (
        <Empty>No hay partidos en los próximos días.</Empty>
      ) : (
        <>
          {/* Computadora: tabla */}
          <div className="glass hidden overflow-x-auto rounded-2xl border border-line md:block">
            {/* Compacta para que quepa sin deslizar de lado; la barrita solo sale en pantallas chicas */}
            <table className="w-full min-w-[960px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-[11px] tracking-wide text-muted uppercase">
                  <Th className="text-left">Partido</Th>
                  <Th>Probabilidad</Th>
                  <Th>Ganador</Th>
                  <Th className="text-left">Pick ML</Th>
                  <Th className="text-left">Hándicap</Th>
                  <Th className="text-left">Over/Under</Th>
                  {spa && <Th className="text-left text-warn">SPA recomendado</Th>}
                  <Th className="bg-pick/10 text-left text-pick">Pick recomendado</Th>
                </tr>
              </thead>
              <tbody>
                {matches.map((m) => (
                  <PickRow key={m.id} m={m} leagueId={league.id} spa={spa} />
                ))}
              </tbody>
            </table>
          </div>

          {/* Celular: tarjetas */}
          <div className="space-y-3 md:hidden">
            {matches.map((m) => (
              <PickCard key={m.id} m={m} leagueId={league.id} spa={spa} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

type SpaProps = { odds: SpaOddsMap; canSave: boolean };

function PickRow({ m, leagueId, spa }: { m: UpcomingMatch; leagueId: string; spa?: SpaProps }) {
  const legs = pickLegs(m.pick);
  return (
    <tr className="border-t border-line/70 align-top transition-colors first:border-t-0 hover:bg-white/[0.03]">
      <td className="min-w-[170px] px-2 py-3">
        <MatchInfo m={m} leagueId={leagueId} />
      </td>
      <td className="w-32 px-2 py-3">
        <ProbBar m={m} />
      </td>
      <td className="w-28 px-2 py-3 text-center">
        <Winner m={m} />
      </td>
      <td className="min-w-[105px] px-2 py-3">
        <PickBox leg={legs.ml} observe={m.observe} />
      </td>
      <td className="min-w-[105px] px-2 py-3">
        <PickBox leg={legs.spread} observe={m.observe} />
      </td>
      <td className="min-w-[115px] px-2 py-3">
        <PickBox leg={legs.total} observe={m.observe} />
        <WhyView m={m} leg={legs.total} />
        <PickFooter pick={m.pick} />
      </td>
      {spa && (
        <td className="min-w-[165px] px-2 py-3">
          <SpaCell m={m} leagueId={leagueId} spa={spa} />
        </td>
      )}
      <td className="min-w-[115px] bg-pick/[0.06] px-2 py-3">
        <PickBox leg={legs.main} observe={m.observe} />
        <WhyView m={m} leg={legs.main} />
      </td>
    </tr>
  );
}

function PickCard({ m, leagueId, spa }: { m: UpcomingMatch; leagueId: string; spa?: SpaProps }) {
  const legs = pickLegs(m.pick);
  return (
    <div className="glass space-y-3 rounded-2xl border border-line p-3">
      <div className="flex items-start justify-between gap-3">
        <MatchInfo m={m} leagueId={leagueId} />
        <Winner m={m} />
      </div>
      <ProbBar m={m} />
      <div className="divide-y divide-line/70 rounded-xl bg-white/[0.03]">
        <CardLine label="ML">
          <PickBox leg={legs.ml} observe={m.observe} />
        </CardLine>
        <CardLine label="Hándicap">
          <PickBox leg={legs.spread} observe={m.observe} />
        </CardLine>
        <CardLine label="O/U">
          <PickBox leg={legs.total} observe={m.observe} />
          <WhyView m={m} leg={legs.total} />
        </CardLine>
        {spa && (
          <CardLine label="SPA">
            <SpaCell m={m} leagueId={leagueId} spa={spa} />
          </CardLine>
        )}
        <CardLine label="Recom." pick>
          <PickBox leg={legs.main} observe={m.observe} />
          <WhyView m={m} leg={legs.main} />
        </CardLine>
      </div>
      <PickFooter pick={m.pick} />
    </div>
  );
}

/** ¿Ya empezó? (componente de servidor: se evalúa al armar la página) */
const hasStarted = (kickoff: string) => Date.parse(kickoff) <= Date.now();

/** SPA de Playdoit del partido (solo fútbol): % de cada lado, momio justo y la cajita del momio. */
function SpaCell({ m, leagueId, spa }: { m: UpcomingMatch; leagueId: string; spa: SpaProps }) {
  if (!m.spa) return <span className="text-xs text-muted">—</span>;
  return (
    <SpaBox
      info={{ leagueId, eventId: m.id, kickoff: m.kickoff, home: m.home, away: m.away, probs: m.spa }}
      initial={spa.odds.get(m.id) ?? { home: null, away: null }}
      canSave={spa.canSave}
      started={hasStarted(m.kickoff)}
      observe={m.observe}
      calibrating={m.spa.calibrating}
    />
  );
}

function CardLine({ label, children, pick = false }: { label: string; children: ReactNode; pick?: boolean }) {
  return (
    <div className={`flex gap-3 px-3 py-2 ${pick ? "bg-pick/[0.08]" : ""}`}>
      <span className={`w-16 shrink-0 pt-0.5 text-[11px] font-semibold tracking-wide uppercase ${pick ? "text-pick" : "text-muted"}`}>{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/**
 * Qué apuesta va en cada columna:
 * - ML y hándicap: el pick del modelo si es de ese tipo; si no, la opción más probable de ese tipo (como dato).
 * - Over/under: el pick, o la opción más probable si no hay pick.
 * `main` = la mejor apuesta de resultado del partido (columna morada "Pick recomendado").
 *   Si ninguna llega a pick, se muestra la que más se acercó (apagada, como dato).
 */
function pickLegs(p?: MatchPick) {
  if (!p) return {};
  const of = (market: "ml" | "spread") => {
    if (p.side?.market === market) return p.side;
    if (p.noPick?.market === market) return p.noPick;
    if (market === "spread") return p.spread;
    return p.options.filter((o) => o.market === "ml").sort((a, b) => b.prob - a.prob)[0];
  };
  return { ml: of("ml"), spread: of("spread"), total: p.total ?? p.totalNoPick, main: p.side ?? p.noPick };
}

/** Primera columna: cuándo, quién juega y avisos. */
function MatchInfo({ m, leagueId }: { m: UpcomingMatch; leagueId: string }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="text-[11px] text-muted">
        <span className="font-semibold text-text/80">{m.date}</span>
        {m.note && <> · {m.note}</>}
      </div>
      <div className="space-y-0.5 font-semibold">
        <TeamLine name={m.home} logo={m.homeLogo} pos={m.homePos} form={m.homeForm} tag="L" />
        <TeamLine name={m.away} logo={m.awayLogo} pos={m.awayPos} form={m.awayForm} tag="V" />
      </div>
      {(m.alerts.length > 0 || m.market?.value || m.market?.review || m.market?.radar) && (
        <div className="space-y-1">
          {m.alerts.map((a, i) => (
            <Chip key={i} tone={a.level === "alta" ? "danger" : "warn"}>
              ⚠️ {a.side === "home" ? m.home : m.away}: {a.text}
            </Chip>
          ))}
          {m.market && <MarketChips m={m} />}
        </div>
      )}
      <ContextNoteView note={m.context} home={m.home} away={m.away} />
      {PROPS_LEAGUES.includes(leagueId) && (
        <Link href={`/partido/${leagueId}/${m.id}`} className="inline-block text-xs font-semibold text-brand hover:underline">
          📊 Ver props →
        </Link>
      )}
    </div>
  );
}

function TeamLine({ name, logo, pos, form, tag }: { name: string; logo?: string; pos?: string; form?: FormGame[]; tag: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-3 text-[10px] font-bold text-muted">{tag}</span>
      <Logo src={logo} />
      <span className="truncate">
        <Pos pos={pos} />
        {name}
      </span>
      <Form games={form} />
    </div>
  );
}

const FORM_DOT: Record<FormGame["r"], { bg: string; word: string }> = {
  W: { bg: "bg-brand", word: "Ganó" },
  L: { bg: "bg-danger", word: "Perdió" },
  D: { bg: "bg-muted", word: "Empate" },
};

const formDate = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, day: "numeric", month: "short" });

/**
 * Forma: últimos 5 partidos en circulitos de 8 px, el más reciente a la derecha.
 * Aquí (en el servidor) se arma el texto de cada uno; el globito que sale al
 * pasar el mouse o tocarlo está en form-dots.tsx.
 */
function Form({ games }: { games?: FormGame[] }) {
  if (!games?.length) return null;
  const dots = games.map((g) => {
    const d = FORM_DOT[g.r];
    const lost = g.r === "D" && g.extra ? ` (perdió en ${g.extra})` : "";
    const text = `${d.word}${lost} ${g.score} ${g.home ? "vs" : "en"} ${g.opp} · ${formDate.format(Date.parse(g.date))}${g.comp ? ` · ${g.comp}` : ""}`;
    return { color: d.bg, text };
  });
  return <FormDots dots={dots} />;
}

/**
 * 🧭 Nota de contexto: qué factores aplicaron y hacia dónde movieron la probabilidad.
 * Los que tienen peso 0 (no mejoraron el Brier en la prueba) salen como "solo info".
 * Se abre y se cierra con un toque (sin JavaScript).
 */
function ContextNoteView({ note, home, away }: { note?: ContextNote; home: string; away: string }) {
  if (!note?.items.length) return null;
  const moved = note.pts ? `${note.pts > 0 ? "+" : ""}${note.pts} pts al local` : "solo información";
  return (
    <details className="group text-[11px]">
      <summary className="cursor-pointer list-none text-muted hover:text-text">
        🧭 Contexto ({note.items.length}): <span className={note.pts ? "font-semibold text-text" : ""}>{moved}</span>
        <span className="ml-1 group-open:hidden">▸</span>
        <span className="ml-1 hidden group-open:inline">▾</span>
      </summary>
      <ul className="mt-1 space-y-0.5 border-l border-line pl-2">
        {note.items.map((it, i) => {
          const who = it.favors === "home" ? home : it.favors === "away" ? away : null;
          return (
            <li key={i}>
              <b>{it.label}:</b> {it.text}
              {who && <span className="text-muted"> → ayuda a {who}</span>}{" "}
              {it.pts ? (
                <span className="font-semibold text-brand">
                  ({it.pts > 0 ? "+" : ""}
                  {it.pts} pts al local{it.source ? `, peso del ${it.source}` : ""})
                </span>
              ) : (
                <span className="text-muted">(solo info)</span>
              )}
            </li>
          );
        })}
        {note.notApplied && <li className="text-warn">No se aplicó: este partido usa el modelo de tabla (un equipo tiene pocos partidos).</li>}
      </ul>
    </details>
  );
}

/** Posición en la tabla, chiquita y gris, a la izquierda del nombre: "(3)", "(E3)", "(A4)". */
function Pos({ pos }: { pos?: string }) {
  if (!pos) return null;
  return (
    <span className="mr-1 text-[10px] font-medium text-muted tabular-nums" title="Posición en la tabla">
      ({pos})
    </span>
  );
}

/** Ganador + confianza en una sola pastilla de color. */
function Winner({ m }: { m: UpcomingMatch }) {
  const conf = CONF[confidenceOf(m)];
  const who = m.rec === "Local" ? m.home : m.rec === "Visitante" ? m.away : "Empate";
  return (
    <div
      className="inline-flex flex-col items-center gap-1"
      title={m.alerts.length ? "Hay alertas de alineación o bajas: revisa antes de apostar" : "Quién gana según la probabilidad final"}
    >
      <span className={`rounded-full px-2.5 py-1 text-xs font-bold whitespace-nowrap tabular-nums shadow-sm ${conf.pill}`}>
        {m.alerts.length > 0 && "⚠️ "}
        {recProbability(m)}%
      </span>
      <span className="max-w-[8rem] truncate text-xs font-semibold">{who}</span>
      <span className="text-[10px] text-muted">Confianza {conf.label.toLowerCase()}</span>
    </div>
  );
}

/** Local / Empate / Visita en una barra, y debajo de dónde sale (modelo vs mercado). */
function ProbBar({ m }: { m: UpcomingMatch }) {
  const parts = [
    { k: "L", v: m.hp },
    ...(m.dp > 0 ? [{ k: "E", v: m.dp }] : []),
    { k: "V", v: m.ap },
  ];
  const best = Math.max(...parts.map((p) => p.v));
  const mk = m.market;
  const fmt = (p: { hp: number; dp: number; ap: number }) =>
    m.dp > 0 ? `${p.hp}·${p.dp}·${p.ap}` : `${p.hp}·${p.ap}`;
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between gap-2 text-xs tabular-nums">
        {parts.map((p) => (
          <span key={p.k} className={p.v === best ? "font-bold text-text" : "text-muted"}>
            <span className="text-[10px] opacity-70">{p.k}</span> {p.v}%
          </span>
        ))}
      </div>
      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
        {parts.map((p) => (
          <div key={p.k} className={p.v === best ? "bg-brand" : "bg-white/15"} style={{ width: `${p.v}%` }} />
        ))}
      </div>
      {mk && (
        <div
          className="text-[10px] leading-tight text-muted tabular-nums"
          title={`Final = mezcla de nuestro modelo y ${mk.source} (sin su margen): 50/50 o lo que haya ajustado el parche diario para esta liga. Todo lo de esta fila usa la final.`}
        >
          Modelo {fmt(m.model)} · {mk.source} {fmt(mk)}
        </div>
      )}
    </div>
  );
}

const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);

/** Cómo se ve cada etiqueta (ver gradeLeg en lib/bet-pick.ts). */
const GRADE: Record<PickGrade, { icon: string; text: string; badge: string; tip: string }> = {
  derecha: { icon: "🟢", text: "Derecha", badge: "bg-brand text-black", tip: "Momio -170 o mejor y probabilidad final de 66 % o más" },
  parlay: { icon: "🟢", text: "Pierna de parlay", badge: "bg-brand text-black", tip: "Momio -250 o mejor y probabilidad final de 74 % o más" },
  caro: { icon: "🟡", text: "Caro", badge: "bg-warn text-black", tip: "Probabilidad alta, pero el momio de hoy no la paga" },
  no: { icon: "🔴", text: "Sin pick", badge: "bg-white/10 text-muted", tip: "No llega a 66 %: no se recomienda" },
};

const OBSERVE_GRADE = {
  icon: "👀",
  text: "En observación",
  badge: "bg-white/10 text-muted",
  tip: "Liga en modo observación: se guarda y se califica, pero todavía no se recomienda",
};

/**
 * Una apuesta: arriba qué apostar y a qué momio; abajo el % y la etiqueta.
 * Si no es 🟢/🟡 (o una regla la bloquea) se ve apagada: es solo un dato.
 */
function PickBox({ leg, observe = false }: { leg?: PickLeg; observe?: boolean }) {
  if (!leg) return <span className="text-xs text-muted">—</span>;
  const blocked = Boolean(leg.blocked);
  // En observación (👀) nada es pick: se ve apagado, solo como dato.
  const g = leg.grade ? (observe ? OBSERVE_GRADE : GRADE[blocked ? "no" : leg.grade]) : undefined;
  const isPick = !observe && !blocked && (leg.grade === "derecha" || leg.grade === "parlay" || leg.grade === "caro");

  let tip = g ? g.tip : "Probabilidad final. Sin momio para ponerle etiqueta.";
  if (leg.marketProb !== undefined) {
    tip += ` · Final ${leg.prob}% · casa ${leg.marketProb}% (sin su margen)`;
    if (leg.ev !== undefined) tip += ` · EV ${leg.ev > 0 ? "+" : ""}${Math.round(leg.ev * 100)}%`;
  }

  return (
    <div className={`space-y-1 text-xs ${g && !isPick ? "opacity-60" : ""}`} title={tip}>
      <div className="flex flex-wrap items-baseline gap-x-1.5">
        <span className="font-semibold text-text">{leg.label}</span>
        {leg.odds !== undefined && <span className="text-muted tabular-nums">{fmtOdds(leg.odds)}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <span className={`rounded-md px-1.5 py-0.5 font-bold tabular-nums ${g ? g.badge : "bg-white/10 text-text"}`}>{leg.prob}%</span>
        {g ? (
          <span className="font-semibold whitespace-nowrap">
            {g.icon} {g.text}
          </span>
        ) : (
          <span className="text-muted">sin momio</span>
        )}
        {isPick && leg.tag === "valor" && leg.grade !== "caro" && <span title="EV ≥ 5 % y cerca de lo que dice la casa">💰</span>}
      </div>
      {isPick && leg.valeSi !== undefined && <div className="text-muted">Vale si {fmtOdds(leg.valeSi)} o mejor</div>}
      {blocked && <div className="text-muted">🚫 Regla: {leg.blocked}</div>}
    </div>
  );
}

/** "¿Por qué?": 1 a 3 razones del pick, sacadas de los datos del modelo (lib/why.ts). */
function WhyView({ m, leg }: { m: UpcomingMatch; leg?: PickLeg }) {
  const why = pickWhy(m, leg);
  if (!why) return null;
  return (
    <ul className="mt-1.5 space-y-0.5 text-[10px] leading-snug text-muted">
      {why.lines.map((l) => (
        <li key={l}>· {l}</li>
      ))}
      {why.unclear && <li className="font-semibold text-warn">⚠️ {UNCLEAR}</li>}
    </ul>
  );
}

/** Pie del partido: total esperado y de qué casa son los momios. */
function PickFooter({ pick }: { pick?: MatchPick }) {
  if (!pick) return null;
  return (
    <div className="mt-2 text-[10px] text-muted">
      {pick.projTotal !== undefined && <>Total esperado {pick.projTotal.toFixed(1)} · </>}
      {pick.provider ? `momios ${pick.provider}` : "sin momios todavía"}
    </div>
  );
}

/** 💰 valor y 🔭 radar del mercado, como etiquetas cortas (el detalle va al pasar el mouse). */
function MarketChips({ m }: { m: UpcomingMatch }) {
  const mk = m.market!;
  return (
    <>
      {mk.value && (
        <Chip
          tone="brand"
          title="El modelo le da más probabilidad que la cuota: a la larga, apostar así gana dinero. Compara con la cuota de tu casa antes de apostar."
        >
          💰 Valor: {mk.value.rec} a {mk.value.price.toFixed(2)} ({mk.value.book}) · EV +{Math.round(mk.value.ev * 100)}%
        </Chip>
      )}
      {mk.review && (
        <Chip tone="warn" title="Un EV tan alto casi nunca es real: suele ser un error de datos, una baja o algo que el modelo no sabe. No cuenta como valor.">
          ⚠️ Revisar: {mk.review.rec} a {mk.review.price.toFixed(2)} ({mk.review.book}) · EV +{Math.round(mk.review.ev * 100)}%
        </Chip>
      )}
      {mk.radar && (
        <Chip
          tone="muted"
          title="El modelo y el mercado no coinciden por 8 puntos o más. Casi siempre el mercado sabe algo que el modelo no (bajas, alineación). Revisa las pistas antes de apostar."
        >
          <span className="font-semibold">
            🔭 Radar: {mk.radar.side} · modelo {mk.radar.model}% vs {mk.source} {mk.radar.market}% (
            {mk.radar.gap > 0 ? "+" : ""}
            {Math.round(mk.radar.gap)} pts)
          </span>
          {mk.radar.clues.map((c, i) => (
            <div key={i} className="font-normal">
              · {c}
            </div>
          ))}
        </Chip>
      )}
    </>
  );
}

const TONE = {
  brand: "bg-brand/15 text-brand",
  warn: "bg-warn/15 text-warn",
  danger: "bg-danger/15 text-danger",
  muted: "bg-white/[0.06] text-muted",
};

function Chip({ tone, title, children }: { tone: keyof typeof TONE; title?: string; children: ReactNode }) {
  return (
    <div className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${TONE[tone]}`} title={title}>
      {children}
    </div>
  );
}

/** Leyenda de colores de confianza y etiquetas de pick */
export function ConfidenceLegend() {
  return (
    <div className="glass space-y-1 rounded-xl border border-line px-3 py-2 text-xs text-muted">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold text-text">Confianza</span>
        {(Object.keys(CONF) as Confidence[]).map((k) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-full ${CONF[k].dot}`} />
            {CONF[k].label}
            <span className="opacity-70">{k === "alta" ? "≥ 65 %" : k === "media" ? "50–64 %" : "< 50 %"}</span>
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold text-text">Pick</span>
        <span>🟢 Derecha (≥ -170 y ≥ 66 %)</span>
        <span>🟢 Parlay (≥ -250 y ≥ 74 %)</span>
        <span>🟡 Caro</span>
        <span>🔴 Sin pick</span>
        <span className="font-semibold text-pick">Morado = Pick recomendado (lo mejor del partido)</span>
        <span>👀 En observación (todavía no recomienda)</span>
      </div>
    </div>
  );
}

function GroupTitle({ league, count, link }: { league: League; count: number; link: boolean }) {
  const title = (
    <>
      <LeagueLogo league={league} size={20} /> {league.name}
    </>
  );
  return (
    <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-brand">
      {link ? (
        <Link href={`/liga/${league.id}`} className="hover:underline">
          {title}
        </Link>
      ) : (
        title
      )}
      <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] font-semibold text-muted">
        {count} {count === 1 ? "partido" : "partidos"}
      </span>
    </h2>
  );
}

export function Th({ children, className = "text-center" }: { children: string; className?: string }) {
  return <th className={`px-2 py-2.5 font-semibold ${className}`}>{children}</th>;
}

export function Empty({ children }: { children: string }) {
  return <p className="glass rounded-2xl border border-dashed border-line p-4 text-sm text-muted">{children}</p>;
}

export function Teams(p: { home: string; away: string; homeLogo?: string; awayLogo?: string; homePos?: string; awayPos?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 font-semibold">
      <Logo src={p.homeLogo} />
      <span>
        <Pos pos={p.homePos} />
        {p.home}
      </span>{" "}
      <span className="font-normal text-muted">vs</span>
      <Logo src={p.awayLogo} />
      <span>
        <Pos pos={p.awayPos} />
        {p.away}
      </span>
    </div>
  );
}

function Logo({ src }: { src?: string }) {
  if (!src) return null;
  // Escudo pequeño servido por ESPN. Usamos <img> normal (no next/image) para
  // no gastar las optimizaciones de imagen del plan gratis de Vercel.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={18} height={18} loading="lazy" className="h-[18px] w-[18px] object-contain" />;
}
