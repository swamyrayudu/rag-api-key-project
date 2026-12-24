import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/test-app.ts";

const FOLDER = "backend/src/db/migrations";
const SQL_FILE = readFileSync("docs/supabase.sql", "utf8");

/** An empty database with the parts of Supabase that the SQL file needs. */
async function emptySupabase() {
  const client = await PGlite.create({ extensions: { vector } });
  await client.exec(`
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create schema extensions;
    set search_path to public, extensions;`);
  return client;
}

/** Everything that matters about the tables, as comparable text. */
async function structure(client: PGlite): Promise<string[]> {
  const queries = [
    `select table_name, column_name, udt_name, coalesce(character_maximum_length, 0), is_nullable, column_default
       from information_schema.columns where table_schema = 'public'`,
    `select conrelid::regclass::text, conname, pg_get_constraintdef(oid) from pg_constraint
       where connamespace = 'public'::regnamespace and contype <> 'n'`,
    `select indexname, indexdef from pg_indexes where schemaname = 'public'`,
    `select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'`,
  ];
  const rows: string[] = [];
  for (const query of queries) {
    for (const row of (await client.query(query)).rows) {
      rows.push(JSON.stringify(Object.values(row as object)).replace(/public\.|extensions\./g, ""));
    }
  }
  return rows.sort();
}

describe("database setup", () => {
  let expected: string[];
  beforeAll(async () => {
    expected = await structure((await createTestDb()).client);
  });

  it("the SQL file makes the same tables as the migrations, also when it runs twice", async () => {
    const client = await emptySupabase();
    await client.exec(SQL_FILE);
    await client.exec(SQL_FILE);
    expect(await structure(client)).toEqual(expected);
    const plans = "select slug, price, requests_per_minute, requests_per_week, requests_per_month, features from plans order by slug";
    const { rows } = await client.query(plans);
    expect(rows).toEqual((await (await createTestDb()).client.query(plans)).rows);
    expect(rows).toEqual([
      expect.objectContaining({ slug: "free", price: 0, requests_per_minute: 5, requests_per_week: 50, requests_per_month: 500 }),
      expect.objectContaining({ slug: "pro", price: 39900, requests_per_minute: 30, requests_per_week: 1000, requests_per_month: 3000 }),
    ]);
  });

  it("migrations finish a database whose tables were added by hand, and keep its data", async () => {
    const client = await emptySupabase();
    await client.exec(SQL_FILE);
    await client.exec(`
      drop table api_key_secrets;
      insert into users (name, email, google_id) values ('Asha', 'asha@example.com', 'g1');
      insert into api_keys (user_id, name, key_prefix, key_hash) select id, 'Old key', 'askdoc_live_abcd', 'hash' from users;
      update plans set price = 49900, requests_per_week = 1234 where slug = 'pro';
      create schema drizzle;
      create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint);`);
    const { entries } = JSON.parse(readFileSync(`${FOLDER}/meta/_journal.json`, "utf8")) as { entries: { when: number }[] };
    for (const { when } of entries.slice(0, 2)) {
      await client.query("insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', $1)", [when]);
    }

    await migrate(drizzle(client), { migrationsFolder: FOLDER });

    expect(await structure(client)).toEqual(expected);
    expect((await client.query("select name from api_keys")).rows).toEqual([{ name: "Old key" }]);
    expect((await client.query("select price, requests_per_week from plans where slug = 'pro'")).rows).toEqual([
      { price: 49900, requests_per_week: 1234 },
    ]);
  });
});
