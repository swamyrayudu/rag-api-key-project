import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { makePdf } from "../helpers/pdf.ts";
import { createTestApp, type TestApp } from "../helpers/test-app.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());

it("free key, limit reached, pays 399 rupees, and the same key goes on with Pro", async () => {
  const asha = await t.signIn("asha");
  const kb = await t.createKb(asha);
  const pdf = await makePdf(["The laptop warranty lasts 24 months."]);
  await t.processor.process((await t.upload(asha, kb, pdf)).body.document.id);
  t.generator.reply = "It lasts 24 months [1].";
  const { key } = (await asha.post("/api/v1/api-keys").send({ name: "Website" }).expect(201)).body as { key: string };
  const ask = () =>
    request(t.app)
      .post("/api/v1/rag/query")
      .set("Authorization", `Bearer ${key}`)
      .send({ question: "How long is the laptop warranty?", knowledgeBaseId: kb });
  const billing = async () => (await asha.get("/api/v1/billing").expect(200)).body;

  // Free: nothing to pay, five requests a minute.
  expect(await billing()).toMatchObject({ plan: { slug: "free", price: 0 }, subscription: null, canBuy: true });
  for (let i = 0; i < 5; i++) await ask().expect(200);
  const refused = await ask().expect(429);
  expect(refused.body.upgradeUrl).toMatch(/\/dashboard\/billing$/);
  expect(t.razorpayServer.calls).toEqual([]); // reaching a limit never charges anyone

  // Opening the payment window changes nothing yet.
  const checkout = (await asha.post("/api/v1/billing/checkout").expect(201)).body;
  expect(checkout).toMatchObject({ planName: "Pro", amount: 39900, currency: "INR" });
  await ask().expect(429);

  // Paid: Razorpay confirms it, and the same key works at once.
  const payment = t.razorpayServer.charge(checkout.subscriptionId);
  await asha.post("/api/v1/billing/verify").send(t.razorpayServer.checkoutResult(checkout.subscriptionId, payment.id)).expect(200);
  expect((await ask().expect(200)).headers["x-ratelimit-limit"]).toBe("30");
  expect(await billing()).toMatchObject({
    plan: { slug: "pro", limits: { minute: 30, week: 1000, month: 3000 } },
    subscription: { amount: 39900, status: "active" },
    payments: [{ amount: 39900, status: "captured" }],
  });

  // Paying twice is not possible.
  expect((await asha.post("/api/v1/billing/checkout").expect(409)).body.error.message).toBe("You already have a subscription.");
});
