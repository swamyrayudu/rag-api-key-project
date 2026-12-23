import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.ts";

/** Any Drizzle Postgres database. Tests pass an in-process Postgres; production uses Supabase. */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export function createDatabase(url: string, max = 5) {
  const sql = postgres(url, {
    max,
    // Supabase's transaction pooler does not support prepared statements.
    prepare: false,
    // Give idle connections back quickly: many serverless instances share one pooler.
    idle_timeout: 20,
    connect_timeout: 10,
  });
  return { db: drizzle(sql, { schema }) as unknown as Database, close: () => sql.end({ timeout: 5 }) };
}
