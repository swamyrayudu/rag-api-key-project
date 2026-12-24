import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { RazorpayConfig } from "../../src/config/razorpay.ts";

export const razorpayTestConfig: RazorpayConfig = {
  mode: "test",
  keyId: "rzp_test_abc",
  keySecret: "test-key-secret",
  webhookSecret: "test-webhook-secret",
};

export interface FakeSubscription {
  id: string;
  plan_id: string;
  status: string;
  paid_count: number;
  current_start: number | null;
  current_end: number | null;
  ended_at: number | null;
  short_url: string;
  notes: Record<string, string>;
}
interface FakeInvoice {
  id: string;
  subscription_id: string;
  payment_id: string;
  order_id: string;
  amount: number;
  amount_paid: number;
  currency: string;
  status: string;
  paid_at: number;
}

const id = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const hmac = (secret: string, content: string) => createHmac("sha256", secret).update(content).digest("hex");
const DAY = 24 * 60 * 60;
const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * A small copy of Razorpay's HTTP API on this computer. Our code talks to it through the official SDK,
 * so addresses, sign-in and data formats are exercised too. The real one: razorpay.test-mode.test.ts.
 */
export async function startFakeRazorpay() {
  const plans = new Map<string, { id: string; item: { amount: number } }>();
  const subscriptions = new Map<string, FakeSubscription>();
  const invoices: FakeInvoice[] = [];
  const calls: string[] = [];
  const state = { down: false };

  async function answer(req: IncomingMessage): Promise<[number, unknown]> {
    const url = new URL(req.url!, "http://localhost");
    calls.push(`${req.method} ${url.pathname}`);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString() || "{}") as Record<string, never>) : {};
    const refuse = (status: number, description: string): [number, unknown] => [status, { error: { code: "BAD_REQUEST_ERROR", description } }];
    if (state.down) return refuse(500, "We are facing some trouble");
    const { keyId, keySecret } = razorpayTestConfig;
    if (req.headers.authorization !== `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`) {
      return refuse(401, "Authentication failed");
    }
    const [, , resource, itemId, action] = url.pathname.split("/");
    if (req.method === "POST" && resource === "plans") {
      const plan = { id: id("plan"), ...body } as unknown as { id: string; item: { amount: number } };
      plans.set(plan.id, plan);
      return [200, plan];
    }
    if (req.method === "POST" && resource === "subscriptions" && !itemId) {
      const { plan_id, total_count, notes } = body as unknown as { plan_id: string; total_count: number; notes: Record<string, string> };
      if (!plans.has(plan_id) || !total_count) return refuse(400, "The id provided does not exist");
      const subscription: FakeSubscription = {
        id: id("sub"), plan_id, status: "created", paid_count: 0, notes,
        current_start: null, current_end: null, ended_at: null, short_url: "https://rzp.io/i/test",
      };
      subscriptions.set(subscription.id, subscription);
      return [200, { ...subscription }];
    }
    if (resource === "invoices") {
      const items = invoices.filter((i) => i.subscription_id === url.searchParams.get("subscription_id"));
      return [200, { entity: "collection", count: items.length, items }];
    }
    const subscription = subscriptions.get(itemId ?? "");
    if (!subscription) return refuse(400, "The id provided does not exist");
    if (action === "cancel") {
      const atEnd = Number((body as { cancel_at_cycle_end?: number | boolean }).cancel_at_cycle_end ?? 0) === 1;
      if (["cancelled", "completed", "expired"].includes(subscription.status)) return refuse(400, "Subscription is not cancellable");
      if (atEnd && subscription.status !== "active") return refuse(400, "no billing cycle is going on");
      if (!atEnd) Object.assign(subscription, { status: "cancelled", ended_at: nowSeconds() });
    }
    return [200, { ...subscription }];
  }

  const server = createServer((req, res) => {
    void answer(req).then(([status, body]) => {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  /** A customer pays the first time, or a renewal succeeds. */
  function charge(subscriptionId: string, startInDays = 0) {
    const s = subscriptions.get(subscriptionId)!;
    const start = nowSeconds() + startInDays * DAY;
    Object.assign(s, { status: "active", paid_count: s.paid_count + 1, current_start: start, current_end: start + 30 * DAY });
    const { amount } = plans.get(s.plan_id)!.item;
    const payment = { id: id("pay"), order_id: id("order"), invoice_id: id("inv"), amount, currency: "INR", status: "captured", created_at: nowSeconds() };
    invoices.push({
      id: payment.invoice_id, subscription_id: s.id, payment_id: payment.id, order_id: payment.order_id,
      amount, amount_paid: amount, currency: "INR", status: "paid", paid_at: payment.created_at,
    });
    return payment;
  }

  /** A renewal fails. Razorpay has already moved the dates to the new, unpaid cycle. */
  function failRenewal(subscriptionId: string, status: "pending" | "halted" = "pending") {
    const s = subscriptions.get(subscriptionId)!;
    if (s.status === "active") Object.assign(s, { current_start: s.current_end, current_end: s.current_end! + 30 * DAY });
    s.status = status;
    return {
      id: id("pay"), order_id: id("order"), invoice_id: id("inv"), amount: plans.get(s.plan_id)!.item.amount, currency: "INR",
      status: "failed", error_description: "Your card has insufficient funds", created_at: nowSeconds(),
      card: { last4: "1111", name: "Card Holder" },
    };
  }

  /** An event as Razorpay sends it: raw text and its headers. */
  function event(name: string, subscriptionId: string, payment?: object, secret = razorpayTestConfig.webhookSecret) {
    const body = JSON.stringify({
      entity: "event", event: `subscription.${name}`, contains: ["subscription"], created_at: nowSeconds(),
      payload: { subscription: { entity: { ...subscriptions.get(subscriptionId), id: subscriptionId } }, ...(payment && { payment: { entity: payment } }) },
    });
    return {
      body,
      headers: { "content-type": "application/json", "x-razorpay-signature": hmac(secret, body), "x-razorpay-event-id": id("evt") },
    };
  }

  /** What the checkout window hands to the browser. */
  const checkoutResult = (subscriptionId: string, paymentId: string) => ({
    subscriptionId,
    paymentId,
    signature: hmac(razorpayTestConfig.keySecret, `${paymentId}|${subscriptionId}`),
  });

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    plans, subscriptions, calls, state, charge, failRenewal, event, checkoutResult,
    close: () => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
  };
}
