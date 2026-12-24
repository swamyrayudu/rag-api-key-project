import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import RedisMock from "ioredis-mock";
import type { Redis } from "ioredis";
import request from "supertest";
import { EMBEDDING_DIMENSIONS } from "../../src/config/constants.ts";
import { parseEnv } from "../../src/config/env.ts";
import { buildApp, createProcessor } from "../../src/container.ts";
import type { Database } from "../../src/db/client.ts";
import * as schema from "../../src/db/schema.ts";
import { RazorpayClient } from "../../src/services/razorpay.service.ts";
import type { DocumentQueue } from "../../src/services/document-queue.service.ts";
import type { AnswerCache } from "../../src/services/answer-cache.service.ts";
import type { Answer } from "../../src/services/answer.service.ts";
import { normalize, type AnswerGenerator, type AnswerProgress, type Embedder, type GenerateInput } from "../../src/services/gemini.service.ts";
import type { GoogleOAuth, GoogleProfile } from "../../src/services/google-oauth.service.ts";
import { RedisQuotaStore } from "../../src/services/quota-store.service.ts";
import type { FileStorage } from "../../src/services/storage.service.ts";
import { createLogger } from "../../src/utils/logger.ts";
import { razorpayTestConfig, startFakeRazorpay } from "./fake-razorpay.ts";

export const testEnv = parseEnv({
  NODE_ENV: "test",
  GEMINI_API_KEY: "test",
  SUPABASE_URL: "http://storage.test",
  SUPABASE_SERVICE_ROLE_KEY: "test",
  DATABASE_URL: "postgres://test",
  REDIS_URL: "redis://test",
  GOOGLE_CLIENT_ID: "test",
  GOOGLE_CLIENT_SECRET: "test",
  JWT_SECRET: "test-secret-that-is-at-least-32-characters",
  CRON_SECRET: "test-cron-secret-123",
  EMBEDDING_BATCH_SIZE: "2",
  EMBEDDING_BATCH_DELAY_MS: "0",
  RETRIEVAL_MIN_SIMILARITY: "0.3",
  MAX_PDF_SIZE_MB: "1",
});

/** Real Postgres with the real pgvector extension, running inside the test process. */
export async function createTestDb() {
  const client = await PGlite.create({ extensions: { vector } });
  // Supabase databases are configured the same way.
  await client.exec(`create schema extensions; set search_path to public, extensions;`);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "backend/src/db/migrations" });
  return { db: db as unknown as Database, client };
}

export class MemoryStorage implements FileStorage {
  readonly files = new Map<string, Uint8Array>();
  async createUploadUrl(path: string) {
    return `http://storage.test/${path}?token=t`;
  }
  async getSize(path: string) {
    return this.files.get(path)?.length ?? null;
  }
  async readStart(path: string, bytes: number) {
    return this.files.get(path)!.subarray(0, bytes);
  }
  async download(path: string) {
    return this.files.get(path) ?? null;
  }
  async remove(paths: string[]) {
    for (const path of paths) this.files.delete(path);
  }
}

/** Texts that share words get similar vectors, so similarity search behaves realistically. */
export class WordEmbedder implements Embedder {
  documentBatches: string[][] = [];
  failNext: Error | null = null;
  async embedDocuments(texts: string[]) {
    if (this.failNext) {
      const err = this.failNext;
      this.failNext = null;
      throw err;
    }
    this.documentBatches.push(texts);
    return texts.map(embedWords);
  }
  async embedQueries(texts: string[]) {
    return texts.map(embedWords);
  }
}

function embedWords(text: string) {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) {
    let hash = 0;
    for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    v[hash % EMBEDDING_DIMENSIONS]! += 1;
  }
  v[0]! += 0.01; // pgvector has no cosine distance for an all-zero vector
  return normalize(v);
}

export class ScriptedGenerator implements AnswerGenerator {
  calls: GenerateInput[] = [];
  reply: string | Error = "The answer is here [1].";
  /** Thrown after the whole reply was streamed, as if the connection broke at the end. */
  breaksOff: Error | null = null;
  async generate(input: GenerateInput, progress?: AnswerProgress) {
    this.calls.push(input);
    if (this.reply instanceof Error) throw this.reply;
    for (const word of this.reply.match(/\S+\s*/g) ?? []) progress?.text(word);
    if (this.breaksOff) throw this.breaksOff;
    return this.reply;
  }
}

export class MemoryAnswerCache implements AnswerCache {
  readonly saved = new Map<string, Answer>();
  async get(key: string) {
    return this.saved.get(key) ?? null;
  }
  async set(key: string, answer: Answer) {
    this.saved.set(key, answer);
  }
}

export class FakeGoogle implements GoogleOAuth {
  profile: GoogleProfile = { googleId: "g-1", email: "a@example.com", name: "A" };
  lastExchange?: Parameters<GoogleOAuth["exchangeCode"]>[0];
  authorizationUrl(input: { state: string; nonce: string; codeChallenge: string }) {
    return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams(input)}`;
  }
  async exchangeCode(input: Parameters<GoogleOAuth["exchangeCode"]>[0]) {
    this.lastExchange = input;
    return this.profile;
  }
}

class RecordingQueue implements DocumentQueue {
  added: string[] = [];
  wakes = 0;
  fail = false;
  async add(id: string) {
    if (this.fail) throw new Error("Redis is down");
    this.added.push(id);
  }
  wake() {
    this.wakes++;
  }
}

const noLimit = (_req: unknown, _res: unknown, next: () => void) => next();

export async function createTestApp(logger = createLogger("silent")) {
  const { db, client } = await createTestDb();
  // Runs the real Lua scripts inside this process. A "db" of its own keeps test files apart.
  const redis = new RedisMock({ keyPrefix: `${randomUUID()}:` }) as unknown as Redis;
  // Its clock jumps back and forth by up to a second, so scripts get the time of this computer instead.
  const run = redis.eval.bind(redis) as (script: string, ...args: unknown[]) => Promise<unknown>;
  redis.eval = ((script: string, ...args: unknown[]) => {
    const now = Date.now();
    const time = `{'${Math.floor(now / 1000)}', '${(now % 1000) * 1000}'}`;
    return run(script.replaceAll("redis.call('TIME')", time), ...args);
  }) as typeof redis.eval;
  const razorpayServer = await startFakeRazorpay();
  const infra = {
    db,
    redis,
    quotaStore: new RedisQuotaStore(redis),
    storage: new MemoryStorage(),
    embedder: new WordEmbedder(),
    generator: new ScriptedGenerator(),
    answerCache: new MemoryAnswerCache(),
    google: new FakeGoogle(),
    queue: new RecordingQueue(),
    razorpay: new RazorpayClient(razorpayTestConfig, razorpayServer.url),
    limits: { auth: noLimit, ai: noLimit, gateway: noLimit, billing: noLimit },
    logger,
  };
  const app = buildApp(testEnv, infra);
  const processor = createProcessor(testEnv, infra);

  /** Goes through the real sign-in flow and returns a client that keeps the cookies. */
  async function signIn(name: string) {
    const agent = request.agent(app);
    infra.google.profile = { googleId: `google-${name}`, email: `${name}@example.com`, name };
    const start = await agent.get("/api/v1/auth/google");
    const state = new URL(start.headers.location!).searchParams.get("state")!;
    await agent.get("/api/auth/callback/google").query({ code: "code", state }).expect(302);
    return agent;
  }

  type Agent = Awaited<ReturnType<typeof signIn>>;

  async function createKb(agent: Agent, name = "Docs"): Promise<string> {
    return (await agent.post("/api/v1/knowledge-bases").send({ name }).expect(201)).body.knowledgeBase.id;
  }

  /** Does what the browser does: ask for a URL, put the file there, confirm. */
  async function upload(agent: Agent, kbId: string, file: Uint8Array, filename = "manual.pdf") {
    const { body } = await agent
      .post(`/api/v1/knowledge-bases/${kbId}/uploads`)
      .send({ filename, fileSize: file.length })
      .expect(201);
    infra.storage.files.set(new URL(body.uploadUrl).pathname.slice(1), file);
    return agent.post("/api/v1/uploads/complete").send({ ticket: body.ticket });
  }

  const close = async () => {
    await razorpayServer.close();
    await client.close();
  };
  return { ...infra, razorpayServer, app, client, processor, signIn, createKb, upload, close };
}

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;
