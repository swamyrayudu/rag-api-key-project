import { createClient } from "@supabase/supabase-js";
import { waitUntil } from "@vercel/functions";
import { createApp } from "./app.ts";
import { GOOGLE_CALLBACK_PATH } from "./config/constants.ts";
import type { Env } from "./config/env.ts";
import { createRedis } from "./config/redis.ts";
import { AuthController } from "./controllers/auth.controller.ts";
import { ConversationController } from "./controllers/conversation.controller.ts";
import { DocumentController } from "./controllers/document.controller.ts";
import { InternalController } from "./controllers/internal.controller.ts";
import { KnowledgeBaseController } from "./controllers/knowledge-base.controller.ts";
import { createDatabase, type Database } from "./db/client.ts";
import { createRateLimiters, type RateLimiters } from "./middleware/rate-limit.ts";
import { ChunkRepository } from "./repositories/chunk.repository.ts";
import { ConversationRepository } from "./repositories/conversation.repository.ts";
import { DocumentRepository } from "./repositories/document.repository.ts";
import { KnowledgeBaseRepository } from "./repositories/knowledge-base.repository.ts";
import { UserRepository } from "./repositories/user.repository.ts";
import { AccountService } from "./services/account.service.ts";
import { RedisAnswerCache, type AnswerCache } from "./services/answer-cache.service.ts";
import { AnswerService } from "./services/answer.service.ts";
import { AuthService } from "./services/auth.service.ts";
import { ConversationService } from "./services/conversation.service.ts";
import { DocumentProcessor } from "./services/document-processor.service.ts";
import { BullDocumentQueue, type DocumentQueue } from "./services/document-queue.service.ts";
import { DocumentService } from "./services/document.service.ts";
import { GeminiService, type AnswerGenerator, type Embedder } from "./services/gemini.service.ts";
import { GoogleOAuthService, type GoogleOAuth } from "./services/google-oauth.service.ts";
import { KnowledgeBaseService } from "./services/knowledge-base.service.ts";
import { RetrievalService } from "./services/retrieval.service.ts";
import { SupabaseStorage, type FileStorage } from "./services/storage.service.ts";
import { TokenService } from "./services/token.service.ts";
import { createLogger, type Logger } from "./utils/logger.ts";
import { runBurst } from "./workers/burst-runner.ts";

/** Everything that talks to the outside world. Tests replace these. */
export interface Infrastructure {
  db: Database;
  storage: FileStorage;
  embedder: Embedder;
  generator: AnswerGenerator;
  answerCache: AnswerCache;
  google: GoogleOAuth;
  queue: DocumentQueue;
  limits: RateLimiters;
  logger: Logger;
}

export function createProcessor(env: Env, infra: Pick<Infrastructure, "db" | "storage" | "embedder" | "logger">) {
  return new DocumentProcessor(
    new DocumentRepository(infra.db),
    new ChunkRepository(infra.db),
    infra.storage,
    infra.embedder,
    infra.logger,
    {
      size: env.CHUNK_SIZE,
      overlap: env.CHUNK_OVERLAP,
      batchSize: env.EMBEDDING_BATCH_SIZE,
      batchDelayMs: env.EMBEDDING_BATCH_DELAY_MS,
    },
  );
}

export function buildApp(env: Env, infra: Infrastructure) {
  const { db, storage, logger, queue } = infra;
  const users = new UserRepository(db);
  const documents = new DocumentRepository(db);
  const tokens = new TokenService(env.JWT_SECRET, env.JWT_EXPIRES_IN_SECONDS);

  const authService = new AuthService(users, tokens, infra.google);
  const knowledgeBases = new KnowledgeBaseService(new KnowledgeBaseRepository(db), documents, storage);
  const documentService = new DocumentService(
    documents,
    knowledgeBases,
    storage,
    queue,
    tokens,
    logger,
    env.MAX_PDF_SIZE_MB * 1024 * 1024,
  );
  const retrieval = new RetrievalService(new ChunkRepository(db), infra.embedder, {
    topK: env.RETRIEVAL_TOP_K,
    minSimilarity: env.RETRIEVAL_MIN_SIMILARITY,
  });
  const conversations = new ConversationService(
    new ConversationRepository(db),
    knowledgeBases,
    new AnswerService(retrieval, infra.generator, documents, infra.answerCache),
  );

  return createApp({
    logger,
    authService,
    limits: infra.limits,
    auth: new AuthController(
      authService,
      new AccountService(users, documents, storage),
      logger,
      env.JWT_EXPIRES_IN_SECONDS,
      env.APP_URL.startsWith("https://"),
    ),
    knowledgeBases: new KnowledgeBaseController(knowledgeBases),
    documents: new DocumentController(documentService),
    conversations: new ConversationController(conversations),
    internal: new InternalController(queue, env.CRON_SECRET),
  });
}

export function createStorage(env: Env) {
  return new SupabaseStorage(
    createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  );
}

export function createGemini(env: Env) {
  return new GeminiService({
    apiKey: env.GEMINI_API_KEY,
    chatModel: env.GEMINI_LLM_MODEL,
    fallbackChatModel: env.GEMINI_LLM_FALLBACK_MODEL,
    embeddingModel: env.GEMINI_EMBEDDING_MODEL,
    maxOutputTokens: env.GEMINI_MAX_OUTPUT_TOKENS,
  });
}

/** Do not check for waiting work more often than this per server instance. */
const WAKE_INTERVAL_MS = 5000;

/** Connects the real services: Supabase, Redis, Gemini and Google. */
export function createProductionContainer(env: Env) {
  const logger = createLogger(env.LOG_LEVEL);
  const database = createDatabase(env.DATABASE_URL);
  const redis = createRedis(env.REDIS_URL, "request", logger);
  const storage = createStorage(env);
  const gemini = createGemini(env);
  const documents = new DocumentRepository(database.db);
  const processor = createProcessor(env, { db: database.db, storage, embedder: gemini, logger });
  const connectWorkerRedis = () => createRedis(env.REDIS_URL, "worker", logger);

  let burst: Promise<unknown> | null = null;
  let lastWake = 0;
  const wake = () => {
    if (env.WORKER_MODE === "external" || burst || Date.now() - lastWake < WAKE_INTERVAL_MS) return;
    lastWake = Date.now();
    burst = runBurst({
      connect: connectWorkerRedis,
      queue,
      documents,
      processor,
      logger,
      budgetMs: env.WORKER_BURST_SECONDS * 1000,
    })
      .catch((err: unknown) => logger.error({ err }, "Document processing burst failed"))
      .finally(() => (burst = null));
    // Lets Vercel send the response now while the function keeps working.
    waitUntil(burst);
  };
  const queue: BullDocumentQueue = new BullDocumentQueue(redis, wake);

  const app = buildApp(env, {
    db: database.db,
    storage,
    embedder: gemini,
    generator: gemini,
    answerCache: new RedisAnswerCache(redis, logger),
    google: new GoogleOAuthService(
      env.GOOGLE_CLIENT_ID,
      env.GOOGLE_CLIENT_SECRET,
      `${env.APP_URL}${GOOGLE_CALLBACK_PATH}`,
    ),
    queue,
    limits: createRateLimiters(redis),
    logger,
  });

  return {
    app,
    logger,
    queue,
    documents,
    processor,
    connectWorkerRedis,
    async close() {
      await burst;
      await queue.queue.close();
      redis.disconnect();
      await database.close();
    },
  };
}
