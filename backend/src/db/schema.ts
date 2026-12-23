import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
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

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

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

export type User = typeof users.$inferSelect;
export type KnowledgeBase = typeof knowledgeBases.$inferSelect;
export type DocumentRow = typeof documents.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type Message = typeof messages.$inferSelect;
