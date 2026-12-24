import { createClient } from "@supabase/supabase-js";
import { waitUntil } from "@vercel/functions";
import { createApp } from "./app.ts";
import { GOOGLE_CALLBACK_PATH } from "./config/constants.ts";
import type { Env } from "./config/env.ts";
import { razorpayConfig } from "./config/razorpay.ts";
import { createRedis } from "./config/redis.ts";
import { AdminController } from "./controllers/admin.controller.ts";
import { ApiKeyController } from "./controllers/api-key.controller.ts";
import { AuthController } from "./controllers/auth.controller.ts";
import { BillingController } from "./controllers/billing.controller.ts";
import { ConversationController } from "./controllers/conversation.controller.ts";
import { DocumentController } from "./controllers/document.controller.ts";
import { GatewayController } from "./controllers/gateway.controller.ts";
import { InternalController } from "./controllers/internal.controller.ts";
import { KnowledgeBaseController } from "./controllers/knowledge-base.controller.ts";
import { UsageController } from "./controllers/usage.controller.ts";
import { createDatabase, type Database } from "./db/client.ts";
import { GatewayResponder } from "./middleware/gateway-request.ts";
import { createRateLimiters, type RateLimiters } from "./middleware/rate-limit.ts";
import { AdminRepository } from "./repositories/admin.repository.ts";
import { ApiKeyRepository } from "./repositories/api-key.repository.ts";
import { ApiUsageRepository } from "./repositories/api-usage.repository.ts";
import { ChunkRepository } from "./repositories/chunk.repository.ts";
import { ConversationRepository } from "./repositories/conversation.repository.ts";
import { DocumentRepository } from "./repositories/document.repository.ts";
import { GeminiUsageRepository } from "./repositories/gemini-usage.repository.ts";
import { KnowledgeBaseRepository } from "./repositories/knowledge-base.repository.ts";
import { PlanRepository } from "./repositories/plan.repository.ts";
import { PaymentRepository } from "./repositories/payment.repository.ts";
import { SubscriptionRepository } from "./repositories/subscription.repository.ts";
import { WebhookEventRepository } from "./repositories/webhook-event.repository.ts";
import { UserRepository } from "./repositories/user.repository.ts";
import { AccountService } from "./services/account.service.ts";
import { AdminService } from "./services/admin.service.ts";
import { RedisAnswerCache, type AnswerCache } from "./services/answer-cache.service.ts";
import { AnswerService } from "./services/answer.service.ts";
import { ApiKeyService } from "./services/api-key.service.ts";
import { ApiUsageService } from "./services/api-usage.service.ts";
import { AuthService } from "./services/auth.service.ts";
import { BillingService } from "./services/billing.service.ts";
import { BillingWebhookService } from "./services/billing-webhook.service.ts";
import { ConversationService } from "./services/conversation.service.ts";
import { DocumentProcessor } from "./services/document-processor.service.ts";
import { BullDocumentQueue, type DocumentQueue } from "./services/document-queue.service.ts";
import { DocumentService } from "./services/document.service.ts";
import { EntitlementService } from "./services/entitlement.service.ts";
import { GatewayService } from "./services/gateway.service.ts";
import { GeminiService, type AnswerGenerator, type Embedder, type GeminiUsage } from "./services/gemini.service.ts";
import { GoogleOAuthService, type GoogleOAuth } from "./services/google-oauth.service.ts";
import { KnowledgeBaseService } from "./services/knowledge-base.service.ts";
import { MaintenanceService } from "./services/maintenance.service.ts";
import { QuotaService } from "./services/quota.service.ts";
import { RedisQuotaStore, type QuotaStore } from "./services/quota-store.service.ts";
import { RazorpayClient } from "./services/razorpay.service.ts";
import { RetrievalService } from "./services/retrieval.service.ts";
import { SupabaseStorage, type FileStorage } from "./services/storage.service.ts";
import { TokenService } from "./services/token.service.ts";
import { UsageReportService } from "./services/usage-report.service.ts";
import { KeyVault } from "./utils/key-vault.ts";
import { createLogger, type Logger } from "./utils/logger.ts";
import { runBurst } from "./workers/burst-runner.ts";

/** Everything that talks to the outside world. Tests replace these. */
export interface Infrastructure {
  db: Database;
  storage: FileStorage;
  embedder: Embedder;
  generator: AnswerGenerator;
  answerCache: AnswerCache;
  quotaStore: QuotaStore;
  google: GoogleOAuth;
  /** Missing when payments are not set up. */
  razorpay: RazorpayClient | null;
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
  const answers = new AnswerService(retrieval, infra.generator, documents, infra.answerCache);
  const conversations = new ConversationService(new ConversationRepository(db), knowledgeBases, answers);
  // Without payment settings nothing can be bought, but what was paid for in live mode stays valid.
  const mode = infra.razorpay?.config.mode ?? "live";
  const plans = new PlanRepository(db);
  const subscriptions = new SubscriptionRepository(db, mode);
  const entitlements = new EntitlementService(plans, subscriptions);
  const payments = new PaymentRepository(db);
  const billing = new BillingService(db, infra.razorpay, plans, subscriptions, payments, entitlements, logger);
  const webhookEvents = new WebhookEventRepository(db);
  const usageRepository = new ApiUsageRepository(db);
  const apiKeyRepository = new ApiKeyRepository(db);
  const keyVault = new KeyVault(env.API_KEY_ENCRYPTION_SECRET ?? env.JWT_SECRET);
  const apiKeyService = new ApiKeyService(apiKeyRepository, entitlements, usageRepository, keyVault, logger);
  const apiUsage = new ApiUsageService(usageRepository, logger);
  const quota = new QuotaService(infra.quotaStore, usageRepository, logger);
  const gatewayResponder = new GatewayResponder(apiUsage, quota, logger, `${env.APP_URL}/dashboard/billing`);

  return createApp({
    logger,
    authService,
    limits: infra.limits,
    auth: new AuthController(
      authService,
      new AccountService(users, documents, storage, billing),
      logger,
      env.JWT_EXPIRES_IN_SECONDS,
      env.APP_URL.startsWith("https://"),
    ),
    knowledgeBases: new KnowledgeBaseController(knowledgeBases),
    documents: new DocumentController(documentService),
    conversations: new ConversationController(conversations),
    apiKeyService,
    apiKeys: new ApiKeyController(apiKeyService),
    gatewayResponder,
    gateway: new GatewayController(
      new GatewayService(knowledgeBases, answers, apiUsage, entitlements, quota),
      gatewayResponder,
    ),
    billing: new BillingController(billing, new BillingWebhookService(infra.razorpay, webhookEvents, billing, logger)),
    usage: new UsageController(new UsageReportService(usageRepository, apiKeyRepository, entitlements, quota)),
    admin: new AdminController(
      new AdminService(
        new AdminRepository(db),
        users,
        plans,
        subscriptions,
        entitlements,
        quota,
        new GeminiUsageRepository(db),
        apiKeyService,
        logger,
      ),
      billing,
    ),
    internal: new InternalController(
      queue,
      new MaintenanceService(billing, usageRepository, webhookEvents, logger),
      env.CRON_SECRET,
    ),
  });
}

export function createStorage(env: Env) {
  return new SupabaseStorage(
    createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  );
}

export function createGemini(env: Env, onUsage?: (usage: GeminiUsage) => void) {
  return new GeminiService({
    apiKey: env.GEMINI_API_KEY,
    chatModel: env.GEMINI_LLM_MODEL,
    fallbackChatModel: env.GEMINI_LLM_FALLBACK_MODEL,
    embeddingModel: env.GEMINI_EMBEDDING_MODEL,
    maxOutputTokens: env.GEMINI_MAX_OUTPUT_TOKENS,
    onUsage,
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
  const geminiUsage = new GeminiUsageRepository(database.db);
  // Runs next to the answer and never delays or breaks it.
  const gemini = createGemini(env, (usage) =>
    waitUntil(geminiUsage.add(usage).catch((err: unknown) => logger.warn({ err }, "Could not record Gemini usage"))),
  );
  const documents = new DocumentRepository(database.db);
  const processor = createProcessor(env, { db: database.db, storage, embedder: gemini, logger });
  const razorpay = razorpayConfig(env);
  if (!razorpay) logger.info("Payments are off: the RAZORPAY_ settings are missing or incomplete");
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
    quotaStore: new RedisQuotaStore(redis),
    google: new GoogleOAuthService(
      env.GOOGLE_CLIENT_ID,
      env.GOOGLE_CLIENT_SECRET,
      `${env.APP_URL}${GOOGLE_CALLBACK_PATH}`,
    ),
    razorpay: razorpay && new RazorpayClient(razorpay),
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
