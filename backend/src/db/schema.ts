import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
  vector,
} from "drizzle-orm/pg-core";
import { EMBEDDING_DIMENSIONS } from "../config/constants.ts";

export const documentStatus = pgEnum("document_status", [
  "uploaded",
  "processing",
  "completed",
  "failed",
]);
export const messageRole = pgEnum("message_role", ["user", "assistant"]);
/** "disabled" can be switched on again, "revoked" is final. */
export const apiKeyStatus = pgEnum("api_key_status", ["active", "disabled", "revoked"]);
export const requestStatus = pgEnum("request_status", ["success", "failed"]);
export const userRole = pgEnum("user_role", ["user", "admin"]);
export const userStatus = pgEnum("user_status", ["active", "suspended"]);
/** The same words Razorpay uses. */
export const subscriptionStatus = pgEnum("subscription_status", [
  "created",
  "authenticated",
  "active",
  "pending",
  "halted",
  "paused",
  "cancelled",
  "completed",
  "expired",
]);
/** Razorpay's test and live worlds share nothing, and a test payment must never unlock anything in the live one. */
export const paymentMode = pgEnum("payment_mode", ["test", "live"]);
export const webhookStatus = pgEnum("webhook_status", ["received", "processed", "ignored", "failed"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/** What a plan includes besides its request limits. */
export interface PlanFeatures {
  maxApiKeys: number;
  /** How far back usage charts and request logs go. */
  historyDays: number;
  prioritySupport: boolean;
  /** How long the plan continues when a renewal payment is late. */
  graceDays: number;
}

/** A passage an answer was based on. Copied into the message so history survives document deletion. */
export interface MessageSource {
  /** The [n] marker used inside the answer text. */
  citation: number;
  documentId: string;
  filename: string;
  pageNumber: number;
  excerpt: string;
  similarity: number;
}

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 100 }).notNull(),
    email: varchar("email", { length: 254 }).notNull(),
    /** Google's permanent account id ("sub"). Emails can change owner, this never does. */
    googleId: varchar("google_id", { length: 255 }).notNull().unique(),
    /** Increased by "sign out everywhere". Tokens carrying an older number stop working. */
    tokenVersion: integer("token_version").notNull().default(0),
    role: userRole("role").notNull().default("user"),
    /** A suspended account can neither sign in nor use its API keys. */
    status: userStatus("status").notNull().default("active"),
    createdAt: createdAt(),
  },
).enableRLS();

export const knowledgeBases = pgTable(
  "knowledge_bases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    description: varchar("description", { length: 1000 }),
    createdAt: createdAt(),
  },
  (t) => [
    index("knowledge_bases_user_idx").on(t.userId, t.createdAt),
    // Target of the composite foreign keys below.
    unique("knowledge_bases_id_user_unique").on(t.id, t.userId),
  ],
).enableRLS();

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    knowledgeBaseId: uuid("knowledge_base_id").notNull(),
    userId: uuid("user_id").notNull(),
    filename: varchar("filename", { length: 255 }).notNull(),
    storagePath: text("storage_path").notNull().unique(),
    fileSize: bigint("file_size", { mode: "number" }).notNull(),
    status: documentStatus("status").notNull().default("uploaded"),
    errorMessage: text("error_message"),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "documents_kb_owner_fk",
      columns: [t.knowledgeBaseId, t.userId],
      foreignColumns: [knowledgeBases.id, knowledgeBases.userId],
    }).onDelete("cascade"),
    unique("documents_id_kb_unique").on(t.id, t.knowledgeBaseId),
    index("documents_kb_idx").on(t.knowledgeBaseId, t.createdAt),
    index("documents_user_idx").on(t.userId, t.createdAt),
    index("documents_pending_idx")
      .on(t.status)
      .where(sql`${t.status} in ('uploaded', 'processing')`),
    check("documents_file_size_positive", sql`${t.fileSize} > 0`),
  ],
).enableRLS();

export const documentChunks = pgTable(
  "document_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id").notNull(),
    knowledgeBaseId: uuid("knowledge_base_id").notNull(),
    content: text("content").notNull(),
    pageNumber: integer("page_number").notNull(),
    chunkIndex: integer("chunk_index").notNull(),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "document_chunks_document_fk",
      columns: [t.documentId, t.knowledgeBaseId],
      foreignColumns: [documents.id, documents.knowledgeBaseId],
    }).onDelete("cascade"),
    // Also the safety net against a duplicate job inserting the same chunk twice.
    uniqueIndex("document_chunks_position_unique").on(t.documentId, t.chunkIndex),
    index("document_chunks_kb_idx").on(t.knowledgeBaseId),
    index("document_chunks_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
    check("document_chunks_page_positive", sql`${t.pageNumber} > 0`),
  ],
).enableRLS();

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    knowledgeBaseId: uuid("knowledge_base_id").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "conversations_kb_owner_fk",
      columns: [t.knowledgeBaseId, t.userId],
      foreignColumns: [knowledgeBases.id, knowledgeBases.userId],
    }).onDelete("cascade"),
    index("conversations_user_idx").on(t.userId, t.createdAt),
    index("conversations_kb_idx").on(t.knowledgeBaseId),
  ],
).enableRLS();

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: messageRole("role").notNull(),
    content: text("content").notNull(),
    sources: jsonb("sources").$type<MessageSource[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index("messages_conversation_idx").on(t.conversationId, t.createdAt)],
).enableRLS();

/** Keys that let other programs use the API as this user. A key is recognised by its hash. */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 80 }).notNull(),
    /** The first characters, so people can tell their keys apart. */
    keyPrefix: varchar("key_prefix", { length: 24 }).notNull(),
    /** SHA-256 of the whole key, in hex. */
    keyHash: varchar("key_hash", { length: 64 }).notNull().unique(),
    status: apiKeyStatus("status").notNull().default("active"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /** Limits of this key on the Free plan. The limits of the account always apply as well. */
    requestsPerMinute: integer("requests_per_minute"),
    requestsPerWeek: integer("requests_per_week"),
    requestsPerMonth: integer("requests_per_month"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("api_keys_user_idx").on(t.userId, t.createdAt)],
).enableRLS();

/**
 * The full keys, encrypted, so that their owner can copy them again. In a table of their own, because
 * then no other query can ever load them by accident.
 */
export const apiKeySecrets = pgTable("api_key_secrets", {
  apiKeyId: uuid("api_key_id")
    .primaryKey()
    .references(() => apiKeys.id, { onDelete: "cascade" }),
  sealedKey: text("sealed_key").notNull(),
}).enableRLS();

/**
 * One row per API request that was accepted for an answer. Quotas are counted from this, so a row is written
 * before the work starts, and deleting a key keeps its rows.
 */
export const apiUsage = pgTable(
  "api_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    apiKeyId: uuid("api_key_id").references(() => apiKeys.id, { onDelete: "set null" }),
    endpoint: varchar("endpoint", { length: 100 }).notNull(),
    requestId: varchar("request_id", { length: 40 }).notNull().unique(),
    /** Empty while the answer is being worked out, or when the server stopped halfway. */
    statusCode: integer("status_code"),
    processingTimeMs: integer("processing_time_ms"),
    /** False when the request was given back (our error) or was a repeat of an earlier one. */
    counted: boolean("counted").notNull().default(true),
    /** The day in UTC. */
    usageDate: date("usage_date").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("api_usage_user_idx").on(t.userId, t.createdAt),
    index("api_usage_key_idx").on(t.apiKeyId, t.createdAt),
  ],
).enableRLS();

/** Every API request made with a working key, also the rejected ones. Never contains questions or answers. */
export const requestLogs = pgTable(
  "request_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    apiKeyId: uuid("api_key_id").references(() => apiKeys.id, { onDelete: "set null" }),
    requestId: varchar("request_id", { length: 40 }).notNull().unique(),
    endpoint: varchar("endpoint", { length: 100 }).notNull(),
    status: requestStatus("status").notNull(),
    statusCode: integer("status_code").notNull(),
    latencyMs: integer("latency_ms").notNull(),
    errorCode: varchar("error_code", { length: 50 }),
    createdAt: createdAt(),
  },
  (t) => [
    index("request_logs_user_idx").on(t.userId, t.createdAt),
    index("request_logs_key_idx").on(t.apiKeyId, t.createdAt),
  ],
).enableRLS();

/** The only place where limits and prices are defined. Admins can change them. */
export const plans = pgTable("plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 50 }).notNull(),
  slug: varchar("slug", { length: 30 }).notNull().unique(),
  /** In the smallest unit (paise). Empty = no price yet, so it cannot be bought. */
  price: integer("price"),
  currency: varchar("currency", { length: 3 }).notNull().default("INR"),
  billingInterval: varchar("billing_interval", { length: 10 }).notNull().default("monthly"),
  requestsPerMinute: integer("requests_per_minute").notNull(),
  requestsPerWeek: integer("requests_per_week").notNull(),
  requestsPerMonth: integer("requests_per_month").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  features: jsonb("features").$type<PlanFeatures>().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}).enableRLS();

/** Razorpay plans cannot be edited, so every price a plan ever had gets its own one. */
export const razorpayPlans = pgTable(
  "razorpay_plans",
  {
    razorpayPlanId: varchar("razorpay_plan_id", { length: 40 }).primaryKey(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id),
    mode: paymentMode("mode").notNull(),
    amount: integer("amount").notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    billingInterval: varchar("billing_interval", { length: 10 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("razorpay_plans_price_unique").on(t.planId, t.mode, t.amount, t.currency, t.billingInterval)],
).enableRLS();

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id),
    mode: paymentMode("mode").notNull(),
    razorpaySubscriptionId: varchar("razorpay_subscription_id", { length: 40 }).notNull().unique(),
    razorpayPlanId: varchar("razorpay_plan_id", { length: 40 })
      .notNull()
      .references(() => razorpayPlans.razorpayPlanId),
    status: subscriptionStatus("status").notNull(),
    /** Paid billing cycles that are part of the period below. */
    paidCount: integer("paid_count").notNull().default(0),
    /** The period that was really paid for. */
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** Razorpay's page where the customer can pay or change the card. */
    shortUrl: text("short_url"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("subscriptions_user_idx").on(t.userId, t.createdAt),
    // Two clicks on "Upgrade" cannot create two subscriptions.
    uniqueIndex("subscriptions_one_open_unique")
      .on(t.userId, t.mode)
      .where(sql`${t.status} in ('created', 'authenticated', 'active', 'pending', 'halted', 'paused')`),
  ],
).enableRLS();

/** Kept without the user when an account is deleted, because payments belong in the books. No card data. */
export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, { onDelete: "set null" }),
    razorpayPaymentId: varchar("razorpay_payment_id", { length: 40 }).notNull().unique(),
    razorpayOrderId: varchar("razorpay_order_id", { length: 40 }),
    razorpayInvoiceId: varchar("razorpay_invoice_id", { length: 40 }),
    amount: integer("amount").notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    /** Razorpay's word: captured, failed, authorized, refunded. */
    status: varchar("status", { length: 20 }).notNull(),
    failureReason: varchar("failure_reason", { length: 300 }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("payments_user_idx").on(t.userId, t.createdAt),
    index("payments_subscription_idx").on(t.subscriptionId),
    index("payments_status_idx").on(t.status, t.createdAt),
  ],
).enableRLS();

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: varchar("provider", { length: 20 }).notNull(),
    providerEventId: varchar("provider_event_id", { length: 100 }).notNull(),
    eventType: varchar("event_type", { length: 60 }).notNull(),
    razorpaySubscriptionId: varchar("razorpay_subscription_id", { length: 40 }),
    processingStatus: webhookStatus("processing_status").notNull().default("received"),
    attempts: integer("attempts").notNull().default(1),
    error: varchar("error", { length: 300 }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    unique("webhook_events_provider_event_unique").on(t.provider, t.providerEventId),
    index("webhook_events_status_idx").on(t.processingStatus, t.receivedAt),
  ],
).enableRLS();

/** What we use from Google, for all users together. One row per day and model. */
export const geminiUsage = pgTable(
  "gemini_usage",
  {
    usageDate: date("usage_date").notNull(),
    model: varchar("model", { length: 100 }).notNull(),
    requests: integer("requests").notNull().default(0),
    inputTokens: bigint("input_tokens", { mode: "number" }).notNull().default(0),
    outputTokens: bigint("output_tokens", { mode: "number" }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.usageDate, t.model] })],
).enableRLS();

export type User = typeof users.$inferSelect;
export type KnowledgeBase = typeof knowledgeBases.$inferSelect;
export type DocumentRow = typeof documents.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type ApiKey = typeof apiKeys.$inferSelect;
export type Plan = typeof plans.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type Payment = typeof payments.$inferSelect;
