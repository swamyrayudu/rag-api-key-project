import { and, count, desc, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { documents, knowledgeBases, type KnowledgeBase } from "../db/schema.ts";

export type KnowledgeBaseSummary = KnowledgeBase & { documentCount: number };

export class KnowledgeBaseRepository {
  constructor(private readonly db: Database) {}

  list(userId: string): Promise<KnowledgeBaseSummary[]> {
    return this.db
      .select({
        id: knowledgeBases.id,
        userId: knowledgeBases.userId,
        name: knowledgeBases.name,
        description: knowledgeBases.description,
        createdAt: knowledgeBases.createdAt,
        documentCount: count(documents.id),
      })
      .from(knowledgeBases)
      .leftJoin(documents, eq(documents.knowledgeBaseId, knowledgeBases.id))
      .where(eq(knowledgeBases.userId, userId))
      .groupBy(knowledgeBases.id)
      .orderBy(desc(knowledgeBases.createdAt));
  }

  async find(userId: string, id: string): Promise<KnowledgeBase | undefined> {
    return (await this.db.select().from(knowledgeBases).where(this.owned(userId, id)))[0];
  }

  async create(data: { userId: string; name: string; description?: string | null }): Promise<KnowledgeBase> {
    return (await this.db.insert(knowledgeBases).values(data).returning())[0]!;
  }

  async update(
    userId: string,
    id: string,
    data: { name?: string; description?: string | null },
  ): Promise<KnowledgeBase | undefined> {
    return (await this.db.update(knowledgeBases).set(data).where(this.owned(userId, id)).returning())[0];
  }

  async delete(userId: string, id: string): Promise<void> {
    await this.db.delete(knowledgeBases).where(this.owned(userId, id));
  }

  private owned(userId: string, id: string) {
    return and(eq(knowledgeBases.id, id), eq(knowledgeBases.userId, userId));
  }
}
