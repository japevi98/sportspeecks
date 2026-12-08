import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getLeague, TIME_ZONE } from "@/lib/leagues";
import type { TeamProps } from "@/lib/props/espn";
import { getMatchProps } from "@/lib/props/match";
import { getBookProps } from "@/lib/props/book";
import type { BookLine } from "@/lib/props/stats";
import { PROPS_LEAGUES } from "@/lib/props/stats";
import { PageHeader } from "../../../_components/page-header";
import { LoadingTable, Private } from "../../../_components/private";
import { PropCard } from "./prop-card";
import { MarketTabs } from "./market-tabs";
import { getDefenseRanks } from "@/lib/props/defense";
import { bestProps, EDGE_MIN_SGP, marketDefsFor, marketRows, PROB_MIN_SGP, recommendSgp } from "@/lib/props/markets";

// Página de props de un partido: /partido/nfl/401873087
// NFL, NBA, NHL y fútbol.

// Cache Components pide al menos un ejemplo de [liga]/[id] para preparar la ruta.
export function generateStaticParams() {
  return [{ liga: "nfl", id: "0" }];
}

export const metadata: Metadata = { title: "Props · Sports Peecks" };

export default function MatchPropsPage({ params }: PageProps<"/partido/[liga]/[id]">) {
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <Suspense fallback={<LoadingTable />}>
        <Private>
          <Suspense fallback={<Loading />}>
            <PropsContent params={params} />
          </Suspense>
        </Private>
      </Suspense>
    </div>
  );
}

function Loading() {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Cargando los últimos 10 partidos de cada equipo (la primera vez tarda unos segundos)…</p>
      <LoadingTable />
    </div>
  );
}

const dateFmt = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

async function PropsContent({ params }: { params: PageProps<"/partido/[liga]/[id]">["params"] }) {
  const { liga, id } = await params;
  const league = getLeague(liga);
  if (!league || !PROPS_LEAGUES.includes(liga) || !/^\d+$/.test(id) || id === "0") notFound();

  const [data, book, defense] = await Promise.all([getMatchProps(liga, id), getBookProps(league.espn, id), getDefenseRanks(league.espn)]);
  if (!data.ok) {
    return <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">⚠️ {data.error}</p>;
  }
  const home = withBook(data.home, book), away = withBook(data.away, book);
  const withOdds = Object.keys(book).length > 0;

  // Vista por jugador: las tarjetas de siempre.
  const playersView = (
    <div className="grid gap-8 lg:grid-cols-2">
      <TeamColumn team={away} rival={home.abbr} isHome={false} />
      <TeamColumn team={home} rival={away.abbr} isHome />
    </div>
  );
  // Vista por mercado: pestañas, las 5 mejores y el SGP (lib/props/markets.ts).
  // En fútbol no hay momios gratis de props: tú escribes el de Playdoit en cada renglón
  // y las 5 mejores y el SGP se recalculan en tu navegador.
  const soccer = league.kind === "soccer";
  const sgpLiga = soccer ? "soccer" : liga;
  const defs = marketDefsFor(liga, league.kind);
  const markets = (defs ?? []).map((def) => ({ def, rows: marketRows(def, home, away, defense) }));
  const sgp = defs ? recommendSgp(sgpLiga, markets.flatMap((m) => m.rows)) : null;
  const sgpNote = soccer
    ? `Escribe tus momios de Playdoit en la columna Momio: en cuanto haya 2 o más piernas con edge ≥ +${EDGE_MIN_SGP} y ${PROB_MIN_SGP} % o más (mismo guion), aquí aparece el SGP.`
    : liga === "nhl"
      ? "En la NHL no armamos SGP (así lo pide el plan)."
      : !withOdds
        ? "Sin momios de DraftKings todavía: el SGP aparece cuando salgan (casi siempre el día del partido)."
        : `No hay al menos 2 piernas con edge ≥ +${EDGE_MIN_SGP} y ${PROB_MIN_SGP} % o más que vayan con el mismo guion. Mejor no forzarlo.`;

  return (
    <>
      <Link href={`/liga/${league.id}`} className="text-sm text-muted hover:underline">
        ← {league.name}
      </Link>
      <PageHeader
        title={`${away.abbr} @ ${home.abbr}`}
        subtitle={`${away.name} en ${home.name} · ${data.date ? dateFmt.format(Date.parse(data.date)) : ""} · últimos ${Math.max(home.gamesFound, away.gamesFound)} partidos de ESPN`}
      />

      <p className="mb-4 rounded-lg border border-line bg-card2 p-3 text-xs text-muted">
        Mueve la línea para ver cuántas veces la pasó. <b className="text-brand">Verde</b> = over, <b className="text-danger">rojo</b> = under. El
        &quot;estimado&quot; le da más peso a los partidos recientes. Escribe la cuota de tu casa para ver el EV.
        {withOdds ? (
          <> Los props con 💵 ya traen la línea y el momio de DraftKings (se actualizan cada ~15 min).</>
        ) : (
          league.kind === "us" && <> Los momios de DraftKings salen normalmente el día del partido; mientras, escribe el tuyo.</>
        )}
      </p>

      {league.kind === "soccer" && (
        <p className="mb-4 text-xs text-muted">⚽ Solo cuentan los partidos de {league.name} (sin copas). ESPN no da lesionados de fútbol: revisa las alineaciones antes de apostar.</p>
      )}

      <Injuries data={data.injuries.filter((i) => i.status !== "Injured Reserve")} />

      {defs ? (
        <MarketTabs
          liga={sgpLiga}
          manualOdds={soccer}
          markets={markets}
          best={bestProps(markets.flatMap((m) => m.rows))}
          sgp={sgp}
          sgpNote={sgpNote}
          playersView={playersView}
        />
      ) : (
        playersView
      )}
    </>
  );
}

/** Le pega a cada prop de jugador sus momios de DraftKings (misma llave: "idJugador-idProp"). */
function withBook(team: TeamProps, book: Record<string, BookLine>): TeamProps {
  return { ...team, players: team.players.map((pl) => ({ ...pl, props: pl.props.map((p) => (book[p.id] ? { ...p, book: book[p.id] } : p)) })) };
}

function Injuries({ data }: { data: { team: string; name: string; status: string; detail: string }[] }) {
  if (data.length === 0) return null;
  return (
    <details className="mb-6 rounded-lg border border-warn/40 bg-warn/5 p-3 text-sm">
      <summary className="cursor-pointer font-semibold text-warn">⚠️ Lesionados y en duda ({data.length})</summary>
      <ul className="mt-2 grid gap-1 sm:grid-cols-2">
        {data.map((i) => (
          <li key={`${i.team}-${i.name}`} className="text-xs">
            <b>{i.team}</b> {i.name}: <span className={i.status === "Out" ? "text-danger" : "text-warn"}>{i.status}</span>
            {i.detail && <span className="text-muted"> · {i.detail}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function TeamColumn({ team, rival, isHome }: { team: TeamProps; rival: string; isHome: boolean }) {
  return (
    <section>
      <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-brand">
        {team.logo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={team.logo} alt="" width={24} height={24} className="h-6 w-6 object-contain" />
        )}
        {team.name} <span className="text-xs font-normal text-muted">{isHome ? "local" : "visita"}</span>
      </h2>

      <h3 className="mb-2 text-sm font-semibold text-muted">Equipo</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {team.teamProps.map((p) => (
          <PropCard key={p.id} prop={p} isHome={isHome} rival={rival} />
        ))}
      </div>

      <h3 className="mt-6 mb-2 text-sm font-semibold text-muted">Jugadores</h3>
      <div className="space-y-2">
        {team.players.map((pl, i) => (
          <details key={pl.id} open={i < 2} className="rounded-lg border border-line bg-card2/40 p-2">
            <summary className="cursor-pointer text-sm font-semibold">
              {pl.name} <span className="text-xs font-normal text-muted">· {pl.tag} · {pl.games} partidos</span>
              {pl.injury && <span className="ml-2 text-xs text-warn">⚠️ {pl.injury}</span>}
            </summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              {pl.props.map((p) => (
                <PropCard key={p.id} prop={p} isHome={isHome} rival={rival} />
              ))}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
