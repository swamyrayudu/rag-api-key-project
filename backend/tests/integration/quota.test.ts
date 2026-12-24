import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRedis } from "../../src/config/redis.ts";
import type { Plan } from "../../src/db/schema.ts";
import { ApiUsageRepository } from "../../src/repositories/api-usage.repository.ts";
import { PlanRepository } from "../../src/repositories/plan.repository.ts";
import { NO_ANSWER } from "../../src/services/answer.service.ts";
import { GeminiError } from "../../src/services/gemini.service.ts";
import { RedisQuotaStore, type QuotaStore } from "../../src/services/quota-store.service.ts";
import { QuotaExceededError, QuotaService } from "../../src/services/quota.service.ts";
import { makePdf } from "../helpers/pdf.ts";
import { createTestApp, type TestApp } from "../helpers/test-app.ts";

type Agent = Awaited<ReturnType<TestApp["signIn"]>>;
const QUESTION = "How long is the laptop warranty?";
const NO_KEY_LIMITS = { minute: null, week: null, month: null };
let t: TestApp;
let alice: Agent;
let aliceId: string;
let kb: string;
let key: string;
let keyId: string;

beforeAll(async () => {
  t = await createTestApp();
  alice = await t.signIn("alice");
  aliceId = (await alice.get("/api/v1/me")).body.user.id;
  kb = await t.createKb(alice);
  const pdf = await makePdf(["The laptop warranty lasts 24 months."]);
  await t.processor.process((await t.upload(alice, kb, pdf)).body.document.id);
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.client.exec("delete from api_usage; delete from request_logs; delete from api_keys; delete from subscriptions");
  await setLimits("free", 10, 100, 1000);
  await t.redis.flushall();
  ({ key, id: keyId } = await createKey());
  t.answerCache.saved.clear();
  t.generator.calls = [];
  t.generator.reply = "It lasts 24 months [1].";
});

/** Most tests here are about the limits of the account, so these keys have none of their own. */
async function createKey({ ownLimits = false } = {}) {
  const { body } = await alice.post("/api/v1/api-keys").send({ name: "Key" }).expect(201);
  if (!ownLimits) {
    await t.client.query(
      "update api_keys set requests_per_minute = null, requests_per_week = null, requests_per_month = null where id = $1",
      [body.apiKey.id],
    );
  }
  return { key: body.key as string, id: body.apiKey.id as string };
}
const setLimits = (slug: string, minute: number, week: number, month: number) =>
  t.client.query(
    "update plans set requests_per_minute = $1, requests_per_week = $2, requests_per_month = $3 where slug = $4",
    [minute, week, month, slug],
  );
const ask = (withKey = key, question = QUESTION) =>
  request(t.app).post("/api/v1/rag/query").set("Authorization", `Bearer ${withKey}`).send({ question, knowledgeBaseId: kb });
const askMany = (n: number, withKey = key) => Promise.all(Array.from({ length: n }, () => ask(withKey)));
const statuses = (results: { status: number }[], status: number) => results.filter((r) => r.status === status).length;
const usageRows = async (where = "true") =>
  (await t.client.query<{ n: number }>(`select count(*)::int as n from api_usage where ${where}`)).rows[0]!.n;
/** Makes every request of the last minute look older. */
async function letTimePass(ms: number) {
  for (const name of [`quota:{${aliceId}}:min`, `quota:{${aliceId}}:min:${keyId}`]) {
    const entries = await t.redis.zrange(name, 0, -1, "WITHSCORES");
    for (let i = 0; i < entries.length; i += 2) await t.redis.zadd(name, Number(entries[i + 1]) - ms, entries[i]!);
  }
}

describe("the Free plan", () => {
  it("allows 10 requests a minute and explains the refusal", async () => {
    for (let i = 1; i <= 10; i++) {
      const { headers } = await ask().expect(200);
      expect(headers).toMatchObject({ "x-ratelimit-limit": "10", "x-ratelimit-remaining": String(10 - i) });
    }
    const { body, headers } = await ask().expect(429);
    expect(body).toEqual({
      success: false,
      requestId: expect.any(String),
      error: { code: "RATE_LIMIT_EXCEEDED", message: "Your per-minute API request limit has been reached." },
      usage: { used: 10, limit: 10, remaining: 0, resetAt: expect.any(String) },
      upgradeUrl: "http://localhost:3000/dashboard/billing",
    });
    const wait = Number(headers["retry-after"]);
    expect(wait).toBeGreaterThan(50);
    expect(wait).toBeLessThanOrEqual(60);
    expect(Number(headers["x-ratelimit-reset"])).toBeCloseTo(Date.now() / 1000 + wait, -1);
    expect(await usageRows()).toBe(10);
  });

  it("uses a rolling minute, not a fixed one", async () => {
    await askMany(6);
    await letTimePass(40_000);
    await askMany(4);
    const wait = Number((await ask().expect(429)).headers["retry-after"]);
    expect(wait).toBeLessThanOrEqual(20); // the first six leave after 20 more seconds
    await letTimePass(21_000);
    expect(statuses(await askMany(8), 200)).toBe(6); // exactly those six places are free
  });

  it("stops at the weekly and at the monthly limit", async () => {
    await setLimits("free", 100, 3, 1000);
    await askMany(3);
    const week = (await ask().expect(429)).body;
    expect(week.error).toEqual({ code: "QUOTA_EXCEEDED", message: "Your weekly API request limit has been reached." });
    expect(new Date(week.usage.resetAt).getUTCDay()).toBe(1);

    await setLimits("free", 100, 1000, 3);
    const { body, headers } = await ask().expect(429);
    expect(body.error.message).toBe("Your monthly API request limit has been reached.");
    expect(body.usage).toMatchObject({ used: 3, limit: 3, remaining: 0 });
    expect(new Date(body.usage.resetAt).getUTCDate()).toBe(1);
    expect(Number(headers["retry-after"])).toBeGreaterThan(0);
  });

  it("names the limit that takes longest when several are reached", async () => {
    await setLimits("free", 2, 1000, 2);
    await askMany(2);
    expect((await ask().expect(429)).body.error.message).toContain("monthly");
  });
});

describe("the Pro plan", () => {
  const subscribe = (until: string) =>
    t.client.exec(`
      insert into razorpay_plans select 'plan_1', id, 'test', 49900, 'INR', 'monthly' from plans where slug = 'pro' on conflict do nothing;
      insert into subscriptions (user_id, plan_id, mode, razorpay_subscription_id, razorpay_plan_id, status, current_period_start, current_period_end)
      select '${aliceId}', id, 'test', 'sub_${randomUUID().slice(0, 8)}', 'plan_1', 'active', now() - interval '5 days', ${until} from plans where slug = 'pro'`);

  it("gives existing keys 30 requests a minute, and never offers an upgrade", async () => {
    expect(statuses(await askMany(11), 200)).toBe(10);
    await subscribe("now() + interval '25 days'");
    expect(statuses(await askMany(25), 200)).toBe(20); // the 10 from before still count
    const { body } = await ask().expect(429);
    expect(body.usage.limit).toBe(30);
    expect(body).not.toHaveProperty("upgradeUrl");
  });

  it("lets one key use the whole plan, and limits it again afterwards", async () => {
    const own = await createKey({ ownLimits: true });
    await subscribe("now() + interval '25 days'");
    expect(statuses(await askMany(35, own.key), 200)).toBe(30);
    await t.client.exec("update subscriptions set current_period_end = now() - interval '4 days'");
    expect((await ask(own.key).expect(429)).body.usage.limit).toBeLessThanOrEqual(10);
  });

  it("falls back to Free when the paid time and the grace period are over", async () => {
    await subscribe("now() - interval '2 days'"); // 3 days of grace
    expect((await ask().expect(200)).headers["x-ratelimit-limit"]).toBe("30");
    await t.client.exec("update subscriptions set current_period_end = now() - interval '4 days'");
    expect((await ask().expect(200)).headers["x-ratelimit-limit"]).toBe("10");
  });
});

describe("no way around the limits", () => {
  it("lets exactly the allowed number through when 100 requests arrive at once", async () => {
    const results = await askMany(100);
    expect([statuses(results, 200), statuses(results, 429)]).toEqual([10, 90]);
    expect(await usageRows("counted")).toBe(10);
  });

  it("counts all keys of an account together, also deleted ones", async () => {
    const second = await createKey();
    const results = (await Promise.all([askMany(20), askMany(20, second.key)])).flat();
    expect(statuses(results, 200)).toBe(10);
    await setLimits("free", 1000, 12, 1000);
    await askMany(2);
    await alice.delete(`/api/v1/api-keys/${keyId}`).expect(204);
    await alice.delete(`/api/v1/api-keys/${second.id}`).expect(204);
    await t.redis.flushall(); // the numbers now come from the database
    const { body } = await ask((await createKey()).key).expect(429);
    expect(body.usage.used).toBe(12);
  });

  it("gives every new key 5, 50 and 500, whatever the customer sends", async () => {
    const values = { requestsPerMinute: 999, requestsPerWeek: 999, requestsPerMonth: 999 };
    const { body } = await alice.post("/api/v1/api-keys").send({ name: "Mine", ...values }).expect(201);
    const path = `/api/v1/api-keys/${body.apiKey.id}`;
    await alice.patch(path).send(values).expect(422); // nothing that can be changed
    await alice.patch(path).send({ name: "New name", ...values }).expect(200);
    await alice.post(`${path}/regenerate`).expect(200);
    const { rows } = await t.client.query(
      "select requests_per_minute as minute, requests_per_week as week, requests_per_month as month from api_keys where id = $1",
      [body.apiKey.id],
    );
    expect(rows).toEqual([{ minute: 5, week: 50, month: 500 }]);
  });

  it("stops one key at its own limit, while other keys go on", async () => {
    const own = await createKey({ ownLimits: true });
    expect(statuses(await askMany(8, own.key), 200)).toBe(5);
    const { body } = await ask(own.key).expect(429);
    expect(body.error.message).toBe("This API key's per-minute API request limit has been reached.");
    expect(body.usage.limit).toBe(5);
    expect(body).toHaveProperty("upgradeUrl"); // Pro has no limit per key
    await ask().expect(200);
  });

  it("continues from the database when Redis lost its data", async () => {
    await setLimits("free", 100, 100, 5);
    await askMany(4);
    await t.redis.flushall();
    expect(statuses(await askMany(5), 200)).toBe(1);
    expect(await usageRows("counted")).toBe(5);
  });

  it("refuses with 503 when it cannot count", async () => {
    const broken = new QuotaService(
      { admit: () => Promise.reject(new Error("down")) } as unknown as QuotaStore,
      new ApiUsageRepository(t.db),
      t.logger,
    );
    const caller = { userId: aliceId, apiKeyId: keyId, limits: NO_KEY_LIMITS };
    await expect(broken.admit(caller, "r", await freePlan())).rejects.toMatchObject({ status: 503, code: "SERVICE_UNAVAILABLE" });
  });
});

describe("what counts", () => {
  it("does not count invalid requests", async () => {
    await askMany(1);
    for (let i = 0; i < 15; i++) await ask(key, " ").expect(422);
    expect((await ask().expect(200)).headers["x-ratelimit-remaining"]).toBe("8");
  });

  it("gives a request back when we could not answer, but keeps its place in the minute", async () => {
    await setLimits("free", 10, 2, 1000);
    for (const reply of [new GeminiError("unavailable"), new GeminiError("daily_quota"), new Error("bug")]) {
      t.generator.reply = reply;
      expect((await ask()).status).toBeGreaterThanOrEqual(500);
    }
    expect([await usageRows(), await usageRows("counted")]).toEqual([3, 0]);
    t.generator.reply = "It lasts 24 months [1].";
    expect(statuses(await askMany(3), 200)).toBe(2); // the weekly limit is untouched by the failures
    const { minute } = await quota().current(aliceId, await freePlan());
    expect(minute.used).toBe(5);
  });

  it("counts a question the AI declined", async () => {
    t.generator.reply = new GeminiError("blocked");
    await ask().expect(422);
    expect(await usageRows("counted")).toBe(1);
  });

  it("counts a retry with the same Idempotency-Key once", async () => {
    await setLimits("free", 10, 1, 1000);
    const send = (id: string, question = QUESTION) => ask(key, question).set("Idempotency-Key", id);
    await send("order-1").expect(200);
    await send("order-1").expect(200);
    expect([await usageRows(), await usageRows("counted")]).toEqual([2, 1]);
    const { body } = await send("order-1", "Something else?").expect(409);
    expect(body.error.code).toBe("CONFLICT");
    await send("order-2").expect(429);
    await send("x".repeat(101)).expect(422);
  });

  it("counts the retry of a request that was given back", async () => {
    const send = () => ask().set("Idempotency-Key", "order-3");
    t.generator.reply = new GeminiError("unavailable");
    await send().expect(503);
    t.generator.reply = "It lasts 24 months [1].";
    await send().expect(200);
    await send().expect(200);
    expect(await usageRows("counted")).toBe(1);
  });

  it("never asks the AI for a repeat that is not counted", async () => {
    const send = () => ask().set("Idempotency-Key", "order-4");
    t.generator.reply = NO_ANSWER; // the normal answer cache does not keep this one
    const first = await send().expect(200);
    for (let i = 0; i < 4; i++) expect((await send().expect(200)).body.answer).toBe(first.body.answer);
    expect([t.generator.calls.length, await usageRows("counted"), await usageRows()]).toEqual([1, 1, 5]);
  });

  it("counts every repeat that has no saved answer", async () => {
    await setLimits("free", 10, 2, 1000);
    t.generator.reply = new GeminiError("blocked");
    const send = () => ask().set("Idempotency-Key", "order-5");
    const results = [await send(), await send(), await send()].map((r) => r.status);
    expect(results.slice(0, 2)).not.toContain(429);
    expect(results[2]).toBe(429);
    expect(t.generator.calls).toHaveLength(2);
  });

  it("tells a repeat to wait for the minute, not for the week", async () => {
    await setLimits("free", 2, 1, 1000);
    const send = () => ask().set("Idempotency-Key", "order-6");
    await send().expect(200);
    await send().expect(200);
    const { body, headers } = await send().expect(429);
    expect(body.error.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(Number(headers["retry-after"])).toBeLessThanOrEqual(60);
  });

  it("logs a program that ignores the limit only once a minute", async () => {
    await askMany(40);
    const { rows } = await t.client.query("select status_code, error_code from request_logs where status = 'failed'");
    expect(rows).toEqual([{ status_code: 429, error_code: "RATE_LIMIT_EXCEEDED" }]);
  });
});

const freePlan = async (): Promise<Plan> => (await new PlanRepository(t.db).findBySlug("free"))!;
const quota = (store: QuotaStore = t.quotaStore) => new QuotaService(store, new ApiUsageRepository(t.db), t.logger);

/** The same checks with the in-process Redis and, when TEST_REDIS_URL is set, with a real one. */
const realUrl = process.env.TEST_REDIS_URL;
describe.each([
  { name: "in-process Redis", skip: false, connect: () => t.redis },
  { name: "real Redis", skip: !realUrl, connect: () => createRedis(realUrl!, "request", t.logger) },
])("periods and parallel requests with $name", ({ skip, connect }) => {
  const admitAt = async (service: QuotaService, userId: string, iso: string) => {
    const caller = { userId, apiKeyId: keyId, limits: NO_KEY_LIMITS };
    return service.admit(caller, randomUUID(), await freePlan(), undefined, new Date(iso)).then(
      () => "ok",
      (err: unknown) => (err instanceof QuotaExceededError ? err.state.window : err),
    );
  };

  it.skipIf(skip)("starts again on Monday, on the first of the month, and after a leap day", async () => {
    const service = quota(new RedisQuotaStore(connect()));
    await setLimits("free", 100, 1, 1000);
    const week = randomUUID();
    expect(await admitAt(service, week, "2026-12-27T23:59:59Z")).toBe("ok");
    expect(await admitAt(service, week, "2026-12-27T23:59:59.999Z")).toBe("week");
    expect(await admitAt(service, week, "2026-12-28T00:00:00Z")).toBe("ok");

    await setLimits("free", 100, 1000, 1);
    const month = randomUUID();
    expect(await admitAt(service, month, "2028-02-29T23:59:59Z")).toBe("ok");
    expect(await admitAt(service, month, "2028-02-29T23:59:59.999Z")).toBe("month");
    expect(await admitAt(service, month, "2028-03-01T00:00:00Z")).toBe("ok");
    expect(await admitAt(service, month, "2028-12-31T23:59:59Z")).toBe("ok");
    expect(await admitAt(service, month, "2029-01-01T00:00:00Z")).toBe("ok");
  });

  it.skipIf(skip)("admits exactly 10 of 200 parallel requests", async () => {
    const store = new RedisQuotaStore(connect());
    const services = Array.from({ length: 4 }, () => quota(store)); // like several server instances
    const userId = randomUUID();
    const now = new Date().toISOString();
    const results = await Promise.all(Array.from({ length: 200 }, (_, i) => admitAt(services[i % 4]!, userId, now)));
    expect(results.filter((r) => r === "ok")).toHaveLength(10);
    expect(results.filter((r) => r === "minute")).toHaveLength(190);
  });
});
