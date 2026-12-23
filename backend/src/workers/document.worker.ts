import { DelayedError, UnrecoverableError, Worker, type Job } from "bullmq";
import type { Redis } from "ioredis";
import { DOCUMENT_QUEUE } from "../config/constants.ts";
import type { DocumentRepository } from "../repositories/document.repository.ts";
import type { DocumentJob } from "../services/document-queue.service.ts";
import type { DocumentProcessor } from "../services/document-processor.service.ts";
import { GeminiError } from "../services/gemini.service.ts";
import { UnprocessableDocumentError } from "../utils/errors.ts";
import type { Logger } from "../utils/logger.ts";

interface WorkerDeps {
  /** Must be created with maxRetriesPerRequest: null, as BullMQ requires. */
  connection: Redis;
  processor: DocumentProcessor;
  documents: DocumentRepository;
  logger: Logger;
  /** Tells the running job to stop at the next safe point. */
  shouldPause: () => boolean;
}

const GENERIC_FAILURE = "Processing failed because of a technical problem. Please press Retry.";

/** The same worker is used by short bursts on Vercel and by the permanent "npm run worker" process. */
export function createDocumentWorker(deps: WorkerDeps): Worker<DocumentJob> {
  const { processor, documents, logger } = deps;

  const worker = new Worker<DocumentJob>(
    DOCUMENT_QUEUE,
    async (job, token) => {
      try {
        const outcome = await processor.process(job.data.documentId, deps.shouldPause);
        if (outcome !== "paused") return outcome;
      } catch (err) {
        if (!isFinalFailure(err, job)) {
          logger.warn({ err, documentId: job.data.documentId, attempt: job.attemptsMade + 1 }, "Will retry document");
          throw err;
        }
        logger.error({ err, documentId: job.data.documentId }, "Document failed");
        await documents.setStatus(job.data.documentId, "failed", failureMessage(err));
        throw new UnrecoverableError(err instanceof Error ? err.message : String(err));
      }
      // Out of time: back into the queue without using up one of the job's attempts.
      await job.moveToDelayed(Date.now() + 1000, token);
      throw new DelayedError();
    },
    {
      connection: deps.connection,
      concurrency: 1, // one document at a time keeps us inside Gemini's free-tier limits
      // A function that is killed leaves its job "stalled". Allow a few of those before giving up.
      maxStalledCount: 3,
      settings: { backoffStrategy: (attemptsMade, _type, err) => backoffDelay(attemptsMade, err) },
    },
  );

  // Reached without running our code above when a job stalls too often (for example, out of memory).
  worker.on("failed", (job, err) => {
    if (!job || !/stalled/i.test(err.message)) return;
    documents
      .setStatus(job.data.documentId, "failed", GENERIC_FAILURE)
      .catch((e: unknown) => logger.error({ err: e }, "Could not record the stalled document"));
  });
  worker.on("error", (err) => logger.error({ err }, "Worker error"));
  return worker;
}

export function isFinalFailure(err: unknown, job: Pick<Job, "attemptsMade" | "opts">): boolean {
  if (err instanceof UnprocessableDocumentError) return true;
  if (err instanceof GeminiError && !err.isTemporary) return true;
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

/** 15 s, 30 s, 60 s... up to 5 minutes, or longer when Gemini asks for it. */
export function backoffDelay(attemptsMade: number, err?: Error): number {
  const requested = err instanceof GeminiError ? err.retryAfterMs : 0;
  return Math.max(requested, Math.min(15_000 * 2 ** (attemptsMade - 1), 300_000));
}

/** Only messages written for users reach the user. Everything else stays in the logs. */
function failureMessage(err: unknown): string {
  return err instanceof UnprocessableDocumentError || err instanceof GeminiError ? err.message : GENERIC_FAILURE;
}
