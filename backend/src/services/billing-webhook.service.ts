import { createHash } from "node:crypto";
import { z } from "zod";
import type { WebhookEventRepository } from "../repositories/webhook-event.repository.ts";
import { AppError, badRequest } from "../utils/errors.ts";
import type { Logger } from "../utils/logger.ts";
import type { BillingService } from "./billing.service.ts";
import type { RazorpayClient, RemotePayment } from "./razorpay.service.ts";

const HANDLED = new Set(
  ["authenticated", "activated", "charged", "pending", "halted", "cancelled", "paused", "resumed", "completed"].map(
    (name) => `subscription.${name}`,
  ),
);

/** Only what is used. Card details that Razorpay may send along are never read. */
const eventSchema = z.object({
  event: z.string().max(60),
  payload: z.object({
    subscription: z.object({ entity: z.object({ id: z.string().max(40) }) }).optional(),
    payment: z
      .object({
        entity: z.object({
          id: z.string().max(40),
          order_id: z.string().nullish(),
          invoice_id: z.string().nullish(),
          amount: z.number().int(),
          currency: z.string().length(3),
          status: z.string(),
          error_description: z.string().nullish(),
          created_at: z.number(),
        }),
      })
      .optional(),
  }),
});
type Entity = NonNullable<z.infer<typeof eventSchema>["payload"]["payment"]>["entity"];

export class BillingWebhookService {
  constructor(
    private readonly razorpay: RazorpayClient | null,
    private readonly events: WebhookEventRepository,
    private readonly billing: BillingService,
    private readonly logger: Logger,
  ) {}

  /** Throwing makes Razorpay send the event again later, for up to a day. */
  async handle(rawBody: Buffer, signature: string, eventId: string | undefined): Promise<"processed" | "ignored" | "duplicate"> {
    if (!this.razorpay) throw new AppError(503, "PAYMENTS_OFF", "Payments are not set up on this site yet.");
    if (!this.razorpay.isWebhookSignature(rawBody, signature)) {
      this.logger.warn("Webhook with a wrong signature");
      throw badRequest("Wrong signature.");
    }
    const { event, payload } = readEvent(rawBody);
    const subscriptionId = payload.subscription?.entity.id;
    const saved = await this.events.receive({
      provider: "razorpay",
      // Always sent by Razorpay. Without it, the same content counts as the same event.
      providerEventId: eventId?.slice(0, 100) || createHash("sha256").update(rawBody).digest("hex"),
      eventType: event,
      razorpaySubscriptionId: subscriptionId ?? null,
    });
    if (saved.processingStatus === "processed" || saved.processingStatus === "ignored") return "duplicate";
    if (!HANDLED.has(event) || !subscriptionId) {
      await this.events.finish(saved.id, "ignored");
      return "ignored";
    }
    try {
      const subscription = await this.billing.sync(subscriptionId, payload.payment && toPayment(payload.payment.entity));
      const result = subscription ? "processed" : "ignored"; // subscriptions of another site on the same Razorpay account
      await this.events.finish(saved.id, result);
      return result;
    } catch (err) {
      const reason = err instanceof Error && err.cause instanceof Error ? err.cause.message : "Internal error, see the server log";
      await this.events.finish(saved.id, "failed", reason).catch(() => undefined);
      throw err;
    }
  }
}

function readEvent(rawBody: Buffer) {
  try {
    return eventSchema.parse(JSON.parse(rawBody.toString("utf8")));
  } catch {
    throw badRequest("Unknown event format.");
  }
}

const toPayment = (p: Entity): RemotePayment => ({
  id: p.id,
  orderId: p.order_id ?? null,
  invoiceId: p.invoice_id ?? null,
  amount: p.amount,
  currency: p.currency,
  status: p.status,
  failureReason: p.error_description ?? null,
  paidAt: p.status === "captured" ? new Date(p.created_at * 1000) : null,
});
