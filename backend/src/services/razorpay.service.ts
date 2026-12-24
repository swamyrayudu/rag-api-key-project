import { createHmac, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";
import type { RazorpayConfig } from "../config/razorpay.ts";
import type { Subscription } from "../db/schema.ts";
import { AppError } from "../utils/errors.ts";

/** A subscription as Razorpay sees it right now. */
export interface RemoteSubscription {
  id: string;
  status: Subscription["status"];
  /** How many billing cycles were really paid. */
  paidCount: number;
  currentStart: Date | null;
  currentEnd: Date | null;
  endedAt: Date | null;
  shortUrl: string | null;
}

export interface RemotePayment {
  id: string;
  orderId: string | null;
  invoiceId: string | null;
  amount: number;
  currency: string;
  status: string;
  failureReason: string | null;
  paidAt: Date | null;
}

export class RazorpayError extends AppError {
  constructor(operation: string, reason: string) {
    // Only this text goes to the log. The SDK's own errors can contain the request, and with it the secret.
    super(502, "PAYMENT_PROVIDER_ERROR", "Razorpay could not be reached or refused the request. Please try again.", undefined, {
      cause: new Error(`Razorpay ${operation} failed: ${reason}`),
    });
  }
}

/** Razorpay waits 5 seconds for our answer to a webhook, so we cannot wait longer for theirs. */
const TIMEOUT_MS = 4000;
/** Razorpay wants a number of cycles. 10 years of months stands for "until cancelled". */
const TOTAL_CYCLES = 120;

const STATUSES: readonly string[] = [
  "created", "authenticated", "active", "pending", "halted", "paused", "cancelled", "completed", "expired",
] satisfies Subscription["status"][];

export class RazorpayClient {
  private readonly sdk: Razorpay;

  /** "baseUrl" is for tests only. */
  constructor(
    readonly config: RazorpayConfig,
    baseUrl?: string,
  ) {
    this.sdk = new Razorpay({ key_id: config.keyId, key_secret: config.keySecret });
    // The SDK has no option for these and would wait forever.
    const { defaults } = (this.sdk as unknown as { api: { rq: { defaults: { timeout: number; baseURL: string } } } }).api.rq;
    defaults.timeout = TIMEOUT_MS;
    if (baseUrl) defaults.baseURL = baseUrl;
  }

  async createPlan({ name, amount, currency }: { name: string; amount: number; currency: string }): Promise<string> {
    const plan = await this.call("createPlan", () =>
      this.sdk.plans.create({ period: "monthly", interval: 1, item: { name, amount, currency } }),
    );
    return plan.id;
  }

  async createSubscription(planId: string, notes: Record<string, string>): Promise<RemoteSubscription> {
    return toSubscription(
      await this.call("createSubscription", () =>
        this.sdk.subscriptions.create({ plan_id: planId, total_count: TOTAL_CYCLES, customer_notify: 1, notes }),
      ),
    );
  }

  async fetchSubscription(id: string): Promise<RemoteSubscription> {
    return toSubscription(await this.call("fetchSubscription", () => this.sdk.subscriptions.fetch(id)));
  }

  async cancelSubscription(id: string, atPeriodEnd: boolean): Promise<RemoteSubscription> {
    return toSubscription(await this.call("cancelSubscription", () => this.sdk.subscriptions.cancel(id, atPeriodEnd)));
  }

  /** Every successful charge has an invoice. */
  async listPaidInvoices(subscriptionId: string): Promise<RemotePayment[]> {
    const { items } = await this.call("listInvoices", () =>
      // The SDK's types do not know this filter.
      this.sdk.invoices.all({ subscription_id: subscriptionId, count: 100 } as Parameters<Razorpay["invoices"]["all"]>[0]),
    );
    return items.flatMap((invoice) => {
      if (!invoice.payment_id || invoice.status !== "paid") return [];
      return [
        {
          id: invoice.payment_id,
          orderId: invoice.order_id ?? null,
          invoiceId: invoice.id,
          amount: Number(invoice.amount_paid ?? invoice.amount),
          currency: invoice.currency ?? "INR",
          status: "captured",
          failureReason: null,
          paidAt: toDate(invoice.paid_at),
        },
      ];
    });
  }

  /** Proves that Razorpay Checkout authorised a payment for this subscription. */
  isCheckoutSignature(paymentId: string, subscriptionId: string, signature: string): boolean {
    return isSignature(`${paymentId}|${subscriptionId}`, this.config.keySecret, signature);
  }

  isWebhookSignature(rawBody: Buffer, signature: string): boolean {
    return isSignature(rawBody, this.config.webhookSecret, signature);
  }

  private async call<T>(operation: string, request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (err) {
      const { statusCode, error } = (err ?? {}) as { statusCode?: number; error?: { description?: string } };
      throw new RazorpayError(operation, statusCode ? `${statusCode} ${error?.description ?? ""}` : "no answer");
    }
  }
}

function isSignature(content: string | Buffer, secret: string, signature: string): boolean {
  const expected = Buffer.from(createHmac("sha256", secret).update(content).digest("hex"));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

const toDate = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null);

function toSubscription(s: {
  id: string;
  status: string;
  paid_count: number;
  current_start?: number | null;
  current_end?: number | null;
  ended_at?: number | null;
  short_url?: string;
}): RemoteSubscription {
  if (!STATUSES.includes(s.status)) throw new RazorpayError("readSubscription", `unknown status "${s.status}"`);
  return {
    id: s.id,
    status: s.status as Subscription["status"],
    paidCount: Number(s.paid_count ?? 0),
    currentStart: toDate(s.current_start),
    currentEnd: toDate(s.current_end),
    endedAt: toDate(s.ended_at),
    shortUrl: s.short_url ?? null,
  };
}
