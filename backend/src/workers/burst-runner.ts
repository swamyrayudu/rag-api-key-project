import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import type { DocumentRepository } from "../repositories/document.repository.ts";
import type { BullDocumentQueue } from "../services/document-queue.service.ts";
import type { DocumentProcessor } from "../services/document-processor.service.ts";
import type { Logger } from "../utils/logger.ts";
import { sleep } from "../utils/retry.ts";
import { createDocumentWorker } from "./document.worker.ts";

const LOCK_KEY = "ragflow:worker-burst";
const CHECK_EVERY_MS = 2000;
/** Extra lock time for the last batch to finish after the budget is used up. */
const GRACE_MS = 110_000;
const RELEASE_LOCK = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) end return 0`;

interface BurstDeps {
  connect: () => Redis;
  queue: BullDocumentQueue;
  documents: DocumentRepository;
  processor: DocumentProcessor;
  logger: Logger;
  budgetMs: number;
}

/**
 * Runs the worker for a limited time, because serverless functions cannot run one forever.
 * A Redis lock allows one burst at a time, so uploads from many people do not multiply Gemini calls.
 */
export async function runBurst(deps: BurstDeps): Promise<"ran" | "already-running"> {
  const connection = deps.connect();
  const lockId = randomUUID();
  try {
    const locked = await connection.set(LOCK_KEY, lockId, "PX", deps.budgetMs + GRACE_MS, "NX");
    if (!locked) return "already-running";
    try {
      await drainQueue(deps, connection);
    } finally {
      await connection.eval(RELEASE_LOCK, 1, LOCK_KEY, lockId);
    }
    return "ran";
  } finally {
    connection.disconnect();
  }
}

async function drainQueue(deps: BurstDeps, connection: Redis) {
  const deadline = Date.now() + deps.budgetMs;
  // Put back anything the database says is unfinished but Redis no longer knows about.
  const pending = await deps.documents.listPendingIds();
  if (pending.length > 0) await deps.queue.addMany(pending);

  const worker = createDocumentWorker({ ...deps, connection, shouldPause: () => Date.now() >= deadline });
  try {
    while (Date.now() < deadline && (await deps.queue.hasWorkBefore(deadline))) {
      await sleep(CHECK_EVERY_MS);
    }
  } finally {
    await worker.close(); // waits for the running job to finish or pause
  }
}
