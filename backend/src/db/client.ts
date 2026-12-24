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
  answerBeforeNext(sql);
  return { db: drizzle(sql, { schema }) as unknown as Database, close: () => sql.end({ timeout: 5 }) };
}

/**
 * Makes every query wait for its answer before the connection is used again. By default postgres.js may send the
 * next query ahead, and Supabase's pooler sometimes loses an answer then: the request never ends.
 *
 * Returning false from "onexecute" means "send nothing after me yet". Transactions use the same option to reserve
 * their connection, so theirs must win. The setting max_pipeline: 0 looks simpler, but breaks all transactions.
 */
function answerBeforeNext(sql: postgres.Sql) {
  const send = sql.unsafe as (query: string, values?: unknown[], options?: object) => unknown; // what Drizzle calls
  const waiting = (query: string, values?: unknown[], options?: object) =>
    send(query, values, { onexecute: () => false, ...options });
  sql.unsafe = waiting as typeof sql.unsafe;
}
