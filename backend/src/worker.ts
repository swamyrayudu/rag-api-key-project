import { parseEnv } from "./config/env.ts";
import { createProductionContainer } from "./container.ts";
import { createDocumentWorker } from "./workers/document.worker.ts";

// Optional: a permanent worker for hosts that allow one. Set WORKER_MODE=external on the web app.
const env = parseEnv({ ...process.env, WORKER_MODE: "external" });
const container = createProductionContainer(env);
const connection = container.connectWorkerRedis();
let stopping = false;

const worker = createDocumentWorker({ ...container, connection, shouldPause: () => stopping });
await container.queue.addMany(await container.documents.listPendingIds());
container.logger.info("Worker is waiting for documents");

/** Lets the current batch finish, returns the job to the queue, then exits. */
async function stop() {
  if (stopping) return;
  stopping = true;
  container.logger.info("Worker is shutting down");
  await worker.close();
  connection.disconnect();
  await container.close();
  process.exit(0);
}
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
