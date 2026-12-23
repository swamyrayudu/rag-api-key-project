import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRedis } from "../../src/config/redis.ts";
import { DocumentRepository } from "../../src/repositories/document.repository.ts";
import { BullDocumentQueue } from "../../src/services/document-queue.service.ts";
import { runBurst } from "../../src/workers/burst-runner.ts";
import { makePdf } from "../helpers/pdf.ts";
import { createTestApp, type TestApp } from "../helpers/test-app.ts";

// Needs a real Redis that nothing else uses. Skipped unless TEST_REDIS_URL is set.
const url = process.env.TEST_REDIS_URL;

describe.skipIf(!url)("BullMQ worker with a real Redis", () => {
  let t: TestApp;
  let queue: BullDocumentQueue;
  let redis: ReturnType<typeof createRedis>;
  let agent: Awaited<ReturnType<TestApp["signIn"]>>;
  let kb: string;

  beforeAll(async () => {
    t = await createTestApp();
    redis = createRedis(url!, "request", t.logger);
    queue = new BullDocumentQueue(redis, () => {});
    agent = await t.signIn("queue");
    kb = await t.createKb(agent);
  });
  afterAll(async () => {
    await queue.queue.close();
    redis.disconnect();
    await t.close();
  });

  const burst = (budgetMs = 15_000) =>
    runBurst({
      connect: () => createRedis(url!, "worker", t.logger),
      queue,
      documents: new DocumentRepository(t.db),
      processor: t.processor,
      logger: t.logger,
      budgetMs,
    });
  const addDocument = async (file: Uint8Array): Promise<string> => (await t.upload(agent, kb, file)).body.document.id;
  const get = async (id: string) => (await agent.get(`/api/v1/documents/${id}`)).body.document;

  it("processes a document once, even if it is queued twice", async () => {
    const id = await addDocument(await makePdf(["Some text."]));
    await queue.add(id);
    await queue.add(id);
    expect(await queue.queue.getWaitingCount()).toBe(1);
    expect(await burst()).toBe("ran");
    expect((await get(id)).status).toBe("completed");
  });

  it("runs only one burst at a time, and cleans up jobs of deleted documents", async () => {
    await queue.add(randomUUID());
    expect((await Promise.all([burst(), burst()])).sort()).toEqual(["already-running", "ran"]);
    expect(await queue.queue.getJobCountByTypes("waiting", "active", "delayed", "failed")).toBe(0);
  });

  it("records a clear reason for a damaged PDF and allows a retry", async () => {
    const id = await addDocument(Buffer.from("%PDF-1.7 broken"));
    await burst(); // finds the document in the database although it was never queued
    expect(await get(id)).toMatchObject({ status: "failed", errorMessage: expect.stringMatching(/damaged/) });
    await agent.post(`/api/v1/documents/${id}/retry`).expect(202);
    await queue.add(id);
    expect(await queue.queue.getWaitingCount()).toBe(1);
    await burst();
  });
});
