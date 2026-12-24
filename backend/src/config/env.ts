import { z } from "zod";

const int = (fallback: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

/**
 * Supabase's "Direct connection" address only works over IPv6, which Vercel does not have.
 * This turns it into the same database's "Transaction pooler" address, which works everywhere.
 * Any other address is left as it is.
 */
export function reachableDatabaseUrl(databaseUrl: string, poolerHost: string): string {
  if (!URL.canParse(databaseUrl)) return databaseUrl;
  const url = new URL(databaseUrl);
  const project = /^db\.([a-z0-9]+)\.supabase\.co$/.exec(url.hostname)?.[1];
  if (!project) return databaseUrl;
  url.username = `postgres.${project}`;
  url.hostname = poolerHost;
  url.port = "6543";
  return url.href;
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: int(4000, 1, 65535),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "silent"]).default("info"),

    GEMINI_API_KEY: z.string().min(1),
    GEMINI_LLM_MODEL: z.string().min(1).default("gemini-3.8-flash"),
    /** Answers when the main model is overloaded or out of quota. Same name as the main model = no backup. */
    GEMINI_LLM_FALLBACK_MODEL: z.string().min(1).default("gemini-3.5-flash-lite"),
    // gemini-embedding-2 needs a different request format and its vectors cannot be mixed with
    // gemini-embedding-001 vectors, so switching silently would break search.
    GEMINI_EMBEDDING_MODEL: z
      .string()
      .default("gemini-embedding-001")
      .refine((m) => !m.startsWith("gemini-embedding-2"), {
        message:
          "gemini-embedding-2 is not compatible with this app's stored vectors; use gemini-embedding-001",
      }),

    SUPABASE_URL: z.url(),
    SUPABASE_ANON_KEY: z.string().optional(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
    DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must start with postgresql://"),
    /** Only used when DATABASE_URL is the direct address. Shown in Supabase > Connect > Transaction pooler. */
    SUPABASE_POOLER_HOST: z.string().min(1).default("aws-1-ap-southeast-1.pooler.supabase.com"),
    REDIS_URL: z.string().regex(/^rediss?:\/\//, "must be only the address, starting with redis:// or rediss:// (without redis-cli)"),

    GOOGLE_CLIENT_ID: z.string().min(1),
    GOOGLE_CLIENT_SECRET: z.string().min(1),
    /** Public address of the site. Google sends people back here after signing in. */
    APP_URL: z.url().default("http://localhost:3000").transform((v) => v.replace(/\/+$/, "")),

    JWT_SECRET: z.string().min(32, "must be at least 32 characters"),
    JWT_EXPIRES_IN_SECONDS: int(60 * 60 * 24 * 7, 300, 60 * 60 * 24 * 30),
    CRON_SECRET: z.string().min(16).optional(),
    /** Encrypts the saved API keys. Without it JWT_SECRET is used. */
    API_KEY_ENCRYPTION_SECRET: z.string().min(32, "must be at least 32 characters").optional(),

    // Optional, and not checked here: a mistake in the payment settings must not take the whole site down.
    // See config/razorpay.ts.
    RAZORPAY_KEY_ID: z.string().trim().optional(),
    RAZORPAY_KEY_SECRET: z.string().trim().optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().trim().optional(),

    MAX_PDF_SIZE_MB: int(20, 1, 50),
    // Characters, not tokens. The upper limit keeps every chunk below the embedding model's
    // 2,048 token limit even for languages that use about one token per character.
    CHUNK_SIZE: int(1200, 200, 2000),
    CHUNK_OVERLAP: int(200, 0, 1000),
    EMBEDDING_BATCH_SIZE: int(20, 1, 100),
    EMBEDDING_BATCH_DELAY_MS: int(1500, 0, 60_000),
    RETRIEVAL_TOP_K: int(6, 1, 20),
    RETRIEVAL_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.55),
    GEMINI_MAX_OUTPUT_TOKENS: int(8192, 256, 65_536),

    WORKER_MODE: z.enum(["burst", "external"]).default("burst"),
    // The function is stopped after 300 s (see pages/api/[...path].ts). The rest is for the last batch and its retries.
    WORKER_BURST_SECONDS: int(180, 10, 600),
  })
  .refine((e) => e.CHUNK_OVERLAP < e.CHUNK_SIZE / 2, {
    path: ["CHUNK_OVERLAP"],
    message: "must be less than half of CHUNK_SIZE",
  })
  .transform((e) => ({ ...e, DATABASE_URL: reachableDatabaseUrl(e.DATABASE_URL, e.SUPABASE_POOLER_HOST) }));

export type Env = z.infer<typeof envSchema>;

/** The message lists setting names and reasons, never values. */
export class EnvError extends Error {
  override name = "EnvError";
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  // Treat "KEY=" the same as a missing key.
  const filled = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ""));
  const result = envSchema.safeParse(filled);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new EnvError(`Invalid environment variables:\n${problems.join("\n")}`);
  }
  return result.data;
}
