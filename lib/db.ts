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
  })().catch((err) => {
    schemaReady = null; // si falló, que lo vuelva a intentar la próxima vez
    throw err;
  });
  return schemaReady;
}
