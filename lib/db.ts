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
  })().catch((err) => {
    schemaReady = null; // si falló, que lo vuelva a intentar la próxima vez
    throw err;
  });
  return schemaReady;
}
