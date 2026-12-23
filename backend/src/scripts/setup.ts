import { createClient } from "@supabase/supabase-js";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { parseEnv } from "../config/env.ts";
import { createRedis } from "../config/redis.ts";
import { createStorage } from "../container.ts";
import { createLogger } from "../utils/logger.ts";

// Prepares Supabase and checks every connection. Safe to run as often as you like.
const env = parseEnv(process.env);
let failed = false;

async function step(name: string, run: () => Promise<string | void>) {
  try {
    const note = await run();
    console.log(`OK    ${name}${note ? ` (${note})` : ""}`);
  } catch (err) {
    failed = true;
    const reason = err instanceof Error ? (err.cause instanceof Error ? err.cause : err).message : String(err);
    console.error(`FAIL  ${name}: ${reason}`);
  }
}

const client = postgres(env.DATABASE_URL, { max: 1, prepare: false, connect_timeout: 15, onnotice: () => {} });
const db = drizzle(client);

await step("Database tables", () => migrate(db, { migrationsFolder: "backend/src/db/migrations" }));

await step("pgvector 0.8 or newer", async () => {
  const [row] = await db.execute<{ version: string }>(
    sql`select extversion as version from pg_extension where extname = 'vector'`,
  );
  const [major = 0, minor = 0] = (row?.version ?? "").split(".").map(Number);
  if (major === 0 && minor < 8) {
    throw new Error(`version is ${row?.version ?? "missing"}; upgrade Postgres in the Supabase project settings`);
  }
  return row!.version;
});

await step("Private storage bucket", () => createStorage(env).ensureBucket(env.MAX_PDF_SIZE_MB * 1024 * 1024));

if (env.SUPABASE_ANON_KEY) {
  const anon = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  await step("Public key cannot add or read users", async () => {
    // An empty table would make a read check meaningless, so try to write as well.
    const write = await anon.from("users").insert({ name: "x", email: "x", google_id: "setup-check" });
    if (!write.error) throw new Error("the public key was able to write to the users table");
    const read = await anon.from("users").select("id").limit(1);
    if (read.data?.length) throw new Error("the public key was able to read the users table");
  });
}

await step("Redis", async () => {
  const redis = createRedis(env.REDIS_URL, "request", createLogger("silent"));
  try {
    await redis.ping();
    // BullMQ loses jobs if Redis is allowed to evict keys when memory runs out.
    const policy = /maxmemory_policy:(\S+)/.exec(await redis.info("memory"))?.[1];
    if (policy && policy !== "noeviction") return `warning: eviction policy is ${policy}, turn eviction off`;
  } finally {
    redis.disconnect();
  }
});

await client.end();
process.exit(failed ? 1 : 0);
