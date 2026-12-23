import type { ChunkMatch, ChunkRepository } from "../repositories/chunk.repository.ts";
import type { Embedder } from "./gemini.service.ts";

export class RetrievalService {
  constructor(
    private readonly chunks: ChunkRepository,
    private readonly embedder: Embedder,
    private readonly options: { topK: number; minSimilarity: number },
  ) {}

  /**
   * Finds the passages closest in meaning to the question.
   * "And what does it cost?" means little on its own, so a follow-up is also searched together with the
   * question before it. Both searches share one embedding request.
   */
  async findRelevant(input: {
    userId: string;
    knowledgeBaseId: string;
    question: string;
    previousQuestion?: string;
  }): Promise<ChunkMatch[]> {
    const queries = [input.question];
    if (input.previousQuestion) queries.push(`${input.previousQuestion}\n${input.question}`);

    const best = new Map<string, ChunkMatch>();
    for (const embedding of await this.embedder.embedQueries(queries)) {
      const matches = await this.chunks.search({
        userId: input.userId,
        knowledgeBaseId: input.knowledgeBaseId,
        embedding,
        limit: this.options.topK,
      });
      for (const match of matches) {
        if (match.similarity < this.options.minSimilarity) continue;
        if (match.similarity > (best.get(match.id)?.similarity ?? -1)) best.set(match.id, match);
      }
    }
    return [...best.values()].sort((a, b) => b.similarity - a.similarity).slice(0, this.options.topK);
  }
}
