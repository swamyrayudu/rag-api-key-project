import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentPrompt } from "../../../lib/agent-prompt.ts";
import { NO_ANSWER } from "../../src/services/answer.service.ts";
import { GeminiError } from "../../src/services/gemini.service.ts";
import { createLogger } from "../../src/utils/logger.ts";
import { makePdf } from "../helpers/pdf.ts";
import { createTestApp, type TestApp } from "../helpers/test-app.ts";

type Agent = Awaited<ReturnType<TestApp["signIn"]>>;
const PATH = "/api/v1/rag/query";
const QUESTION = "How long is the laptop warranty?";
const logs: string[] = [];
let t: TestApp;
let alice: Agent;
let aliceId: string;
let kb: string;
let key: string;
let keyId: string;

beforeAll(async () => {
  t = await createTestApp(createLogger("debug", { write: (line) => void logs.push(line) }));
  alice = await t.signIn("alice");
  aliceId = (await alice.get("/api/v1/me")).body.user.id;
  kb = await t.createKb(alice, "Laptop");
  const pdf = await makePdf(["The laptop warranty lasts 24 months.", "The battery charges in 90 minutes."]);
  await t.processor.process((await t.upload(alice, kb, pdf, "laptop.pdf")).body.document.id);
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.client.exec("delete from api_usage; delete from request_logs; delete from api_keys");
  await t.redis.flushall();
  const { body } = await alice.post("/api/v1/api-keys").send({ name: "Server" }).expect(201);
  key = body.key;
  keyId = body.apiKey.id;
  t.answerCache.saved.clear();
  t.generator.calls = [];
  t.generator.reply = "It lasts 24 months [1].";
});

const post = (withKey = key) => request(t.app).post(PATH).set("Authorization", `Bearer ${withKey}`);
const ask = (question = QUESTION, knowledgeBaseId = kb) => post().send({ question, knowledgeBaseId });
const rows = async (table: "api_usage" | "request_logs") =>
  (await t.client.query<Record<string, unknown>>(`select * from ${table} order by created_at`)).rows;

describe("POST /api/v1/rag/query", () => {
  it("answers like the website, from the same documents, without saving a conversation", async () => {
    const { body, headers } = await ask().expect(200);
    expect(body).toEqual({
      success: true,
      requestId: expect.stringMatching(/^req_[0-9a-f-]{36}$/),
      answer: "It lasts 24 months [1].",
      sources: [expect.objectContaining({ citation: 1, filename: "laptop.pdf", pageNumber: 1 })],
    });
    expect(headers["x-request-id"]).toBe(body.requestId);
    expect(headers["cache-control"]).toBe("no-store");
    expect((await alice.get("/api/v1/conversations")).body.conversations).toEqual([]);

    t.answerCache.saved.clear();
    const website = await alice.post("/api/v1/conversations").send({ knowledgeBaseId: kb, question: QUESTION }).expect(201);
    expect(website.body.messages[1]).toMatchObject({ content: body.answer, sources: body.sources });
    expect(t.generator.calls[1]).toEqual(t.generator.calls[0]); // Gemini gets exactly the same request
    await alice.delete(`/api/v1/conversations/${website.body.conversation.id}`).expect(204);
  });

  it("says so when the documents do not contain the answer", async () => {
    const { body } = await ask("Who painted Mona Lisa?").expect(200);
    expect(body).toMatchObject({ success: true, answer: NO_ANSWER, sources: [] });
    expect(t.generator.calls).toHaveLength(0);
  });

  it("does what the prompt for AI agents says", async () => {
    const prompt = agentPrompt("https://example.com", kb);
    expect(prompt).toContain(`POST https://example.com${PATH}\n`);
    expect(prompt).toContain(`ASKDOC_KNOWLEDGE_BASE_ID is ${kb}.`);
    expect(prompt).not.toMatch(/askdoc_live_/);
    const json = [...prompt.matchAll(/^\{.*\}$|^\{$[\s\S]*?^\}$/gm)].map((m) => m[0]);
    const [example, response, failure] = json.map((text) => JSON.parse(text) as Record<string, unknown>);
    const send = (body: object) => post().set("Idempotency-Key", randomUUID()).send(body);

    const { body } = await send({ ...example, knowledgeBaseId: kb }).expect(200);
    expect(Object.keys(body).sort()).toEqual(Object.keys(response!).sort());
    expect(Object.keys(body.sources[0]).sort()).toEqual(Object.keys((response!.sources as object[])[0]!).sort());
    const refused = (await send({ ...example, knowledgeBaseId: randomUUID() }).expect(404)).body;
    expect(Object.keys(refused).sort()).toEqual(Object.keys(failure!).sort());
    expect(prompt).toContain(`- 404 ${refused.error.code}:`);
  });

  it("works with the exact request from the documentation, over a real connection", async () => {
    const server = t.app.listen(0);
    try {
      const { port } = server.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${port}${PATH}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ question: QUESTION, knowledgeBaseId: kb }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ success: true, answer: "It lasts 24 months [1]." });
    } finally {
      await new Promise((done) => server.close(done));
    }
  });
});

describe("who may call it", () => {
  it("refuses missing, unknown, disabled, expired and revoked keys, and does no work", async () => {
    const refused = async (withKey: string, status: number, code: string) => {
      const { body, headers } = await post(withKey).send({ question: QUESTION, knowledgeBaseId: kb }).expect(status);
      expect(body).toMatchObject({ success: false, requestId: headers["x-request-id"], error: { code } });
    };
    expect((await request(t.app).post(PATH).send({}).expect(401)).body.error.code).toBe("INVALID_API_KEY");
    await refused("nonsense", 401, "INVALID_API_KEY");
    const settings = `/api/v1/api-keys/${keyId}`;
    await alice.patch(settings).send({ status: "disabled" }).expect(200);
    await refused(key, 403, "API_KEY_DISABLED");
    await alice.patch(settings).send({ status: "active" }).expect(200);
    await t.client.exec("update api_keys set expires_at = now() - interval '1 second'");
    await refused(key, 401, "API_KEY_EXPIRED");
    await alice.post(`${settings}/revoke`).expect(200);
    await refused(key, 401, "API_KEY_REVOKED");
    expect(t.generator.calls).toHaveLength(0);
    expect([await rows("api_usage"), await rows("request_logs")]).toEqual([[], []]);
  });

  it("does not accept the login cookie", async () => {
    await alice.post(PATH).send({ question: QUESTION, knowledgeBaseId: kb }).expect(401);
  });

  it("does not reach another user's knowledge base", async () => {
    const bobsKb = await t.createKb(await t.signIn("bob"), "Private");
    const other = await ask(QUESTION, bobsKb).expect(404);
    const missing = await ask(QUESTION, randomUUID()).expect(404);
    expect(other.body.error).toEqual(missing.body.error);
    expect(await rows("api_usage")).toEqual([]);
  });
});

describe("usage records and request logs", () => {
  it("records an answered request once, for the user and the key", async () => {
    const { requestId } = (await ask().expect(200)).body;
    const shared = { user_id: aliceId, api_key_id: keyId, request_id: requestId, endpoint: PATH, status_code: 200 };
    const [usage, ...moreUsage] = await rows("api_usage");
    expect(usage).toMatchObject({ ...shared, processing_time_ms: expect.any(Number) });
    expect((usage!.usage_date as Date).toISOString().slice(0, 10)).toBe((usage!.created_at as Date).toISOString().slice(0, 10));
    const [log, ...moreLogs] = await rows("request_logs");
    expect(log).toMatchObject({ ...shared, status: "success", error_code: null, latency_ms: expect.any(Number) });
    expect([moreUsage, moreLogs]).toEqual([[], []]);
  });

  it("logs rejected requests, but does not count them as usage", async () => {
    const invalid = [
      await post().send({}),
      await post().send({ question: " ", knowledgeBaseId: kb }),
      await post().send({ question: "x".repeat(2001), knowledgeBaseId: kb }),
      await post().send({ question: QUESTION, knowledgeBaseId: "kb_123" }),
      await post().set("Content-Type", "text/plain").send("hello"),
    ];
    for (const res of invalid) {
      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", details: expect.any(Array) } });
    }
    const broken = await post().set("Content-Type", "application/json").send("{oops").expect(400);
    expect(broken.body).toMatchObject({ success: false, error: { code: "BAD_REQUEST" } });
    const large = await ask("x".repeat(110_000)).expect(413);
    expect(large.body).toMatchObject({ success: false, error: { code: "TOO_LARGE" } });
    await request(t.app).get(PATH).set("Authorization", `Bearer ${key}`).expect(404);

    expect(await rows("api_usage")).toEqual([]);
    const saved = await rows("request_logs");
    expect(saved.map((r) => r.status_code)).toEqual([422, 422, 422, 422, 422, 400, 413, 404]);
    expect(saved.every((r) => r.status === "failed" && r.error_code)).toBe(true);
  });

  it("keeps the records when the key is deleted, and removes them with the account", async () => {
    const carol = await t.signIn("carol");
    const created = (await carol.post("/api/v1/api-keys").send({ name: "x" }).expect(201)).body;
    const knowledgeBaseId = await t.createKb(carol);
    await post(created.key).send({ question: QUESTION, knowledgeBaseId }).expect(200);
    await carol.delete(`/api/v1/api-keys/${created.apiKey.id}`).expect(204);
    for (const table of ["api_usage", "request_logs"] as const) {
      expect(await rows(table)).toEqual([expect.objectContaining({ api_key_id: null, user_id: expect.any(String) })]);
    }
    await carol.delete("/api/v1/me").send({ confirmEmail: "carol@example.com" }).expect(204);
    expect([await rows("api_usage"), await rows("request_logs")]).toEqual([[], []]);
  });

  it("gives no answer without a usage record, but a failing log does not take the answer away", async () => {
    await ask().expect(200);
    t.answerCache.saved.clear();
    t.generator.calls = [];
    await t.client.exec("alter table api_usage rename to gone");
    try {
      const { body } = await ask().expect(500);
      expect(body.error).toEqual({ code: "INTERNAL_ERROR", message: expect.any(String) });
      await t.redis.flushall(); // now it cannot even be counted
      expect((await ask().expect(503)).body.error.code).toBe("SERVICE_UNAVAILABLE");
      expect(t.generator.calls).toHaveLength(0);
    } finally {
      await t.client.exec("alter table gone rename to api_usage");
    }
    await t.client.exec("alter table request_logs rename to gone");
    try {
      await ask().expect(200);
    } finally {
      await t.client.exec("alter table gone rename to request_logs");
    }
    expect((await rows("api_usage")).map((r) => r.status_code)).toEqual([200, 200]);
  });

  it("handles many requests at once without mixing them up", async () => {
    await t.client.exec("update plans set requests_per_minute = 20 where slug = 'free'; update api_keys set requests_per_minute = 20");
    const results = await Promise.all(Array.from({ length: 20 }, () => ask()));
    const ids = results.map((r) => r.body.requestId as string).sort();
    expect(new Set(ids).size).toBe(20);
    expect((await rows("api_usage")).map((r) => r.request_id).sort()).toEqual(ids);
    expect((await rows("request_logs")).map((r) => r.request_id).sort()).toEqual(ids);
  });

  it("never writes keys, questions or answers to the logs", async () => {
    logs.length = 0;
    await ask().expect(200);
    t.answerCache.saved.clear();
    t.generator.reply = new Error("connection lost");
    await ask().expect(500);
    const text = logs.join("") + JSON.stringify([await rows("request_logs"), await rows("api_usage")]);
    expect(text).toContain("connection lost");
    for (const secret of [key, QUESTION, "It lasts 24 months"]) expect(text).not.toContain(secret);
  });
});

describe("when Gemini has a problem", () => {
  it.each(["rate_limit", "daily_quota", "unavailable", "configuration"] as const)("%s: 503 without our internals", async (kind) => {
    t.generator.reply = new GeminiError(kind, kind === "rate_limit" ? 12_300 : 0);
    const { body, headers, text } = await ask().expect(503);
    expect(body).toMatchObject({ success: false, error: { code: "AI_UNAVAILABLE" } });
    expect(headers["retry-after"]).toBe(kind === "rate_limit" ? "13" : "30");
    expect(text).not.toMatch(/gemini|quota|key/i);
    // Saved with its result, so that Phase 4 can give the request back.
    expect(await rows("api_usage")).toEqual([expect.objectContaining({ status_code: 503 })]);
    expect(await rows("request_logs")).toEqual([
      expect.objectContaining({ status: "failed", status_code: 503, error_code: "AI_UNAVAILABLE" }),
    ]);
  });

  it("a declined question is the customer's to change", async () => {
    t.generator.reply = new GeminiError("blocked");
    const { body } = await ask().expect(422);
    expect(body.error.code).toBe("AI_BLOCKED");
  });
});
