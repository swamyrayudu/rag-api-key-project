import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GeminiUsageRepository } from "../../src/repositories/gemini-usage.repository.ts";
import { UserRepository } from "../../src/repositories/user.repository.ts";
import { GeminiService, type GeminiUsage } from "../../src/services/gemini.service.ts";
import { createTestApp, type TestApp } from "../helpers/test-app.ts";

type Agent = Awaited<ReturnType<TestApp["signIn"]>>;
let t: TestApp;
let admin: Agent;
let alice: Agent;
let aliceId: string;

beforeAll(async () => {
  t = await createTestApp();
  [admin, alice] = [await t.signIn("admin"), await t.signIn("alice")];
  await new UserRepository(t.db).setRoleByEmail("Admin@example.com", "admin");
  aliceId = (await alice.get("/api/v1/me")).body.user.id;
});
afterAll(() => t.close());
beforeEach(() =>
  t.client.exec(`
    delete from api_usage; delete from request_logs; delete from api_keys; delete from payments; delete from subscriptions;
    update users set status = 'active'; update plans set price = 49900 where slug = 'pro'`),
);

const plans = async () => (await admin.get("/api/v1/admin/plans").expect(200)).body.plans as { id: string; slug: string }[];
async function createKey(agent: Agent) {
  return (await agent.post("/api/v1/api-keys").send({ name: "Key" }).expect(201)).body as { key: string; apiKey: { id: string } };
}
async function subscribe(agent: Agent) {
  const id = (await agent.post("/api/v1/billing/checkout").expect(201)).body.subscriptionId as string;
  t.razorpayServer.charge(id);
  await agent.post("/api/v1/billing/refresh").expect(200);
  return id;
}

describe("access", () => {
  it("is refused by the server for everyone else", async () => {
    const id = aliceId;
    const calls: [method: "get" | "post" | "patch", path: string][] = [
      ["get", "overview"], ["get", "users"], ["get", `users/${id}`], ["patch", `users/${id}`], ["post", `users/${id}/api-keys/${id}/revoke`],
      ["get", "subscriptions"], ["post", `subscriptions/${id}/refresh`], ["post", `subscriptions/${id}/cancel`],
      ["get", "payments"], ["get", "webhook-events"], ["get", "plans"], ["patch", `plans/${id}`], ["get", "does-not-exist"],
    ];
    for (const [method, path] of calls) {
      await alice[method](`/api/v1/admin/${path}`).expect(403);
      await request(t.app)[method](`/api/v1/admin/${path}`).expect(401);
    }
    const { key } = await createKey(admin);
    await request(t.app).get("/api/v1/admin/users").set("Authorization", `Bearer ${key}`).expect(401);
  });

  it("cannot be taken by editing your own profile", async () => {
    await alice.patch("/api/v1/me").send({ name: "alice", role: "admin", status: "active" }).expect(200);
    expect((await alice.get("/api/v1/me")).body.user.role).toBe("user");
  });
});

describe("accounts", () => {
  it("lists, searches and shows them without secrets", async () => {
    await createKey(alice);
    const { body } = await admin.get("/api/v1/admin/users").query({ search: "ALICE" }).expect(200);
    expect(body).toEqual({
      hasMore: false,
      items: [expect.objectContaining({ email: "alice@example.com", planName: "Free", apiKeyCount: 1, requestsThisMonth: 0 })],
    });
    expect((await admin.get("/api/v1/admin/users").query({ search: "%" }).expect(200)).body.items).toEqual([]);
    const detail = await admin.get(`/api/v1/admin/users/${aliceId}`).expect(200);
    expect(detail.body).toMatchObject({ planName: "Free", quota: { month: { used: 0, limit: 500 } }, apiKeys: [{ name: "Key" }] });
    expect(detail.text + JSON.stringify(body)).not.toMatch(/keyHash|googleId|google-alice|tokenVersion/);
  });

  it("suspending stops sessions, API keys and new sign-ins at once, and can be undone", async () => {
    const { key } = await createKey(alice);
    const ask = () => request(t.app).post("/api/v1/rag/query").set("Authorization", `Bearer ${key}`).send({});
    await ask().expect(422);
    await admin.patch(`/api/v1/admin/users/${aliceId}`).send({ status: "suspended" }).expect(200);
    expect((await ask().expect(403)).body.error.code).toBe("ACCOUNT_SUSPENDED");
    expect((await alice.get("/api/v1/me").expect(403)).body.error.code).toBe("ACCOUNT_SUSPENDED");
    t.google.profile = { googleId: "google-alice", email: "alice@example.com", name: "alice" };
    const agent = request.agent(t.app);
    const state = new URL((await agent.get("/api/v1/auth/google")).headers.location!).searchParams.get("state")!;
    const back = await agent.get("/api/auth/callback/google").query({ code: "code", state }).expect(302);
    expect(back.headers.location).toBe("/login?error=suspended");
    await admin.patch(`/api/v1/admin/users/${aliceId}`).send({ status: "active" }).expect(200);
    await ask().expect(422);
    await alice.get("/api/v1/me").expect(200);
  });

  it("administrators cannot lock themselves out", async () => {
    const { id } = (await admin.get("/api/v1/me")).body.user;
    await admin.patch(`/api/v1/admin/users/${id}`).send({ status: "suspended" }).expect(400);
  });

  it("revokes a key, but only under its real owner", async () => {
    const { key, apiKey } = await createKey(alice);
    const adminId = (await admin.get("/api/v1/me")).body.user.id;
    await admin.post(`/api/v1/admin/users/${adminId}/api-keys/${apiKey.id}/revoke`).expect(404);
    await admin.post(`/api/v1/admin/users/${aliceId}/api-keys/${apiKey.id}/revoke`).expect(200);
    await request(t.app).post("/api/v1/rag/query").set("Authorization", `Bearer ${key}`).send({}).expect(401);
  });
});

describe("plans", () => {
  it("changes limits for everyone at once, and the price for new customers", async () => {
    const all = await plans();
    const [free, pro] = [all.find((p) => p.slug === "free")!, all.find((p) => p.slug === "pro")!];
    await admin.patch(`/api/v1/admin/plans/${free.id}`).send({ requestsPerMinute: 5 }).expect(200);
    expect((await alice.get("/api/v1/usage")).body.quota.minute.limit).toBe(5);
    await admin.patch(`/api/v1/admin/plans/${free.id}`).send({ requestsPerMinute: 10 }).expect(200);

    await subscribe(alice);
    await admin.patch(`/api/v1/admin/plans/${pro.id}`).send({ price: 99900 }).expect(200);
    const { body } = await alice.get("/api/v1/billing");
    expect([body.subscription.amount, body.plans[1].price]).toEqual([49900, 99900]);
  });

  it("refuses settings that make no sense", async () => {
    const all = await plans();
    const [free, pro] = [all.find((p) => p.slug === "free")!, all.find((p) => p.slug === "pro")!];
    for (const [plan, changes, status] of [
      [free, { price: 100 }, 400], [free, { isActive: false }, 400], [pro, { price: 50 }, 400],
      [pro, { requestsPerMinute: 0 }, 422], [pro, { slug: "x" }, 422], [pro, {}, 422],
    ] as const) {
      await admin.patch(`/api/v1/admin/plans/${plan.id}`).send(changes).expect(status);
    }
  });
});

describe("payments", () => {
  it("shows subscriptions, failed payments and failed webhooks", async () => {
    const id = await subscribe(alice);
    const failed = t.razorpayServer.failRenewal(id);
    const event = t.razorpayServer.event("pending", id, failed);
    t.razorpayServer.state.down = true;
    await request(t.app).post("/api/webhooks/razorpay").set(event.headers).send(event.body).expect(502);
    t.razorpayServer.state.down = false;
    const webhooks = await admin.get("/api/v1/admin/webhook-events").query({ status: "failed" }).expect(200);
    expect(webhooks.body.items).toEqual([expect.objectContaining({ eventType: "subscription.pending", attempts: 1, error: expect.any(String) })]);
    await request(t.app).post("/api/webhooks/razorpay").set(event.headers).send(event.body).expect(200);

    const payments = await admin.get("/api/v1/admin/payments").query({ status: "failed" }).expect(200);
    expect(payments.body.items).toEqual([expect.objectContaining({ email: "alice@example.com", failureReason: "Your card has insufficient funds" })]);
    const { body } = await admin.get("/api/v1/admin/subscriptions").query({ status: "pending" }).expect(200);
    expect(body.items).toHaveLength(1);
    expect((await admin.get("/api/v1/admin/overview").expect(200)).body).toMatchObject({
      users: { total: 2, suspended: 0 },
      subscriptions: { active: 0, withProblem: 1 },
      failedPaymentsThisMonth: 1,
      failedWebhooks: 0,
    });
  });

  it("ends a subscription at the end of the period, or at once", async () => {
    await subscribe(alice);
    const planOf = async () => (await alice.get("/api/v1/billing")).body.plan.slug;
    const { id } = (await admin.get("/api/v1/admin/subscriptions")).body.items[0];
    await admin.post(`/api/v1/admin/subscriptions/${id}/cancel`).send({}).expect(200);
    expect(await planOf()).toBe("pro");
    await admin.post(`/api/v1/admin/subscriptions/${id}/cancel`).send({ atOnce: true }).expect(200);
    expect(await planOf()).toBe("free");
    await admin.post(`/api/v1/admin/subscriptions/${id}/cancel`).send({}).expect(409);
  });
});

it("cancelling keeps a paid month that we did not know about yet", async () => {
  const razorpayId = (await alice.post("/api/v1/billing/checkout").expect(201)).body.subscriptionId as string;
  t.razorpayServer.charge(razorpayId); // the webhook never arrives
  const { id } = (await admin.get("/api/v1/admin/subscriptions")).body.items[0];
  await admin.post(`/api/v1/admin/subscriptions/${id}/cancel`).send({}).expect(200);
  expect(t.razorpayServer.subscriptions.get(razorpayId)!.status).toBe("active");
  expect((await alice.get("/api/v1/billing")).body).toMatchObject({ plan: { slug: "pro" }, subscription: { cancelAtPeriodEnd: true } });
});

it("adds up what Gemini reports, also when an answer breaks off", async () => {
  const usage: GeminiUsage[] = [];
  const service = new GeminiService({
    apiKey: "k", chatModel: "chat", fallbackChatModel: "chat", embeddingModel: "embed", maxOutputTokens: 100, onUsage: (u) => usage.push(u),
  });
  const part = (text: string, promptTokenCount: number, candidatesTokenCount: number, thoughtsTokenCount: number) =>
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount, candidatesTokenCount, thoughtsTokenCount } })}\n\n`;
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    new Response(part("Hello ", 10, 1, 2) + part("world", 10, 3, 2), { headers: { "content-type": "text/event-stream" } }),
  );
  try {
    expect(await service.generate({ system: "", history: [], prompt: "Hi" })).toBe("Hello world");
    fetch.mockImplementation(async () => new Response("{}", { status: 400 }));
    await service.generate({ system: "", history: [], prompt: "Hi" }).catch(() => undefined);
  } finally {
    fetch.mockRestore();
  }
  expect(usage).toEqual([{ model: "chat", inputTokens: 10, outputTokens: 5 }, { model: "chat", inputTokens: 0, outputTokens: 0 }]);
  const repo = new GeminiUsageRepository(t.db);
  await Promise.all(usage.map((u) => repo.add(u)));
  expect((await admin.get("/api/v1/admin/overview")).body.geminiUsage).toEqual([
    { usageDate: new Date().toISOString().slice(0, 10), model: "chat", requests: 2, inputTokens: 10, outputTokens: 5 },
  ]);
});
