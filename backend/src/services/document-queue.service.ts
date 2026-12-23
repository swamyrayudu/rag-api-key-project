import { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { DOCUMENT_QUEUE } from "../config/constants.ts";

export interface DocumentQueue {
  /** Adding a document that is already queued or running does nothing. */
  add(documentId: string): Promise<void>;
  /** Asks the worker to look for work now. Returns immediately and never fails. */
  wake(): void;
}

export interface DocumentJob {
  documentId: string;
}

const JOB_OPTIONS = {
  attempts: 6,
  backoff: { type: "gemini" }, // see backoffDelay() in document.worker.ts
  // The documents table is the lasting record. Finished jobs must leave Redis because a kept job id
  // would block a later "Retry" of the same document.
  removeOnComplete: true,
  removeOnFail: true,
};

export class BullDocumentQueue implements DocumentQueue {
  readonly queue: Queue<DocumentJob>;

  constructor(
    connection: Redis,
    private readonly onWake: () => void,
  ) {
    // Fail quickly instead of hanging the upload request when Redis is unreachable.
    this.queue = new Queue<DocumentJob>(DOCUMENT_QUEUE, { connection, skipWaitingForReady: true });
    this.queue.on("error", () => {}); // the connection logs its own errors
  }

  async add(documentId: string) {
    await this.addMany([documentId]);
  }

  /** The document id doubles as the job id, and BullMQ ignores a job id it already has. */
  async addMany(documentIds: string[]) {
    await this.queue.addBulk(
      documentIds.map((documentId) => ({
        name: "process",
        data: { documentId },
        opts: { ...JOB_OPTIONS, jobId: documentId },
      })),
    );
  }

  /** Jobs that could run before the given time. */
  async hasWorkBefore(time: number): Promise<boolean> {
    const { waiting = 0, active = 0, delayed = 0 } = await this.queue.getJobCounts("waiting", "active", "delayed");
    if (waiting + active > 0) return true;
    if (delayed === 0) return false;
    const [next] = await this.queue.getDelayed(0, 0);
    return !!next && next.timestamp + next.delay < time;
  }

  wake() {
    this.onWake();
  }
}
