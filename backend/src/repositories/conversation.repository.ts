import { and, asc, desc, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  conversations,
  knowledgeBases,
  messages,
  type Conversation,
  type Message,
  type MessageSource,
} from "../db/schema.ts";

export interface Exchange {
  question: string;
  askedAt: Date;
  answer: string;
  sources: MessageSource[];
}

export class ConversationRepository {
  constructor(private readonly db: Database) {}

  list(userId: string) {
    return this.db
      .select({
        id: conversations.id,
        knowledgeBaseId: conversations.knowledgeBaseId,
        knowledgeBaseName: knowledgeBases.name,
        title: conversations.title,
        createdAt: conversations.createdAt,
      })
      .from(conversations)
      .innerJoin(knowledgeBases, eq(knowledgeBases.id, conversations.knowledgeBaseId))
      .where(eq(conversations.userId, userId))
      .orderBy(desc(conversations.createdAt));
  }

  async find(userId: string, id: string): Promise<Conversation | undefined> {
    return (await this.db.select().from(conversations).where(this.owned(userId, id)))[0];
  }

  listMessages(conversationId: string): Promise<Message[]> {
    return this.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(asc(messages.createdAt));
  }

  async listRecentMessages(conversationId: string, limit: number): Promise<Message[]> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(limit);
    return rows.reverse();
  }

  createWithExchange(
    data: { userId: string; knowledgeBaseId: string; title: string },
    exchange: Exchange,
  ): Promise<{ conversation: Conversation; messages: Message[] }> {
    return this.db.transaction(async (tx) => {
      const [conversation] = await tx.insert(conversations).values(data).returning();
      return {
        conversation: conversation!,
        messages: await insertExchange(tx, conversation!.id, exchange),
      };
    });
  }

  addExchange(conversationId: string, exchange: Exchange): Promise<Message[]> {
    return insertExchange(this.db, conversationId, exchange);
  }

  async rename(userId: string, id: string, title: string): Promise<Conversation | undefined> {
    return (await this.db.update(conversations).set({ title }).where(this.owned(userId, id)).returning())[0];
  }

  async delete(userId: string, id: string): Promise<boolean> {
    return (await this.db.delete(conversations).where(this.owned(userId, id)).returning()).length > 0;
  }

  private owned(userId: string, id: string) {
    return and(eq(conversations.id, id), eq(conversations.userId, userId));
  }
}

/** Question and answer are saved together, so a failed answer never leaves half a conversation. */
function insertExchange(db: Pick<Database, "insert">, conversationId: string, exchange: Exchange) {
  // Explicit times: rows written by one statement would otherwise share a timestamp and lose their order.
  const answeredAt = new Date(Math.max(Date.now(), exchange.askedAt.getTime() + 1));
  return db
    .insert(messages)
    .values([
      { conversationId, role: "user", content: exchange.question, createdAt: exchange.askedAt },
      {
        conversationId,
        role: "assistant",
        content: exchange.answer,
        sources: exchange.sources,
        createdAt: answeredAt,
      },
    ])
    .returning();
}
