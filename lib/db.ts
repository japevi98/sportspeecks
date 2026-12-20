import "server-only";
import { neon } from "@neondatabase/serverless";

// Conexión a la base de datos Postgres gratis de Neon.
// La dirección (con usuario y contraseña) va en la variable de entorno
// DATABASE_URL: en .env.local en tu PC y en Vercel → Settings → Environment
// Variables. Nunca en el código.

export function hasDb() {
  return Boolean(process.env.DATABASE_URL);
}

export function getSql() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Falta DATABASE_URL en las variables de entorno.");
  return neon(url);
}

let schemaReady: Promise<void> | null = null;

/** Crea la tabla de predicciones si todavía no existe (solo la primera vez). */
export function ensureSchema() {
  schemaReady ??= (async () => {
    const sql = getSql();
    await sql`
      CREATE TABLE IF NOT EXISTS predictions (
        league_id   text        NOT NULL,
        event_id    text        NOT NULL,
        season      text        NOT NULL,
        kickoff     timestamptz NOT NULL,
        home        text        NOT NULL,
        away        text        NOT NULL,
        hp          smallint    NOT NULL,
        dp          smallint    NOT NULL,
        ap          smallint    NOT NULL,
        rec         text        NOT NULL,
        confidence  text        NOT NULL,
        created_at  timestamptz NOT NULL DEFAULT now(),
        updated_at  timestamptz NOT NULL DEFAULT now(),
        home_score  smallint,
        away_score  smallint,
        result      text,
        hit         boolean,
        settled_at  timestamptz,
        PRIMARY KEY (league_id, event_id)
      )`;
    // Columna agregada después: texto de las alertas de alineación/bajas (o NULL si no hubo).
    await sql`ALTER TABLE predictions ADD COLUMN IF NOT EXISTS alert text`;
    // Desde el 30 nov 2026: hp/dp/ap son la probabilidad FINAL (50 % modelo + 50 % mercado).
    // Aquí guardamos por separado el modelo solo y el mercado, para comparar su Brier.
    // En filas viejas quedan vacías (NULL): ahí hp/dp/ap eran solo del modelo.
    await sql`ALTER TABLE predictions
      ADD COLUMN IF NOT EXISTS model_hp smallint, ADD COLUMN IF NOT EXISTS model_dp smallint,
      ADD COLUMN IF NOT EXISTS model_ap smallint, ADD COLUMN IF NOT EXISTS mkt_hp smallint,
      ADD COLUMN IF NOT EXISTS mkt_dp smallint, ADD COLUMN IF NOT EXISTS mkt_ap smallint,
      ADD COLUMN IF NOT EXISTS mkt_source text`;

    // Desde el 1 dic 2026: el pick recomendado (ML/hándicap) y el over/under que
    // mostraba la tabla antes del partido, para calificarlos también.
    //   side_* = pick de resultado (market "ml" | "spread"; team "home" | "away"; sin team = Empate)
    //   total_* = over/under (kind "over" | "under")
    //   *_is_pick = true si era pick de verdad (🟢/🟡 o sin momios); false si era "sin pick" (🔴, solo dato)
    //   *_result = "win" | "lose" | "push" (push = se devuelve la apuesta)
    // También los goles/puntos esperados (para el cálculo en vivo) y el % antes del
    // ajuste del parche diario (*_raw_prob, para que el parche se mida sin hacerse bola).
    await sql`ALTER TABLE predictions
      ADD COLUMN IF NOT EXISTS side_label text, ADD COLUMN IF NOT EXISTS side_market text,
      ADD COLUMN IF NOT EXISTS side_team text, ADD COLUMN IF NOT EXISTS side_line real,
      ADD COLUMN IF NOT EXISTS side_prob smallint, ADD COLUMN IF NOT EXISTS side_odds smallint,
      ADD COLUMN IF NOT EXISTS side_grade text, ADD COLUMN IF NOT EXISTS side_is_pick boolean,
      ADD COLUMN IF NOT EXISTS side_result text,
      ADD COLUMN IF NOT EXISTS total_label text, ADD COLUMN IF NOT EXISTS total_kind text,
      ADD COLUMN IF NOT EXISTS total_line real, ADD COLUMN IF NOT EXISTS total_prob smallint,
      ADD COLUMN IF NOT EXISTS total_odds smallint, ADD COLUMN IF NOT EXISTS total_grade text,
      ADD COLUMN IF NOT EXISTS total_is_pick boolean, ADD COLUMN IF NOT EXISTS total_result text,
      ADD COLUMN IF NOT EXISTS xg_home real, ADD COLUMN IF NOT EXISTS xg_away real,
      ADD COLUMN IF NOT EXISTS proj_total real,
      ADD COLUMN IF NOT EXISTS side_raw_prob smallint, ADD COLUMN IF NOT EXISTS total_raw_prob smallint`;
    // Desde el 2 dic 2026: el hándicap del modelo (el lado más probable de la línea
    // de la casa), aunque no sea pick, para medir si le atina y que el parche aprenda.
    await sql`ALTER TABLE predictions
      ADD COLUMN IF NOT EXISTS spread_label text, ADD COLUMN IF NOT EXISTS spread_team text,
      ADD COLUMN IF NOT EXISTS spread_line real, ADD COLUMN IF NOT EXISTS spread_prob smallint,
      ADD COLUMN IF NOT EXISTS spread_raw_prob smallint, ADD COLUMN IF NOT EXISTS spread_odds smallint,
      ADD COLUMN IF NOT EXISTS spread_grade text, ADD COLUMN IF NOT EXISTS spread_result text`;
    // Desde el 20 dic 2026 (v0.5.2): el PRIMER momio con el que vimos el pick (y su
    // etiqueta), para medir CLV: ¿lo agarramos a mejor precio que el último antes del
    // partido (side_odds / total_odds, que se congelan al empezar)? Si el pick cambia
    // de lado o de línea, se vuelve a apuntar desde ahí.
    await sql`ALTER TABLE predictions
      ADD COLUMN IF NOT EXISTS side_first_label text, ADD COLUMN IF NOT EXISTS side_first_odds smallint,
      ADD COLUMN IF NOT EXISTS total_first_label text, ADD COLUMN IF NOT EXISTS total_first_odds smallint`;
    // Arreglo: algunos partidos (aplazados o que ESPN marcó raro) se calificaron
    // ANTES de jugarse, con 0-0. Una calificación hecha antes del inicio no puede
    // ser real: se borra y se vuelve a calificar cuando de verdad termine.
    await sql`UPDATE predictions SET result = NULL, hit = NULL, home_score = NULL, away_score = NULL,
      side_result = NULL, total_result = NULL, spread_result = NULL, settled_at = NULL
      WHERE settled_at IS NOT NULL AND settled_at < kickoff`;

    // Tracker de apuestas (Fase 4).
    await sql`
      CREATE TABLE IF NOT EXISTS bets (
        id          serial        PRIMARY KEY,
        created_at  timestamptz   NOT NULL DEFAULT now(),
        league_id   text,
        event_id    text,
        kickoff     timestamptz,
        match       text          NOT NULL,
        selection   text          NOT NULL,
        odds_input  text          NOT NULL,
        odds        numeric(8,3)  NOT NULL,
        model_prob  numeric(5,4),
        stake       numeric(12,2) NOT NULL,
        status      text          NOT NULL DEFAULT 'pendiente',
        profit      numeric(12,2) NOT NULL DEFAULT 0,
        settled_at  timestamptz,
        alert       text,
        source      text          NOT NULL DEFAULT 'app'
      )`;
    await sql`CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value text NOT NULL)`;

    // SPA de Playdoit (3 dic 2026, ver lib/spa.ts y lib/spa-tracker.ts). Una fila por partido de fútbol:
    //   *_prob = % de que ese equipo se ponga 1 gol arriba en algún momento (final) y *_raw (sin calibración)
    //   *_odds = momio americano del SPA que escribiste de Playdoit (puede quedar vacío)
    //   rec_* = lo que recomendaba la app justo antes del partido (favorito o contrario)
    //   *_led = si de verdad estuvo arriba alguna vez (se llena al terminar)
    await sql`
      CREATE TABLE IF NOT EXISTS spa (
        league_id  text        NOT NULL,
        event_id   text        NOT NULL,
        kickoff    timestamptz NOT NULL,
        home       text        NOT NULL,
        away       text        NOT NULL,
        home_prob  smallint,
        away_prob  smallint,
        home_raw   smallint,
        away_raw   smallint,
        home_odds  smallint,
        away_odds  smallint,
        rec_side   text,
        rec_kind   text,
        home_led   boolean,
        away_led   boolean,
        settled_at timestamptz,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (league_id, event_id)
      )`;

    // Picks manuales (plan v0.5, punto 5; ver lib/manual-picks.ts). Tus picks propios, sin dinero,
    // para comparar tu % de aciertos contra el del modelo.
    //   market = "ml" | "spread" | "total" | "prop" | "otro"
    //   side   = "home" | "away" | "draw" | "over" | "under" (vacío en prop/otro)
    //   result = "win" | "lose" | "push" (vacío mientras no termina)
    await sql`
      CREATE TABLE IF NOT EXISTS manual_picks (
        id          serial       PRIMARY KEY,
        created_at  timestamptz  NOT NULL DEFAULT now(),
        sport       text         NOT NULL,
        league_id   text,
        event_id    text,
        kickoff     timestamptz,
        match       text         NOT NULL,
        market      text         NOT NULL,
        side        text,
        line        real,
        pick        text         NOT NULL,
        odds_input  text         NOT NULL,
        odds        numeric(8,3) NOT NULL,
        reason      text,
        result      text,
        settled_at  timestamptz
      )`;

    // Tracker de props (v0.5.2, punto 7; ver lib/props/tracker.ts). Una fila por prop de "Props del día":
    //   row_key = "mercado-idJugador|idJugador-idProp"; prop_key = "idJugador-idProp" (para calificar)
    //   prob = % final (mezcla con la casa si había momio); model_prob = % del modelo solo
    //   actual = lo que hizo de verdad; result = "win" | "lose" | "push" | "void" (no jugó / se canceló)
    await sql`
      CREATE TABLE IF NOT EXISTS prop_picks (
        league_id    text        NOT NULL,
        event_id     text        NOT NULL,
        row_key      text        NOT NULL,
        prop_key     text        NOT NULL,
        sport        text        NOT NULL,
        market       text        NOT NULL,
        market_label text        NOT NULL,
        player       text        NOT NULL,
        team         text,
        kickoff      timestamptz NOT NULL,
        line         real        NOT NULL,
        side         text        NOT NULL,
        odds         smallint,
        prob         smallint    NOT NULL,
        model_prob   real,
        edge         real,
        review       boolean,
        actual       real,
        result       text,
        settled_at   timestamptz,
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (league_id, event_id, row_key)
      )`;
  })().catch((err) => {
    schemaReady = null; // si falló, que lo vuelva a intentar la próxima vez
    throw err;
  });
  return schemaReady;
}
