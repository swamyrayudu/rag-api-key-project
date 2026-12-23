import { randomUUID } from "node:crypto";
import type { DocumentRow } from "../db/schema.ts";
import type { DocumentRepository } from "../repositories/document.repository.ts";
import type { RequestUploadInput } from "../schemas/document.schemas.ts";
import { AppError, badRequest, conflict, notFound } from "../utils/errors.ts";
import type { Logger } from "../utils/logger.ts";
import type { DocumentQueue } from "./document-queue.service.ts";
import type { KnowledgeBaseService } from "./knowledge-base.service.ts";
import type { FileStorage } from "./storage.service.ts";
import type { TokenService } from "./token.service.ts";

const PDF_SIGNATURE = "%PDF-";
/** PDF readers accept a little junk before the signature, so look at the first kilobyte. */
const SIGNATURE_WINDOW = 1024;

/** What the browser gets to see: no storage paths. */
export type PublicDocument = Omit<DocumentRow, "storagePath" | "userId">;

const toPublic = (d: DocumentRow): PublicDocument => ({
  id: d.id,
  knowledgeBaseId: d.knowledgeBaseId,
  filename: d.filename,
  fileSize: d.fileSize,
  status: d.status,
  errorMessage: d.errorMessage,
  createdAt: d.createdAt,
});

export class DocumentService {
  constructor(
    private readonly documents: DocumentRepository,
    private readonly knowledgeBases: KnowledgeBaseService,
    private readonly storage: FileStorage,
    private readonly queue: DocumentQueue,
    private readonly tokens: TokenService,
    private readonly logger: Logger,
    private readonly maxFileBytes: number,
  ) {}

  /**
   * Step 1 of an upload: check the request and hand out a one-time URL.
   * The signed ticket remembers what was agreed, so nothing is stored until a real file arrives.
   */
  async requestUpload(userId: string, knowledgeBaseId: string, input: RequestUploadInput) {
    await this.knowledgeBases.get(userId, knowledgeBaseId);
    this.assertSize(input.fileSize);
    const documentId = randomUUID();
    // The path never contains user input, so a file name cannot escape the user's folder.
    const storagePath = `${userId}/${documentId}.pdf`;
    const ticket = { sub: userId, documentId, knowledgeBaseId, filename: input.filename, storagePath };
    return {
      uploadUrl: await this.storage.createUploadUrl(storagePath),
      ticket: this.tokens.signUploadTicket(ticket),
    };
  }

  /** Step 2: check the file that really arrived, save it, and queue it. */
  async completeUpload(userId: string, ticketToken: string): Promise<PublicDocument> {
    const ticket = this.tokens.verifyUploadTicket(ticketToken);
    if (!ticket || ticket.sub !== userId) throw badRequest("This upload has expired. Please upload the file again.");
    await this.knowledgeBases.get(userId, ticket.knowledgeBaseId);

    const existing = await this.documents.find(userId, ticket.documentId);
    if (existing) return toPublic(existing);

    const fileSize = await this.storage.getSize(ticket.storagePath);
    if (fileSize === null) throw badRequest("The file did not finish uploading. Please try again.");
    try {
      this.assertSize(fileSize);
      const start = Buffer.from(await this.storage.readStart(ticket.storagePath, SIGNATURE_WINDOW));
      if (!start.includes(PDF_SIGNATURE)) throw new AppError(415, "NOT_A_PDF", "This file is not a valid PDF.");
    } catch (err) {
      if (err instanceof AppError) await this.storage.remove([ticket.storagePath]);
      throw err;
    }

    const document = await this.documents.createOnce({
      id: ticket.documentId,
      userId,
      knowledgeBaseId: ticket.knowledgeBaseId,
      filename: ticket.filename,
      storagePath: ticket.storagePath,
      fileSize,
    });
    if (!document) throw notFound("Document");
    await this.enqueue(document.id);
    return toPublic(document);
  }

  async list(userId: string, knowledgeBaseId?: string): Promise<PublicDocument[]> {
    if (knowledgeBaseId) await this.knowledgeBases.get(userId, knowledgeBaseId);
    const rows = await this.documents.list(userId, knowledgeBaseId);
    // Continues work left over from a burst that ran out of time (or a Redis outage).
    if (rows.some(isPending)) this.queue.wake();
    return rows.map(toPublic);
  }

  async get(userId: string, id: string): Promise<PublicDocument> {
    return toPublic(await this.findOwned(userId, id));
  }

  async retry(userId: string, id: string): Promise<PublicDocument> {
    await this.findOwned(userId, id);
    const document = await this.documents.resetFailed(userId, id);
    if (!document) throw conflict("Only failed documents can be retried.");
    await this.enqueue(id);
    return toPublic(document);
  }

  /** A job that is already running notices the missing row and stops by itself. */
  async delete(userId: string, id: string): Promise<void> {
    const document = await this.findOwned(userId, id);
    await this.storage.remove([document.storagePath]);
    await this.documents.delete(userId, id);
  }

  private async findOwned(userId: string, id: string) {
    const document = await this.documents.find(userId, id);
    if (!document) throw notFound("Document");
    return document;
  }

  /** The file is already saved, so a queue outage only delays work: wake() re-queues pending documents. */
  private async enqueue(id: string) {
    try {
      await this.queue.add(id);
    } catch (err) {
      this.logger.error({ err, documentId: id }, "Could not queue the document; it will be picked up later");
    }
    this.queue.wake();
  }

  private assertSize(bytes: number) {
    if (bytes > this.maxFileBytes) {
      const mb = Math.floor(this.maxFileBytes / 1024 / 1024);
      throw new AppError(413, "TOO_LARGE", `PDFs can be up to ${mb} MB.`);
    }
  }
}

const isPending = (d: DocumentRow) => d.status === "uploaded" || d.status === "processing";
