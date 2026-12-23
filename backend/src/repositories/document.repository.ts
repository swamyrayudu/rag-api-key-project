import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { documents, type DocumentRow } from "../db/schema.ts";

export class DocumentRepository {
  constructor(private readonly db: Database) {}

  list(userId: string, knowledgeBaseId?: string): Promise<DocumentRow[]> {
    return this.db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.userId, userId),
          knowledgeBaseId ? eq(documents.knowledgeBaseId, knowledgeBaseId) : undefined,
        ),
      )
      .orderBy(desc(documents.createdAt));
  }

  async find(userId: string, id: string): Promise<DocumentRow | undefined> {
    return (await this.db.select().from(documents).where(this.owned(userId, id)))[0];
  }

  /** The documents that questions about this knowledge base are answered from. */
  async listSearchableIds(userId: string, knowledgeBaseId: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          eq(documents.userId, userId),
          eq(documents.knowledgeBaseId, knowledgeBaseId),
          eq(documents.status, "completed"),
        ),
      )
      .orderBy(asc(documents.id));
    return rows.map((r) => r.id);
  }

  /** Not limited to one user: only for the background worker. */
  async findForProcessing(id: string): Promise<DocumentRow | undefined> {
    return (await this.db.select().from(documents).where(eq(documents.id, id)))[0];
  }

  /** Finishing the same upload twice returns the existing row instead of failing. */
  async createOnce(data: typeof documents.$inferInsert & { id: string }): Promise<DocumentRow | undefined> {
    const [created] = await this.db.insert(documents).values(data).onConflictDoNothing().returning();
    return created ?? this.find(data.userId, data.id);
  }

  async setStatus(id: string, status: DocumentRow["status"], errorMessage: string | null = null) {
    await this.db.update(documents).set({ status, errorMessage }).where(eq(documents.id, id));
  }

  /** Only one of several simultaneous "retry" clicks succeeds. */
  async resetFailed(userId: string, id: string): Promise<DocumentRow | undefined> {
    return (
      await this.db
        .update(documents)
        .set({ status: "uploaded", errorMessage: null })
        .where(and(this.owned(userId, id), eq(documents.status, "failed")))
        .returning()
    )[0];
  }

  async listPendingIds(limit = 100): Promise<string[]> {
    const rows = await this.db
      .select({ id: documents.id })
      .from(documents)
      .where(inArray(documents.status, ["uploaded", "processing"]))
      .orderBy(asc(documents.createdAt))
      .limit(limit);
    return rows.map((r) => r.id);
  }

  async delete(userId: string, id: string): Promise<void> {
    await this.db.delete(documents).where(this.owned(userId, id));
  }

  private owned(userId: string, id: string) {
    return and(eq(documents.id, id), eq(documents.userId, userId));
  }
}
