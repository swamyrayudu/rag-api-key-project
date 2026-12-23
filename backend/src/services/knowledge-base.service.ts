import type { KnowledgeBase } from "../db/schema.ts";
import type { DocumentRepository } from "../repositories/document.repository.ts";
import type { KnowledgeBaseRepository } from "../repositories/knowledge-base.repository.ts";
import type { CreateKnowledgeBaseInput, UpdateKnowledgeBaseInput } from "../schemas/knowledge-base.schemas.ts";
import { notFound } from "../utils/errors.ts";
import type { FileStorage } from "./storage.service.ts";

export class KnowledgeBaseService {
  constructor(
    private readonly repo: KnowledgeBaseRepository,
    private readonly documents: DocumentRepository,
    private readonly storage: FileStorage,
  ) {}

  list(userId: string) {
    return this.repo.list(userId);
  }

  async get(userId: string, id: string): Promise<KnowledgeBase> {
    const kb = await this.repo.find(userId, id);
    if (!kb) throw notFound("Knowledge base");
    return kb;
  }

  create(userId: string, input: CreateKnowledgeBaseInput) {
    return this.repo.create({ userId, ...input });
  }

  async update(userId: string, id: string, input: UpdateKnowledgeBaseInput) {
    const kb = await this.repo.update(userId, id, input);
    if (!kb) throw notFound("Knowledge base");
    return kb;
  }

  async delete(userId: string, id: string) {
    await this.get(userId, id);
    // Files first: if storage is down the rows stay, so the user can simply try again.
    await this.storage.remove((await this.documents.list(userId, id)).map((d) => d.storagePath));
    await this.repo.delete(userId, id);
  }
}
