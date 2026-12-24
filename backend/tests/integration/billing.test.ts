import { createHmac } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { razorpayConfig } from "../../src/config/razorpay.ts";
import { buildApp } from "../../src/container.ts";
import type { Subscription } from "../../src/db/schema.ts";
import { SubscriptionRepository } from "../../src/repositories/subscription.repository.ts";
import { changesFrom } from "../../src/services/billing.service.ts";
import { paidUntil } from "../../src/services/entitlement.service.ts";
import { razorpayTestConfig } from "../helpers/fake-razorpay.ts";
import { createTestApp, testEnv, type TestApp } from "../helpers/test-app.ts";

type Agent = Awaited<ReturnType<TestApp["signIn"]>>;
type Event = ReturnType<TestApp["razorpayServer"]["event"]>;
const CRON = { Authorization: `Bearer ${testEnv.CRON_SECRET}` };
let t: TestApp;
let alice: Agent;
let bob: Agent;

beforeAll(async () => {
  t = await createTestApp();
  [alice, bob] = [await t.signIn("alice"), await t.signIn("bob")];
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.client.exec(`
    delete from payments; delete from subscriptions; delete from razorpay_plans; delete from webhook_events;
    update plans set price = 49900, is_active = true where slug = 'pro'`);
  t.razorpayServer.state.down = false;
  t.razorpayServer.calls.length = 0;
});

const rows = async (table: string) => (await t.client.query<Record<string, unknown>>(`select * from ${table} order by 1`)).rows;
const planOf = async (agent: Agent) => (await agent.get("/api/v1/billing").expect(200)).body.plan.slug as string;
const send = ({ body, headers }: Event) => request(t.app).post("/api/webhooks/razorpay").set(headers).send(body);
const checkout = async (agent: Agent) =>
  (await agent.post("/api/v1/billing/checkout").expect(201)).body.subscriptionId as string;
/** Everything up to a running Pro subscription. */
async function subscribe(agent: Agent) {
  const id = await checkout(agent);
  const payment = t.razorpayServer.charge(id);
  await send(t.razorpayServer.event("charged", id, payment)).expect(200);
  return id;
}
/** Moves the paid period into the past. */
const endPeriod = (daysAgo: number) =>
  t.client.exec(`update subscriptions set current_period_end = now() - interval '${daysAgo} days'`);

describe("buying Pro", () => {
  it("activates only after a verified payment, and existing keys get the Pro limits", async () => {
    const { key } = (await alice.post("/api/v1/api-keys").send({ name: "Key" }).expect(201)).body;
    const kb = await t.createKb(alice);
    const minuteLimit = async () =>
      (await request(t.app).post("/api/v1/rag/query").set("Authorization", `Bearer ${key}`).send({ question: "Hi?", knowledgeBaseId: kb }))
        .headers["x-ratelimit-limit"];
    expect(await minuteLimit()).toBe("5"); // the limit per key on the Free plan

    const { body } = await alice.post("/api/v1/billing/checkout").expect(201);
    expect(body).toEqual({
      keyId: "rzp_test_abc",
      subscriptionId: expect.stringMatching(/^sub_/),
      planName: "Pro",
      amount: 49900,
      currency: "INR",
      customer: { name: "alice", email: "alice@example.com" },
    });
    expect(await planOf(alice)).toBe("free");

    const payment = t.razorpayServer.charge(body.subscriptionId);
    const verified = await alice.post("/api/v1/billing/verify").send(t.razorpayServer.checkoutResult(body.subscriptionId, payment.id)).expect(200);
    expect(verified.body).toMatchObject({
      plan: { slug: "pro" },
      subscription: { status: "active", amount: 49900, cancelAtPeriodEnd: false, nextBillingAt: expect.any(String) },
      payments: [{ paymentId: payment.id, invoiceId: payment.invoice_id, amount: 49900, status: "captured" }],
    });
    expect(await minuteLimit()).toBe("30");
    expect(await planOf(bob)).toBe("free");
  });

  it("does not believe the browser", async () => {
    const id = await checkout(alice);
    const honest = t.razorpayServer.checkoutResult(id, "pay_1234567890");
    // A right signature, but Razorpay knows of no payment.
    expect((await alice.post("/api/v1/billing/verify").send(honest).expect(200)).body.plan.slug).toBe("free");
    t.razorpayServer.charge(id);
    for (const wrong of [{ signature: "0".repeat(64) }, { paymentId: "pay_other" }]) {
      await alice.post("/api/v1/billing/verify").send({ ...honest, ...wrong }).expect(400);
    }
    await alice.post("/api/v1/billing/verify").send({ ...honest, signature: "yes" }).expect(422);
    await bob.post("/api/v1/billing/verify").send(honest).expect(404); // someone else's subscription
    expect(await planOf(alice)).toBe("free");
  });

  it("authorisation alone is not enough", async () => {
    const id = await checkout(alice);
    t.razorpayServer.subscriptions.get(id)!.status = "authenticated";
    await send(t.razorpayServer.event("authenticated", id)).expect(200);
    expect(await planOf(alice)).toBe("free");
    t.razorpayServer.subscriptions.get(id)!.status = "active"; // but nothing was charged
    await send(t.razorpayServer.event("activated", id)).expect(200);
    expect(await planOf(alice)).toBe("free");
  });

  it("never makes two subscriptions, however often the button is clicked", async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => alice.post("/api/v1/billing/checkout")));
    const ids = new Set(results.filter((r) => r.status === 201).map((r) => r.body.subscriptionId as string));
    expect(ids.size).toBe(1);
    expect(await rows("subscriptions")).toHaveLength(1);
    const usable = [...t.razorpayServer.subscriptions.values()].filter((s) => s.status === "created" && s.notes.userId);
    expect(usable.map((s) => s.id)).toEqual([...ids]);
    t.razorpayServer.charge([...ids][0]!);
    await alice.post("/api/v1/billing/checkout").expect(409); // paid in another tab, and no webhook yet
    expect(await planOf(alice)).toBe("pro");
  });

  it("uses the price from the database, one Razorpay plan per price", async () => {
    const first = await checkout(alice);
    await checkout(bob);
    expect(await rows("razorpay_plans")).toHaveLength(1);
    await t.client.exec("update plans set price = 59900 where slug = 'pro'");
    const second = await checkout(alice);
    expect(second).not.toBe(first);
    expect(t.razorpayServer.subscriptions.get(first)!.status).toBe("cancelled");
    expect((await rows("razorpay_plans")).map((p) => p.amount)).toEqual(expect.arrayContaining([49900, 59900]));
  });

  it("cannot be bought without a price or without payment settings", async () => {
    await t.client.exec("update plans set price = null where slug = 'pro'");
    await alice.post("/api/v1/billing/checkout").expect(409);
    expect((await alice.get("/api/v1/billing")).body.canBuy).toBe(false);
    const { url, headers } = { url: "/api/webhooks/razorpay", headers: { "x-razorpay-signature": "x" } };
    const app = buildApp(testEnv, { ...t, razorpay: null });
    await request(app).post(url).set(headers).send("{}").expect(503);
    expect((await request(app).get("/api/v1/plans").expect(200)).body.plans.map((p: { slug: string }) => p.slug)).toEqual(["free", "pro"]);
  });

  it("knows test and live mode, and never mixes them", async () => {
    const env = (id: string) => razorpayConfig({ ...testEnv, RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "w" });
    expect([env("rzp_test_1")?.mode, env("rzp_live_1")?.mode, env("wrong")]).toEqual(["test", "live", null]);
    expect(razorpayConfig(testEnv)).toBeNull();
    const id = await subscribe(alice);
    await t.client.exec("update subscriptions set mode = 'live'");
    expect(await planOf(alice)).toBe("free");
    expect((await send(t.razorpayServer.event("charged", id)).expect(200)).body.status).toBe("ignored");
  });
});

describe("webhooks", () => {
  it("refuses wrong signatures and changes nothing", async () => {
    const id = await checkout(alice);
    const payment = t.razorpayServer.charge(id);
    const good = t.razorpayServer.event("charged", id, payment);
    await send(t.razorpayServer.event("charged", id, payment, "wrong-secret")).expect(400);
    await send({ ...good, body: good.body.replace("49900", "1") }).expect(400);
    await send({ ...good, headers: { ...good.headers, "x-razorpay-signature": "" } }).expect(400);
    await request(t.app).post("/api/webhooks/razorpay").expect(400);
    expect([await planOf(alice), await rows("webhook_events"), await rows("payments")]).toEqual(["free", [], []]);
    // The signature covers the exact bytes, also when they are not how we would write JSON.
    const spaced = `${good.body} \n`;
    const signature = createHmac("sha256", razorpayTestConfig.webhookSecret).update(spaced).digest("hex");
    await send({ body: spaced, headers: { ...good.headers, "x-razorpay-signature": signature } }).expect(200);
    expect(await planOf(alice)).toBe("pro");
  });

  it("handles the same event once, also when it arrives twice at the same time", async () => {
    const id = await checkout(alice);
    const event = t.razorpayServer.event("charged", id, t.razorpayServer.charge(id));
    await Promise.all([send(event).expect(200), send(event).expect(200)]);
    expect((await send(event).expect(200)).body.status).toBe("duplicate");
    expect(await rows("webhook_events")).toEqual([expect.objectContaining({ processing_status: "processed", attempts: 3 })]);
    expect(await rows("payments")).toHaveLength(1);
    expect(await rows("subscriptions")).toEqual([expect.objectContaining({ paid_count: 1, status: "active" })]);
  });

  it("does not care about the order of events", async () => {
    const id = await checkout(alice);
    const payment = t.razorpayServer.charge(id);
    for (const name of ["charged", "authenticated", "activated"]) await send(t.razorpayServer.event(name, id, payment)).expect(200);
    const failed = { ...payment, status: "failed", error_description: "late news" };
    await send(t.razorpayServer.event("pending", id, failed)).expect(200);
    expect(await planOf(alice)).toBe("pro");
    expect(await rows("payments")).toEqual([expect.objectContaining({ status: "captured", failure_reason: null })]);
  });

  it("keeps a failed event and succeeds when Razorpay sends it again", async () => {
    const id = await checkout(alice);
    const event = t.razorpayServer.event("charged", id, t.razorpayServer.charge(id));
    t.razorpayServer.state.down = true;
    const { text } = await send(event).expect(502);
    expect(text).not.toContain("trouble");
    expect(await rows("webhook_events")).toEqual([
      expect.objectContaining({ processing_status: "failed", error: expect.stringContaining("500 We are facing some trouble") }),
    ]);
    expect(await planOf(alice)).toBe("free");
    t.razorpayServer.state.down = false;
    await send(event).expect(200);
    expect(await rows("webhook_events")).toEqual([expect.objectContaining({ processing_status: "processed", attempts: 2, error: null })]);
    expect(await planOf(alice)).toBe("pro");
  });

  it("saves neither payment nor subscription when one of them fails", async () => {
    const id = await checkout(alice);
    const event = t.razorpayServer.event("charged", id, t.razorpayServer.charge(id));
    await t.client.exec("alter table subscriptions add constraint broken check (status = 'created')");
    try {
      await send(event).expect(500);
    } finally {
      await t.client.exec("alter table subscriptions drop constraint broken");
    }
    expect(await rows("payments")).toEqual([]);
  });

  it("ignores other events and subscriptions of other sites, and stores no card data", async () => {
    expect((await send(t.razorpayServer.event("charged", "sub_unknown")).expect(200)).body.status).toBe("ignored");
    const id = await subscribe(alice);
    expect((await send(t.razorpayServer.event("updated", id)).expect(200)).body.status).toBe("ignored");
    await send(t.razorpayServer.event("pending", id, t.razorpayServer.failRenewal(id))).expect(200);
    const everything = JSON.stringify([await rows("payments"), await rows("webhook_events"), await rows("subscriptions")]);
    expect(everything).not.toMatch(/1111|Card Holder/);
  });
});

describe("after the first month", () => {
  it("a renewal extends the time", async () => {
    const id = await subscribe(alice);
    const before = (await rows("subscriptions"))[0]!.current_period_end as Date;
    await send(t.razorpayServer.event("charged", id, t.razorpayServer.charge(id, 30))).expect(200);
    const [after] = await rows("subscriptions");
    expect((after!.current_period_end as Date).getTime() - before.getTime()).toBeCloseTo(30 * 86_400_000, -4);
    expect([after!.paid_count, (await rows("payments")).length]).toEqual([2, 2]);
  });

  it("a failed renewal gives no new month: grace period, then Free, then Pro again after payment", async () => {
    const id = await subscribe(alice);
    await send(t.razorpayServer.event("pending", id, t.razorpayServer.failRenewal(id))).expect(200);
    await endPeriod(1); // 3 days of grace
    const { body } = await alice.get("/api/v1/billing").expect(200);
    expect(body).toMatchObject({
      plan: { slug: "pro" },
      subscription: {
        status: "pending",
        nextBillingAt: null,
        paymentProblem: { reason: "Your card has insufficient funds", payUrl: "https://rzp.io/i/test" },
      },
    });
    await endPeriod(4);
    expect(await planOf(alice)).toBe("free");
    await send(t.razorpayServer.event("charged", id, t.razorpayServer.charge(id))).expect(200);
    expect(await planOf(alice)).toBe("pro");
  });

  it("an active status without a new payment does not extend anything", async () => {
    const id = await subscribe(alice);
    t.razorpayServer.failRenewal(id);
    t.razorpayServer.subscriptions.get(id)!.status = "active";
    await send(t.razorpayServer.event("resumed", id)).expect(200);
    await endPeriod(4);
    expect(await planOf(alice)).toBe("free");
  });

  it("no grace once Razorpay gave up, and a new subscription replaces the old one", async () => {
    const id = await subscribe(alice);
    await send(t.razorpayServer.event("halted", id, t.razorpayServer.failRenewal(id, "halted"))).expect(200);
    await endPeriod(1);
    expect(await planOf(alice)).toBe("free");
    const next = await subscribe(alice);
    expect(next).not.toBe(id);
    expect(t.razorpayServer.subscriptions.get(id)!.status).toBe("cancelled");
    expect(await planOf(alice)).toBe("pro");
  });

  it("the daily check finds changes whose webhook never came", async () => {
    const id = await checkout(alice);
    t.razorpayServer.charge(id);
    await request(t.app).get("/api/v1/internal/maintenance").expect(401);
    await t.client.exec("insert into webhook_events (provider, provider_event_id, event_type, processing_status, received_at) values ('razorpay', 'old', 'x', 'processed', now() - interval '91 days'), ('razorpay', 'bad', 'x', 'failed', now() - interval '91 days')");
    const { body } = await request(t.app).get("/api/v1/internal/maintenance").set(CRON).expect(200);
    expect(body).toEqual({ subscriptions: { checked: 1, failed: 0 }, deletedLogs: 0, deletedWebhookEvents: 1 });
    expect(await planOf(alice)).toBe("pro");
    t.razorpayServer.state.down = true;
    expect((await request(t.app).get("/api/v1/internal/maintenance").set(CRON).expect(200)).body.subscriptions).toEqual({ checked: 1, failed: 1 });
    expect(await planOf(alice)).toBe("pro");
  });

  it("checks customers before unfinished checkouts, and one that fails does not block the others", async () => {
    await checkout(bob);
    await subscribe(alice);
    await t.client.exec("update subscriptions set updated_at = now() - interval '1 day' where status = 'created'");
    const repo = new SubscriptionRepository(t.db, "test");
    expect((await repo.listAllOpen(1))[0]!.status).toBe("active");
    const before = (await repo.listAllOpen(1))[0]!.updatedAt;
    t.razorpayServer.state.down = true;
    await request(t.app).get("/api/v1/internal/maintenance").set(CRON).expect(200);
    expect((await repo.listAllOpen(1))[0]!.updatedAt.getTime()).toBeGreaterThan(before.getTime());
  });
});

describe("leaving", () => {
  it("cancelling keeps Pro until the paid time ends", async () => {
    const id = await subscribe(alice);
    const { body } = await alice.post("/api/v1/billing/cancel").expect(200);
    expect(body).toMatchObject({ plan: { slug: "pro" }, subscription: { status: "active", cancelAtPeriodEnd: true, nextBillingAt: null } });
    expect(body.until).toBe(body.subscription.currentPeriodEnd); // no grace, since nothing more will be charged
    await alice.post("/api/v1/billing/cancel").expect(200); // twice does no harm
    expect(t.razorpayServer.calls.filter((c) => c.endsWith("/cancel"))).toHaveLength(1);
    expect((await alice.post("/api/v1/billing/checkout").expect(409)).body.error.message).toContain("still runs");

    Object.assign(t.razorpayServer.subscriptions.get(id)!, { status: "cancelled", ended_at: Math.floor(Date.now() / 1000) });
    await send(t.razorpayServer.event("cancelled", id)).expect(200);
    expect(await planOf(alice)).toBe("pro"); // paid is paid
    await endPeriod(0);
    expect(await planOf(alice)).toBe("free");
  });

  it("nothing brings an ended subscription back", async () => {
    const id = await subscribe(alice);
    Object.assign(t.razorpayServer.subscriptions.get(id)!, { status: "cancelled", ended_at: Math.floor(Date.now() / 1000) - 5 });
    await send(t.razorpayServer.event("cancelled", id)).expect(200);
    expect(await planOf(alice)).toBe("free"); // ended at once at Razorpay
    t.razorpayServer.charge(id, 30);
    await send(t.razorpayServer.event("charged", id)).expect(200);
    expect(await planOf(alice)).toBe("free");
    await alice.post("/api/v1/billing/cancel").expect(404);
  });

  it("a payment that arrived just before the cancellation still counts", async () => {
    const id = await checkout(alice);
    t.razorpayServer.charge(id);
    const { body } = await alice.post("/api/v1/billing/cancel").expect(200);
    expect(body.plan.slug).toBe("pro");
    const row = { status: "created", paidCount: 0, currentPeriodEnd: null } as Subscription;
    const end = new Date("2027-01-31T00:00:00Z");
    const remote = { id, status: "cancelled" as const, paidCount: 1, currentStart: new Date(), currentEnd: end, endedAt: new Date(), shortUrl: null };
    expect(changesFrom(row, remote)).toMatchObject({ status: "cancelled", paidCount: 1, currentPeriodEnd: end });
    expect(changesFrom({ ...row, paidCount: 1 }, remote)).not.toHaveProperty("currentPeriodEnd"); // unpaid cycle
  });

  it("a test server does not delete an account with a live subscription", async () => {
    const dave = await t.signIn("dave");
    await subscribe(dave);
    await t.client.exec("update subscriptions set mode = 'live'");
    const remove = () => dave.delete("/api/v1/me").send({ confirmEmail: "dave@example.com" });
    expect((await remove().expect(409)).body.error.message).toContain("not deleted");
    await dave.get("/api/v1/me").expect(200);
    await t.client.exec("update subscriptions set mode = 'test'");
    await remove().expect(204);
  });

  it("says so when Razorpay does not answer, and keeps the old state", async () => {
    await subscribe(alice);
    t.razorpayServer.state.down = true;
    const { body } = await alice.post("/api/v1/billing/cancel").expect(502);
    expect(body.error.code).toBe("PAYMENT_PROVIDER_ERROR");
    expect((await alice.get("/api/v1/billing")).body.subscription.cancelAtPeriodEnd).toBe(false);
  });

  it("deleting the account ends the subscription first, or does not delete", async () => {
    const carol = await t.signIn("carol");
    const id = await subscribe(carol);
    const remove = () => carol.delete("/api/v1/me").send({ confirmEmail: "carol@example.com" });
    t.razorpayServer.state.down = true;
    expect((await remove().expect(502)).body.error.message).toContain("not deleted");
    await carol.get("/api/v1/me").expect(200);
    t.razorpayServer.state.down = false;
    await remove().expect(204);
    expect(t.razorpayServer.subscriptions.get(id)!.status).toBe("cancelled");
    expect(await rows("payments")).toEqual([expect.objectContaining({ user_id: null, amount: 49900 })]); // stays in the books
  });
});

it("paid access per status", () => {
  const end = new Date("2027-01-31T00:00:00Z");
  const until = (status: Subscription["status"], extra: Partial<Subscription> = {}) =>
    paidUntil({ status, currentPeriodEnd: end, cancelAtPeriodEnd: false, endedAt: null, ...extra }, 3)?.toISOString().slice(0, 10) ?? null;
  expect(until("active")).toBe("2027-02-03");
  expect(until("active", { cancelAtPeriodEnd: true })).toBe("2027-01-31");
  expect(until("pending")).toBe("2027-02-03");
  for (const status of ["halted", "paused", "completed", "cancelled"] as const) expect(until(status)).toBe("2027-01-31");
  expect(until("cancelled", { endedAt: new Date("2027-01-10T00:00:00Z") })).toBe("2027-01-10");
  for (const status of ["created", "authenticated", "expired"] as const) expect(until(status)).toBeNull();
  expect(until("active", { currentPeriodEnd: null })).toBeNull();
});
