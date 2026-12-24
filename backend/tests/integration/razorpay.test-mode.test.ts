import { afterAll, describe, expect, it } from "vitest";
import { razorpayConfig } from "../../src/config/razorpay.ts";
import { RazorpayClient } from "../../src/services/razorpay.service.ts";
import { testEnv } from "../helpers/test-app.ts";

/**
 * Talks to the real Razorpay in Test Mode. No money can move. Runs only with keys of their own:
 *   TEST_RAZORPAY_KEY_ID=rzp_test_... TEST_RAZORPAY_KEY_SECRET=... npx vitest run razorpay
 */
const { TEST_RAZORPAY_KEY_ID: keyId, TEST_RAZORPAY_KEY_SECRET: keySecret } = process.env;
const config = razorpayConfig({
  ...testEnv,
  RAZORPAY_KEY_ID: keyId,
  RAZORPAY_KEY_SECRET: keySecret,
  RAZORPAY_WEBHOOK_SECRET: "not used here",
});

describe.skipIf(config?.mode !== "test")("Razorpay Test Mode", () => {
  let id: string | undefined;
  const client = () => new RazorpayClient(config!);
  afterAll(async () => {
    if (id) await client().cancelSubscription(id, false).catch(() => undefined);
  });

  it("creates a plan and a subscription, reads it and cancels it", async () => {
    const planId = await client().createPlan({ name: "Automatic test", amount: 100, currency: "INR" });
    const created = await client().createSubscription(planId, { purpose: "automatic test" });
    id = created.id;
    expect(created).toMatchObject({ status: "created", paidCount: 0, shortUrl: expect.stringContaining("https://") });
    expect(await client().fetchSubscription(id)).toMatchObject({ id, status: "created" });
    expect(await client().listPaidInvoices(id)).toEqual([]);
    expect((await client().cancelSubscription(id, false)).status).toBe("cancelled");
    id = undefined;
  }, 30_000);

  it("explains a refusal without showing the secret", async () => {
    const wrong = new RazorpayClient({ ...config!, keySecret: "wrong-secret" });
    const err = await wrong.fetchSubscription("sub_00000000000000").catch((e: Error) => e);
    expect(err).toMatchObject({ code: "PAYMENT_PROVIDER_ERROR", cause: { message: expect.stringContaining("401") } });
    expect(JSON.stringify([err, String((err as Error).cause)])).not.toContain("wrong-secret");
  });
});
