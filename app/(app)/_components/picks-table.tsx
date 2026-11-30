import Link from "next/link";
import type { League } from "@/lib/leagues";
import type { PickGrade, PickLeg } from "@/lib/bet-pick";
import { PROPS_LEAGUES } from "@/lib/props/stats";
import {
  confidenceOf,
  recProbability,
  type Confidence,
  type FinishedMatch,
  type UpcomingMatch,
} from "@/lib/picks";

// Tabla de picks al estilo Monday: cada liga es un "grupo" con su barra de
// color a la izquierda, y la columna Confianza es una celda llena de color.

const CONF: Record<Confidence, { label: string; cell: string; dot: string }> = {
  alta: { label: "Alta", cell: "bg-brand text-black", dot: "bg-brand" },
  media: { label: "Media", cell: "bg-warn text-black", dot: "bg-warn" },
  baja: { label: "Baja", cell: "bg-danger text-white", dot: "bg-danger" },
};

export function PicksGroup({
  league,
  matches,
  showLeagueLink = false,
}: {
  league: League;
  matches: UpcomingMatch[];
  showLeagueLink?: boolean;
}) {
  return (
    <section className="mb-8">
      <GroupTitle league={league} count={matches.length} link={showLeagueLink} />
      {matches.length === 0 ? (
        <Empty>No hay partidos en los próximos días.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line border-l-4 border-l-brand/70">
          <table className="w-full min-w-[920px] border-collapse text-sm">
            <thead>
              <tr className="bg-card2 text-xs text-muted">
                <Th className="sticky left-0 z-10 bg-card2 text-left">Partido</Th>
                <Th className="text-left">Fecha</Th>
                <Th>Local %</Th>
                <Th>Empate %</Th>
                <Th>Visita %</Th>
                <Th>Recomendación</Th>
                <Th>Confianza</Th>
                <Th className="text-left">Pick recomendado</Th>
              </tr>
            </thead>
            <tbody>
              {matches.map((m) => (
                <PickRow key={m.id} m={m} leagueId={league.id} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function PickRow({ m, leagueId }: { m: UpcomingMatch; leagueId: string }) {
  const conf = CONF[confidenceOf(m)];
  const best = Math.max(m.hp, m.dp, m.ap);
  return (
    <tr className="border-t border-line bg-card hover:bg-card2">
      {/* "sticky": en celular, al deslizar la tabla a los lados, el nombre del partido se queda fijo */}
      <td className="sticky left-0 z-10 min-w-[210px] bg-inherit px-3 py-2">
        <Teams home={m.home} away={m.away} homeLogo={m.homeLogo} awayLogo={m.awayLogo} />
        {m.note && <div className="text-xs text-muted">{m.note}</div>}
        {m.market && <MarketLine m={m} />}
        {PROPS_LEAGUES.includes(leagueId) && (
          <Link href={`/partido/${leagueId}/${m.id}`} className="mt-1 inline-block text-xs font-semibold text-brand hover:underline">
            📊 Ver props →
          </Link>
        )}
        {m.alerts.map((a, i) => (
          <div
            key={i}
            className={`mt-1 rounded px-1.5 py-0.5 text-xs font-semibold ${a.level === "alta" ? "bg-danger/15 text-danger" : "bg-warn/15 text-warn"}`}
          >
            ⚠️ {a.side === "home" ? m.home : m.away}: {a.text}
          </div>
        ))}
        {/* En celular, la confianza también se ve aquí sin tener que deslizar */}
        <div className="mt-1 flex items-center gap-1.5 text-xs text-muted md:hidden">
          <span className={`h-2 w-2 rounded-full ${conf.dot}`} />
          {conf.label} · {m.rec} {recProbability(m)}%
        </div>
        {/* En celular, el pick recomendado también aquí, sin deslizar */}
        {m.pick && (
          <div className="mt-1 md:hidden">
            <PickCell m={m} />
          </div>
        )}
      </td>
      <td className="px-3 py-2 whitespace-nowrap text-muted">{m.date}</td>
      <ProbCell value={m.hp} best={m.hp === best} />
      {/* En deportes sin empate (NBA) dp = 0 → se muestra un guion */}
      {m.dp > 0 ? <ProbCell value={m.dp} best={m.dp === best} /> : <td className="px-3 py-2 text-center text-muted">—</td>}
      <ProbCell value={m.ap} best={m.ap === best} />
      <td className="px-3 py-2 text-center">
        <span className="inline-block rounded-full border border-line bg-card2 px-2.5 py-0.5 font-semibold whitespace-nowrap">
          {m.rec} · {recProbability(m)}%
        </span>
      </td>
      {/* Celda llena de color, como los "status" de Monday */}
      <td className={`w-28 px-3 py-2 text-center font-bold ${conf.cell}`} title={m.alerts.length ? "Hay alertas de alineación o bajas: revisa antes de apostar" : undefined}>
        {m.alerts.length > 0 && "⚠️ "}
        {conf.label}
      </td>
      <td className="min-w-[210px] px-3 py-2">
        <PickCell m={m} />
      </td>
    </tr>
  );
}

/** Columna final: la mejor apuesta de resultado y el mejor over/under (solo 🟢 o 🟡). */
function PickCell({ m }: { m: UpcomingMatch }) {
  const p = m.pick;
  if (!p) return <span className="text-xs text-muted">—</span>;
  return (
    <div className="space-y-1">
      {p.side ? <LegLine leg={p.side} /> : p.noPick && <NoPickLine leg={p.noPick} />}
      {p.total ? <LegLine leg={p.total} /> : p.totalNoPick && <NoPickLine leg={p.totalNoPick} />}
      <div className="text-[11px] text-muted">
        {p.projTotal !== undefined && <>Total esperado {p.projTotal.toFixed(1)} · </>}
        {p.provider ? `momios ${p.provider}` : "sin momios todavía"}
      </div>
    </div>
  );
}

const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);

/** Cómo se ve cada etiqueta (ver gradeLeg en lib/bet-pick.ts). */
const GRADE: Record<PickGrade, { icon: string; text: string; cell: string; tip: string }> = {
  derecha: { icon: "🟢", text: "Derecha", cell: "bg-brand text-black", tip: "Momio -170 o mejor y probabilidad final de 66 % o más" },
  parlay: { icon: "🟢", text: "Pierna de parlay", cell: "bg-brand text-black", tip: "Momio -250 o mejor y probabilidad final de 74 % o más" },
  caro: { icon: "🟡", text: "Seguro pero caro", cell: "bg-warn text-black", tip: "Probabilidad alta, pero el momio de hoy no la paga" },
  no: { icon: "🔴", text: "No recomendado", cell: "bg-card2 text-muted", tip: "No llega a 66 %: no se recomienda" },
};

function LegLine({ leg }: { leg: PickLeg }) {
  const g = leg.grade ? GRADE[leg.grade] : undefined;
  let tip = "Probabilidad final. Sin momio para ponerle etiqueta.";
  if (g) tip = g.tip;
  if (leg.marketProb !== undefined) {
    tip += ` · Final ${leg.prob}% · casa ${leg.marketProb}% (sin su margen)`;
    if (leg.ev !== undefined) tip += ` · EV ${leg.ev > 0 ? "+" : ""}${Math.round(leg.ev * 100)}%`;
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs" title={tip}>
      <span className={`rounded px-1.5 py-0.5 font-bold tabular-nums ${g ? g.cell : "bg-card2 text-text"}`}>{leg.prob}%</span>
      <span className="font-semibold whitespace-nowrap">{leg.label}</span>
      {leg.odds !== undefined && <span className="text-muted tabular-nums">{fmtOdds(leg.odds)}</span>}
      {g && (
        <span className="whitespace-nowrap font-semibold">
          {g.icon} {g.text}
          {leg.valeSi !== undefined && <span className="font-normal text-muted"> · vale si {fmtOdds(leg.valeSi)} o mejor</span>}
        </span>
      )}
      {leg.tag === "valor" && g && leg.grade !== "caro" && <span title="EV ≥ 5 % y cerca de lo que dice la casa">💰</span>}
    </div>
  );
}

/** Cuando nada es 🟢 ni 🟡: "sin pick", y la opción más probable solo como dato. */
function NoPickLine({ leg }: { leg: PickLeg }) {
  // ¿Hubiera sido 🟢/🟡 si no fuera por una regla?
  const ruled = Boolean(leg.blocked && leg.grade && leg.grade !== "no");
  return (
    <div className="text-xs text-muted" title={GRADE.no.tip}>
      {ruled ? "🚫 Sin pick · sería" : "🔴 Sin pick · lo más probable:"} {leg.label} {leg.prob}%
      {leg.odds !== undefined && <> a {fmtOdds(leg.odds)}</>}
      {ruled && <div>Regla: {leg.blocked}</div>}
    </div>
  );
}

/** Lo que dicen las casas, y si el modelo ve una apuesta con valor. */
function MarketLine({ m }: { m: UpcomingMatch }) {
  const mk = m.market!;
  const fmt = (p: { hp: number; dp: number; ap: number }) =>
    m.dp > 0 ? `${p.hp} · ${p.dp} · ${p.ap}` : `${p.hp} · ${p.ap}`;
  return (
    <>
      {/* Las 3 opiniones: nuestro modelo, el mercado y la mezcla 50/50 que usan las columnas */}
      <div
        className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted tabular-nums"
        title={`Final = 50 % modelo + 50 % ${mk.source} (sin su margen). Las columnas, la confianza y el pick usan la final.`}
      >
        <span>Modelo {fmt(m.model)}</span>
        <span>· {mk.source} {fmt(mk)}</span>
        <span className="font-semibold text-text">→ Final {fmt(m)}</span>
      </div>
      {mk.value && (
        <div
          className="mt-1 rounded bg-brand/15 px-1.5 py-0.5 text-xs font-semibold text-brand"
          title="El modelo le da más probabilidad que la cuota: a la larga, apostar así gana dinero. Compara con la cuota de tu casa antes de apostar."
        >
          💰 Valor: {mk.value.rec} a {mk.value.price.toFixed(2)} ({mk.value.book}) · EV +{Math.round(mk.value.ev * 100)}%
        </div>
      )}
      {mk.radar && (
        <div
          className="mt-1 rounded bg-card2 px-1.5 py-0.5 text-xs text-muted"
          title="El modelo y el mercado no coinciden por 8 puntos o más. Casi siempre el mercado sabe algo que el modelo no (bajas, alineación). Revisa las pistas antes de apostar."
        >
          <span className="font-semibold">
            🔭 Radar: {mk.radar.side} · modelo {mk.radar.model}% vs {mk.source} {mk.radar.market}% (
            {mk.radar.gap > 0 ? "+" : ""}
            {Math.round(mk.radar.gap)} pts)
          </span>
          {mk.radar.clues.map((c, i) => (
            <div key={i}>· {c}</div>
          ))}
        </div>
      )}
    </>
  );
}

function ProbCell({ value, best }: { value: number; best: boolean }) {
  return (
    <td className="px-3 py-2">
      <div className={`text-center tabular-nums ${best ? "font-bold text-text" : "text-muted"}`}>{value}%</div>
      <div className="mx-auto mt-1 h-1 w-16 overflow-hidden rounded-full bg-card2">
        <div className={`h-full ${best ? "bg-brand" : "bg-muted/50"}`} style={{ width: `${value}%` }} />
      </div>
    </td>
  );
}

const MAX_RESULTS = 12;

export function ResultsGroup({ matches }: { matches: FinishedMatch[] }) {
  if (matches.length === 0) return null;
  return (
    <section className="mb-8">
      <h2 className="mb-2 text-base font-bold text-muted">En vivo y resultados recientes</h2>
      <div className="overflow-x-auto rounded-lg border border-line border-l-4 border-l-muted/60">
        <table className="w-full min-w-[480px] border-collapse text-sm">
          <thead>
            <tr className="bg-card2 text-xs text-muted">
              <Th className="text-left">Partido</Th>
              <Th className="text-left">Fecha</Th>
              <Th>Resultado</Th>
            </tr>
          </thead>
          <tbody>
            {matches.slice(0, MAX_RESULTS).map((m) => (
              <tr key={m.id} className="border-t border-line bg-card">
                <td className="px-3 py-2">
                  <Teams home={m.home} away={m.away} homeLogo={m.homeLogo} awayLogo={m.awayLogo} />
                  {m.note && <div className="text-xs text-muted">{m.note}</div>}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-muted">
                  {m.status === "live" ? (
                    <span className="font-semibold text-danger">● En vivo · {m.detail}</span>
                  ) : (
                    <>{m.date} · Final</>
                  )}
                </td>
                <td className="px-3 py-2 text-center font-bold whitespace-nowrap tabular-nums">{m.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Leyenda de colores de confianza */
export function ConfidenceLegend() {
  return (
    <div className="flex flex-wrap gap-3 text-xs text-muted">
      {(Object.keys(CONF) as Confidence[]).map((k) => (
        <span key={k} className="flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-full ${CONF[k].dot}`} />
          {CONF[k].label}
          <span className="opacity-70">{k === "alta" ? "≥ 65 %" : k === "media" ? "50–64 %" : "< 50 %"}</span>
        </span>
      ))}
      <span className="opacity-90">
        · Pick: 🟢 Derecha (≥ -170 y ≥ 66 %) · 🟢 Pierna de parlay (≥ -250 y ≥ 74 %) · 🟡 Seguro pero caro · 🔴 No recomendado
      </span>
    </div>
  );
}

function GroupTitle({ league, count, link }: { league: League; count: number; link: boolean }) {
  const title = (
    <>
      <span>{league.flag}</span> {league.name}
    </>
  );
  return (
    <h2 className="mb-2 flex items-center gap-2 text-base font-bold text-brand">
      {link ? (
        <Link href={`/liga/${league.id}`} className="hover:underline">
          {title}
        </Link>
      ) : (
        title
      )}
      <span className="text-xs font-normal text-muted">
        {count} {count === 1 ? "pick" : "picks"}
      </span>
    </h2>
  );
}

function Th({ children, className = "text-center" }: { children: string; className?: string }) {
  return <th className={`px-3 py-2 font-semibold ${className}`}>{children}</th>;
}

export function Empty({ children }: { children: string }) {
  return <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">{children}</p>;
}

function Teams(p: { home: string; away: string; homeLogo?: string; awayLogo?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 font-semibold">
      <Logo src={p.homeLogo} />
      {p.home} <span className="font-normal text-muted">vs</span>
      <Logo src={p.awayLogo} />
      {p.away}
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
