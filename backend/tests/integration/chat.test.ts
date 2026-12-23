import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RedisAnswerCache } from "../../src/services/answer-cache.service.ts";
import { NO_ANSWER } from "../../src/services/answer.service.ts";
import { GeminiError } from "../../src/services/gemini.service.ts";
import { makePdf } from "../helpers/pdf.ts";
import { createTestApp, type TestApp } from "../helpers/test-app.ts";

type Agent = Awaited<ReturnType<TestApp["signIn"]>>;
let t: TestApp;
let alice: Agent;
let kb: string;
let documentId: string;

beforeAll(async () => {
  t = await createTestApp();
  alice = await t.signIn("alice");
  kb = await t.createKb(alice, "Laptop");
  const pdf = await makePdf(["The laptop warranty lasts 24 months.", "The battery charges in 90 minutes."]);
  documentId = (await t.upload(alice, kb, pdf, "laptop.pdf")).body.document.id;
  await t.processor.process(documentId);
});
afterAll(() => t.close());
beforeEach(() => {
  t.generator.calls = [];
  t.answerCache.saved.clear();
  t.generator.reply = "It lasts 24 months [1].";
  t.generator.breaksOff = null;
});

const start = (agent: Agent, question: string, knowledgeBaseId = kb) =>
  agent.post("/api/v1/conversations").send({ knowledgeBaseId, question });

describe("asking questions", () => {
  it("answers from the best passage and names the document and page", async () => {
    const { body } = await start(alice, "How long is the laptop warranty?").expect(201);
    expect(body.conversation.title).toBe("How long is the laptop warranty?");
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant"]);
    expect(body.messages[1].sources).toEqual([
      expect.objectContaining({ citation: 1, documentId, filename: "laptop.pdf", pageNumber: 1 }),
    ]);
    const [call] = t.generator.calls;
    expect(call!.prompt).toContain("The laptop warranty lasts 24 months.");
    expect(call!.prompt).toContain("Question: How long is the laptop warranty?");
  });

  it("does not call Gemini when nothing relevant is found", async () => {
    const { body } = await start(alice, "Who painted Mona Lisa?").expect(201);
    expect(body.messages[1]).toMatchObject({ content: NO_ANSWER, sources: [] });
    expect(t.generator.calls).toHaveLength(0);
  });

  it("uses the previous question to understand a follow-up, and keeps the history in order", async () => {
    const { conversation } = (await start(alice, "How long is the laptop warranty?")).body;
    const path = `/api/v1/conversations/${conversation.id}`;
    await alice.post(`${path}/messages`).send({ question: "And why?" }).expect(201);
    const followUp = t.generator.calls[1]!;
    expect(followUp.prompt).toContain("warranty lasts 24 months"); // found through the earlier question
    expect(followUp.history).toHaveLength(2);
    const { messages } = (await alice.get(path).expect(200)).body;
    expect(messages.map((m: { content: string }) => m.content)).toEqual([
      "How long is the laptop warranty?",
      "It lasts 24 months [1].",
      "And why?",
      "It lasts 24 months [1].",
    ]);
  });

  it("reports AI errors clearly and saves nothing", async () => {
    const count = async () => (await alice.get("/api/v1/conversations")).body.conversations.length;
    const before = await count();
    t.generator.reply = new GeminiError("daily_quota");
    const { body } = await start(alice, "How long is the laptop warranty?").expect(429);
    expect(body.error).toMatchObject({ code: "AI_DAILY_QUOTA" });
    expect(await count()).toBe(before);
  });

  it("searches only the selected knowledge base", async () => {
    const other = await t.createKb(alice, "Empty");
    const { body } = await start(alice, "How long is the laptop warranty?", other).expect(201);
    expect(body.messages[1].content).toBe(NO_ANSWER);
  });

  it("can rename and delete a conversation", async () => {
    const { conversation } = (await start(alice, "Battery minutes?")).body;
    const path = `/api/v1/conversations/${conversation.id}`;
    await alice.patch(path).send({ title: "Battery" }).expect(200);
    await alice.delete(path).expect(204);
    await alice.get(path).expect(404);
  });
});

describe("saved answers", () => {
  const question = "How long is the laptop warranty?";

  it("answers a repeated question without asking Gemini again", async () => {
    const first = (await start(alice, question)).body;
    const again = (await start(alice, "  how long is the  LAPTOP warranty?")).body;
    expect(t.generator.calls).toHaveLength(1);
    expect(again.messages[1]).toMatchObject({
      content: first.messages[1].content,
      sources: first.messages[1].sources,
    });
    expect(again.conversation.id).not.toBe(first.conversation.id);
  });

  it("works the answer out again after a document is added or deleted", async () => {
    const own = await t.createKb(alice, "Changing");
    const add = async (text: string) => {
      const { id } = (await t.upload(alice, own, await makePdf([text]))).body.document;
      await t.processor.process(id);
      return id as string;
    };
    await add("The laptop warranty lasts 24 months.");
    await start(alice, question, own).expect(201);
    const second = await add("The laptop warranty lasts 36 months from today.");
    await start(alice, question, own).expect(201);
    expect(t.generator.calls).toHaveLength(2);
    expect(t.generator.calls[1]!.prompt).toContain("36 months");

    await alice.delete(`/api/v1/documents/${second}`).expect(204);
    t.answerCache.saved.delete([...t.answerCache.saved.keys()][0]!); // the answer from before the second document
    await start(alice, question, own).expect(201);
    expect(t.generator.calls).toHaveLength(3);
    expect(t.generator.calls[2]!.prompt).not.toContain("36 months");
  });

  it("does not mix up knowledge bases or conversations", async () => {
    const { conversation } = (await start(alice, question)).body;
    await alice.post(`/api/v1/conversations/${conversation.id}/messages`).send({ question }).expect(201);
    expect(t.generator.calls).toHaveLength(2); // the history is different
    const empty = await t.createKb(alice, "Empty");
    expect((await start(alice, question, empty)).body.messages[1].content).toBe(NO_ANSWER);
  });

  it("does not save a failed or missing answer", async () => {
    await start(alice, "Who painted Mona Lisa?").expect(201);
    t.generator.reply = NO_ANSWER;
    await start(alice, question).expect(201);
    t.generator.reply = new GeminiError("unavailable");
    await start(alice, question).expect(503);
    expect(t.answerCache.saved.size).toBe(0);
  });

  it("still answers when Redis is down", async () => {
    const redis = { get: () => Promise.reject(new Error("down")), set: () => Promise.reject(new Error("down")) };
    const cache = new RedisAnswerCache(redis as unknown as Redis, t.logger);
    await expect(cache.get("key")).resolves.toBeNull();
    await expect(cache.set("key", { content: "x", sources: [] })).resolves.toBeUndefined();
  });
});

describe("showing the answer while it is written", () => {
  const stream = (question: string) => start(alice, question).set("Accept", "text/event-stream");
  const events = (body: string) =>
    body
      .trim()
      .split("\n\n")
      .map((block) => {
        const [event, data] = block.split("\n") as [string, string];
        return { event: event.slice("event: ".length), data: JSON.parse(data.slice("data: ".length)) };
      });
  const count = async () => (await alice.get("/api/v1/conversations")).body.conversations.length;

  it("sends the text in pieces, then the saved conversation", async () => {
    const res = await stream("How long is the laptop warranty?").expect(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.headers["cache-control"]).toContain("no-transform");
    const all = events(res.text);
    const pieces = all.filter((e) => e.event === "text").map((e) => e.data);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.join("")).toBe("It lasts 24 months [1].");
    const done = all.at(-1)!;
    expect(done.event).toBe("done");
    expect(done.data.messages[1].sources).toHaveLength(1);
    await alice.get(`/api/v1/conversations/${done.data.conversation.id}`).expect(200);
  });

  it("also streams the reply when nothing relevant is found", async () => {
    const all = events((await stream("Who painted Mona Lisa?").expect(200)).text);
    expect(all.map((e) => e.event)).toEqual(["text", "done"]);
    expect(all[0]!.data).toBe(NO_ANSWER);
  });

  it("uses a normal error when nothing was sent yet", async () => {
    t.generator.reply = new GeminiError("daily_quota");
    const { body } = await stream("How long is the laptop warranty?").expect(429);
    expect(body.error.code).toBe("AI_DAILY_QUOTA");
  });

  it("reports an answer that breaks off, and saves nothing", async () => {
    const before = await count();
    t.generator.breaksOff = new GeminiError("unavailable");
    const all = events((await stream("How long is the laptop warranty?")).text);
    expect(all.at(-1)).toMatchObject({ event: "error", data: { code: "AI_UNAVAILABLE" } });
    expect(all.some((e) => e.event === "done")).toBe(false);
    expect(await count()).toBe(before);
  });
});

describe("one user cannot reach another user's data", () => {
  it("answers 404 for every route that takes an id", async () => {
    const { conversation } = (await start(alice, "How long is the laptop warranty?")).body;
    const mallory = await t.signIn("mallory");
    const v1 = "/api/v1";
    const attempts = [
      mallory.get(`${v1}/knowledge-bases/${kb}`),
      mallory.patch(`${v1}/knowledge-bases/${kb}`).send({ name: "mine" }),
      mallory.delete(`${v1}/knowledge-bases/${kb}`),
      mallory.post(`${v1}/knowledge-bases/${kb}/uploads`).send({ filename: "a.pdf", fileSize: 5 }),
      mallory.get(`${v1}/documents?knowledgeBaseId=${kb}`),
      mallory.get(`${v1}/documents/${documentId}`),
      mallory.post(`${v1}/documents/${documentId}/retry`),
      mallory.delete(`${v1}/documents/${documentId}`),
      mallory.get(`${v1}/conversations/${conversation.id}`),
      mallory.patch(`${v1}/conversations/${conversation.id}`).send({ title: "mine" }),
      mallory.post(`${v1}/conversations/${conversation.id}/messages`).send({ question: "hi" }),
      mallory.delete(`${v1}/conversations/${conversation.id}`),
      start(mallory, "How long is the laptop warranty?"),
    ];
    for (const attempt of attempts) expect((await attempt).status).toBe(404);
    for (const list of ["knowledge-bases", "documents", "conversations"]) {
      expect(Object.values((await mallory.get(`${v1}/${list}`)).body)).toEqual([[]]);
    }
    await alice.get(`${v1}/documents/${documentId}`).expect(200);
    await alice.get(`${v1}/conversations/${conversation.id}`).expect(200);
  });

  it("does not accept someone else's upload ticket", async () => {
    const mallory = await t.signIn("mallory");
    const { ticket } = (
      await alice.post(`/api/v1/knowledge-bases/${kb}/uploads`).send({ filename: "a.pdf", fileSize: 5 })
    ).body;
    await mallory.post("/api/v1/uploads/complete").send({ ticket }).expect(400);
  });

  it("is also refused by the database itself", async () => {
    const mallory = await t.signIn("mallory");
    const malloryId = (await mallory.get("/api/v1/me")).body.user.id;
    await expect(
      t.client.query(
        "insert into documents (knowledge_base_id, user_id, filename, storage_path, file_size) values ($1, $2, 'x', 'x', 1)",
        [kb, malloryId],
      ),
    ).rejects.toThrow(/documents_kb_owner_fk/);
    const { rows } = await t.client.query(
      "select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity",
    );
    expect(rows).toEqual([]); // row level security is on everywhere
  });
});
