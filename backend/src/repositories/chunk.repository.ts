import { and, cosineDistance, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { documentChunks, documents } from "../db/schema.ts";

export interface ChunkMatch {
  id: string;
  documentId: string;
  filename: string;
  pageNumber: number;
  content: string;
  /** 1 = same meaning, 0 = unrelated. */
  similarity: number;
}

export class ChunkRepository {
  constructor(private readonly db: Database) {}

  listContents(documentId: string) {
    return this.db
      .select({ chunkIndex: documentChunks.chunkIndex, content: documentChunks.content })
      .from(documentChunks)
      .where(eq(documentChunks.documentId, documentId));
  }

  async insert(rows: (typeof documentChunks.$inferInsert)[]) {
    await this.db.insert(documentChunks).values(rows).onConflictDoNothing();
  }

  async deleteByIndex(documentId: string, chunkIndexes: number[]) {
    if (chunkIndexes.length === 0) return;
    await this.db
      .delete(documentChunks)
      .where(and(eq(documentChunks.documentId, documentId), inArray(documentChunks.chunkIndex, chunkIndexes)));
  }

  /** The closest chunks inside one user's knowledge base, best match first. */
  search(params: {
    userId: string;
    knowledgeBaseId: string;
    embedding: number[];
    limit: number;
  }): Promise<ChunkMatch[]> {
    const distance = cosineDistance(documentChunks.embedding, params.embedding);
    return this.db.transaction(async (tx) => {
      // The vector index looks at all users' chunks before our filters apply. Iterative scanning keeps
      // going until enough chunks from *this* knowledge base are found (pgvector 0.8+).
      await tx.execute(sql`select set_config('hnsw.iterative_scan', 'strict_order', true)`);
      return tx
        .select({
          id: documentChunks.id,
          documentId: documentChunks.documentId,
          filename: documents.filename,
          pageNumber: documentChunks.pageNumber,
          content: documentChunks.content,
          similarity: sql<number>`1 - (${distance})`.mapWith(Number),
        })
        .from(documentChunks)
        .innerJoin(documents, eq(documents.id, documentChunks.documentId))
        .where(
          and(
            eq(documentChunks.knowledgeBaseId, params.knowledgeBaseId),
            eq(documents.userId, params.userId),
            eq(documents.status, "completed"),
          ),
        )
        .orderBy(distance)
        .limit(params.limit);
    });
  }
}
