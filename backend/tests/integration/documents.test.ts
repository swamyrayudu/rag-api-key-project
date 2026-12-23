import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GeminiError } from "../../src/services/gemini.service.ts";
import { makePdf } from "../helpers/pdf.ts";
import { createTestApp, type TestApp } from "../helpers/test-app.ts";

let t: TestApp;
let pdf: Uint8Array;
beforeAll(async () => {
  t = await createTestApp();
  pdf = await makePdf(["The warranty lasts 24 months.", "Returns are accepted within 30 days."]);
});
afterAll(() => t.close());
beforeEach(() => {
  t.queue.added = [];
  t.queue.fail = false;
  t.embedder.documentBatches = [];
});

const chunkCount = async (id: string) =>
  Number((await t.client.query<{ n: number }>("select count(*) n from document_chunks where document_id = $1", [id])).rows[0]!.n);

describe("knowledge bases", () => {
  it("can be created, renamed, counted and deleted with their files", async () => {
    const alice = await t.signIn("kb-owner");
    const id = await t.createKb(alice, "Old");
    await alice.patch(`/api/v1/knowledge-bases/${id}`).send({ name: "New" }).expect(200);
    await t.upload(alice, id, pdf);
    const list = (await alice.get("/api/v1/knowledge-bases")).body.knowledgeBases;
    expect(list).toMatchObject([{ id, name: "New", documentCount: 1 }]);

    const before = t.storage.files.size;
    await alice.delete(`/api/v1/knowledge-bases/${id}`).expect(204);
    expect(t.storage.files.size).toBe(before - 1);
    expect((await alice.get("/api/v1/documents")).body.documents).toEqual([]);
  });

  it("rejects bad input", async () => {
    const alice = await t.signIn("kb-owner");
    await alice.post("/api/v1/knowledge-bases").send({ name: "  " }).expect(422);
    await alice.get("/api/v1/knowledge-bases/not-a-uuid").expect(404);
    await alice.post("/api/v1/knowledge-bases").set("Content-Type", "application/json").send("{oops").expect(400);
  });
});

describe("uploads", () => {
  it("saves and queues a valid PDF once, even if confirmed twice", async () => {
    const alice = await t.signIn("uploader");
    const kb = await t.createKb(alice);
    const { body } = await alice
      .post(`/api/v1/knowledge-bases/${kb}/uploads`)
      .send({ filename: "Größe 日本.pdf", fileSize: pdf.length });
    t.storage.files.set(new URL(body.uploadUrl).pathname.slice(1), pdf);
    const first = await alice.post("/api/v1/uploads/complete").send({ ticket: body.ticket }).expect(201);
    const second = await alice.post("/api/v1/uploads/complete").send({ ticket: body.ticket }).expect(201);
    expect(first.body.document).toMatchObject({ filename: "Größe 日本.pdf", status: "uploaded", fileSize: pdf.length });
    expect(first.body.document).not.toHaveProperty("storagePath");
    expect(second.body.document.id).toBe(first.body.document.id);
    expect(t.queue.added).toEqual([first.body.document.id]);
  });

  it("rejects wrong names, wrong sizes, fake PDFs and missing files", async () => {
    const alice = await t.signIn("uploader");
    const kb = await t.createKb(alice);
    const ask = (body: object) => alice.post(`/api/v1/knowledge-bases/${kb}/uploads`).send(body);
    await ask({ filename: "virus.exe", fileSize: 10 }).expect(422);
    await ask({ filename: "../../x.pdf", fileSize: 10 }).expect(422);
    await ask({ filename: "big.pdf", fileSize: 2 * 1024 * 1024 }).expect(413);

    const { body } = await ask({ filename: "never-sent.pdf", fileSize: 10 }).expect(201);
    await alice.post("/api/v1/uploads/complete").send({ ticket: body.ticket }).expect(400);

    const files = t.storage.files.size;
    expect((await t.upload(alice, kb, Buffer.from("<html>not a pdf</html>"))).status).toBe(415);
    expect(t.storage.files.size).toBe(files); // the bad file was removed
  });

  it("measures the real file instead of trusting the size the browser claimed", async () => {
    const alice = await t.signIn("uploader");
    const kb = await t.createKb(alice);
    const { body } = await alice.post(`/api/v1/knowledge-bases/${kb}/uploads`).send({ filename: "a.pdf", fileSize: 10 });
    t.storage.files.set(new URL(body.uploadUrl).pathname.slice(1), new Uint8Array(1.5 * 1024 * 1024));
    await alice.post("/api/v1/uploads/complete").send({ ticket: body.ticket }).expect(413);
  });

  it("still accepts the document when the queue is down", async () => {
    const alice = await t.signIn("uploader");
    t.queue.fail = true;
    expect((await t.upload(alice, await t.createKb(alice), pdf)).status).toBe(201);
    const wakes = t.queue.wakes;
    await alice.get("/api/v1/documents").expect(200);
    expect(t.queue.wakes).toBe(wakes + 1); // looking at the list restarts pending work
  });
});

describe("processing", () => {
  it("stores one vector per chunk with the right page, and marks the document completed", async () => {
    const alice = await t.signIn("processor");
    const { document } = (await t.upload(alice, await t.createKb(alice), pdf)).body;
    expect(await t.processor.process(document.id)).toBe("done");
    expect((await alice.get(`/api/v1/documents/${document.id}`)).body.document.status).toBe("completed");
    const { rows } = await t.client.query(
      "select page_number, content, vector_dims(embedding) dims from document_chunks where document_id = $1 order by chunk_index",
      [document.id],
    );
    expect(rows).toEqual([
      { page_number: 1, content: "The warranty lasts 24 months.", dims: 768 },
      { page_number: 2, content: "Returns are accepted within 30 days.", dims: 768 },
    ]);
  });

  it("pauses between batches and continues without paying for finished chunks again", async () => {
    const alice = await t.signIn("processor");
    const five = await makePdf(["Page one text.", "Page two text.", "Page three text.", "Page four text.", "Page five text."]);
    const { document } = (await t.upload(alice, await t.createKb(alice), five)).body;
    let checks = 0;
    expect(await t.processor.process(document.id, () => ++checks > 1)).toBe("paused");
    expect(await chunkCount(document.id)).toBe(2);
    t.embedder.failNext = new GeminiError("rate_limit");
    await expect(t.processor.process(document.id)).rejects.toThrow(GeminiError);
    expect(await t.processor.process(document.id)).toBe("done");
    expect(await chunkCount(document.id)).toBe(5);
    expect(t.embedder.documentBatches.flat()).toHaveLength(5);
  });

  it("stops quietly when the document was deleted", async () => {
    const alice = await t.signIn("processor");
    const { document } = (await t.upload(alice, await t.createKb(alice), pdf)).body;
    await alice.delete(`/api/v1/documents/${document.id}`).expect(204);
    expect(await t.processor.process(document.id)).toBe("gone");
  });

  it("only retries failed documents", async () => {
    const alice = await t.signIn("processor");
    const { document } = (await t.upload(alice, await t.createKb(alice), pdf)).body;
    await alice.post(`/api/v1/documents/${document.id}/retry`).expect(409);
    await t.client.query("update documents set status = 'failed', error_message = 'x' where id = $1", [document.id]);
    const retried = await alice.post(`/api/v1/documents/${document.id}/retry`).expect(202);
    expect(retried.body.document).toMatchObject({ status: "uploaded", errorMessage: null });
  });
});
