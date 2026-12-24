import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { GeminiError } from "../../src/services/gemini.service.ts";
import { makePdf } from "../helpers/pdf.ts";
import { createTestApp, type TestApp } from "../helpers/test-app.ts";

type Agent = Awaited<ReturnType<TestApp["signIn"]>>;
let t: TestApp;
let alice: Agent;
let bob: Agent;
let aliceId: string;
let kb: string;
let keyId: string;

beforeAll(async () => {
  t = await createTestApp();
  [alice, bob] = [await t.signIn("alice"), await t.signIn("bob")];
  aliceId = (await alice.get("/api/v1/me")).body.user.id;
  kb = await t.createKb(alice);
  await t.processor.process((await t.upload(alice, kb, await makePdf(["The laptop warranty lasts 24 months."]))).body.document.id);
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.client.exec("delete from api_usage; delete from request_logs; delete from api_keys");
  await t.redis.flushall();
});

async function ask(times: number, name: string) {
  const { key, apiKey } = (await alice.post("/api/v1/api-keys").send({ name }).expect(201)).body;
  for (let i = 0; i < times; i++) {
    await request(t.app).post("/api/v1/rag/query").set("Authorization", `Bearer ${key}`).send({ question: "How long is the laptop warranty?", knowledgeBaseId: kb });
  }
  return apiKey.id as string;
}
/** Entries of the past, one per day. */
const addHistory = (days: number) =>
  t.client.exec(`
    insert into api_usage (user_id, endpoint, request_id, status_code, processing_time_ms, usage_date, created_at)
    select '${aliceId}', '/x', 'old-' || d, case when d % 2 = 0 then 200 else 503 end, 100, (now() at time zone 'utc')::date - d, now() - d * interval '1 day'
    from generate_series(1, ${days}) d;
    insert into request_logs (user_id, endpoint, request_id, status, status_code, latency_ms, created_at)
    select '${aliceId}', '/x', 'old-' || d, 'success', 200, 100, now() - d * interval '1 day' + interval '1 minute' from generate_series(1, ${days}) d`);

it("overview shows quota, today and the latest requests, for the owner only", async () => {
  keyId = await ask(2, "App");
  const { body } = await alice.get("/api/v1/usage").expect(200);
  expect(body).toMatchObject({
    plan: { slug: "free" },
    until: null,
    quota: { minute: { used: 2, limit: 5, remaining: 3 }, week: { used: 2, limit: 50 }, month: { used: 2, limit: 500 } },
    requestsToday: 2,
    apiKeyCount: 1,
  });
  expect(body.recentRequests).toHaveLength(2);
  expect((await alice.get("/api/v1/api-keys")).body.apiKeys[0].requestsThisMonth).toBe(2);
  expect((await bob.get("/api/v1/usage")).body).toMatchObject({ requestsToday: 0, apiKeyCount: 0, recentRequests: [] });
  expect((await bob.get("/api/v1/request-logs").query({ apiKeyId: keyId })).body.logs).toEqual([]);
});

it("the numbers come from the database when Redis is empty", async () => {
  await ask(3, "App");
  await t.redis.flushall();
  expect((await alice.get("/api/v1/usage")).body.quota.month.used).toBe(3);
});

it("analytics group by day and key, and go back only as far as the plan allows", async () => {
  await ask(2, "App");
  t.answerCache.saved.clear();
  t.generator.reply = new GeminiError("unavailable");
  await ask(1, "Other");
  t.generator.reply = "It lasts 24 months [1].";
  await addHistory(40);
  const { body } = await alice.get("/api/v1/usage/analytics").query({ days: 30 }).expect(200);
  expect(body).toMatchObject({ days: 7, historyDays: 7 });
  expect(body.daily).toHaveLength(7);
  expect(body.daily.at(-1)).toMatchObject({ succeeded: 2, failed: 1 });
  expect(body.daily.at(-3)).toMatchObject({ succeeded: 1, failed: 0, totalMs: 100 });
  expect(body.perKey.map((k: { name: string | null; requests: number }) => [k.name, k.requests])).toEqual([[null, 6], ["App", 2], ["Other", 1]]);
  await alice.get("/api/v1/usage/analytics").query({ days: 1000 }).expect(422);
});

it("request logs have filters and pages without gaps or repeats", async () => {
  await t.client.exec("update plans set features = jsonb_set(features, '{historyDays}', '90') where slug = 'free'");
  await addHistory(60);
  await ask(1, "App");
  const seen: string[] = [];
  let after: string | undefined;
  do {
    const { body } = await alice.get("/api/v1/request-logs").query({ after }).expect(200);
    seen.push(...body.logs.map((l: { requestId: string }) => l.requestId));
    after = body.nextCursor ?? undefined;
  } while (after);
  expect([seen.length, new Set(seen).size]).toEqual([61, 61]);
  expect(seen.at(-1)).toBe("old-60");
  expect((await alice.get("/api/v1/request-logs").query({ status: "failed" })).body.logs).toEqual([]);
  await alice.get("/api/v1/request-logs").query({ after: "x" }).expect(422);
  await t.client.exec("update plans set features = jsonb_set(features, '{historyDays}', '7') where slug = 'free'");
  expect((await alice.get("/api/v1/request-logs")).body.logs).toHaveLength(8);
});
