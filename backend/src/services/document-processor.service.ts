import type { DocumentRow } from "../db/schema.ts";
import type { ChunkRepository } from "../repositories/chunk.repository.ts";
import type { DocumentRepository } from "../repositories/document.repository.ts";
import type { Logger } from "../utils/logger.ts";
import { sleep } from "../utils/retry.ts";
import { chunkPages, type ChunkOptions } from "../utils/text-chunker.ts";
import type { Embedder } from "./gemini.service.ts";
import { extractPdfPages } from "./pdf.service.ts";
import type { FileStorage } from "./storage.service.ts";

/** done = searchable now, paused = out of time and will continue later, gone = deleted meanwhile. */
export type ProcessOutcome = "done" | "paused" | "gone";

interface ProcessorOptions extends ChunkOptions {
  batchSize: number;
  batchDelayMs: number;
}

/** Extract -> chunk -> embed -> store. Safe to run again at any point: finished chunks are kept. */
export class DocumentProcessor {
  constructor(
    private readonly documents: DocumentRepository,
    private readonly chunks: ChunkRepository,
    private readonly storage: FileStorage,
    private readonly embedder: Embedder,
    private readonly logger: Logger,
    private readonly options: ProcessorOptions,
  ) {}

  async process(documentId: string, shouldPause: () => boolean = () => false): Promise<ProcessOutcome> {
    const document = await this.documents.findForProcessing(documentId);
    if (!document) return "gone";
    if (document.status === "completed") return "done";
    try {
      await this.documents.setStatus(documentId, "processing");
      return await this.run(document, shouldPause);
    } catch (err) {
      // The user may delete the document while we work on it. Then the failure does not matter.
      if (!(await this.documents.findForProcessing(documentId))) return "gone";
      throw err;
    }
  }

  private async run(document: DocumentRow, shouldPause: () => boolean): Promise<ProcessOutcome> {
    const file = await this.storage.download(document.storagePath);
    if (!file) throw new Error("The stored PDF is missing");

    const chunks = chunkPages(await extractPdfPages(file), this.options);

    const saved = await this.chunks.listContents(document.id);
    const reusable = new Set<number>();
    const outdated: number[] = [];
    for (const { chunkIndex, content } of saved) {
      if (chunks[chunkIndex]?.content === content) reusable.add(chunkIndex);
      else outdated.push(chunkIndex);
    }
    await this.chunks.deleteByIndex(document.id, outdated);
    const missing = chunks.filter((c) => !reusable.has(c.chunkIndex));

    const { batchSize, batchDelayMs } = this.options;
    for (let i = 0; i < missing.length; i += batchSize) {
      if (shouldPause()) return "paused";
      if (i > 0) await sleep(batchDelayMs); // stay below the requests-per-minute limit
      const batch = missing.slice(i, i + batchSize);
      const embeddings = await this.embedder.embedDocuments(batch.map((c) => c.content));
      await this.chunks.insert(
        batch.map((chunk, n) => ({
          ...chunk,
          documentId: document.id,
          knowledgeBaseId: document.knowledgeBaseId,
          embedding: embeddings[n]!,
        })),
      );
    }

    await this.documents.setStatus(document.id, "completed");
    this.logger.info(
      { documentId: document.id, chunks: chunks.length, reused: reusable.size },
      "Document processed",
    );
    return "done";
  }
}
