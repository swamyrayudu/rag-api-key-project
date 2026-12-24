import type { Database } from "../db/client.ts";
import type { Payment, Plan, Subscription } from "../db/schema.ts";
import { PaymentRepository } from "../repositories/payment.repository.ts";
import type { PlanRepository } from "../repositories/plan.repository.ts";
import { isOpen, SubscriptionRepository, type SubscriptionChanges } from "../repositories/subscription.repository.ts";
import type { VerifyCheckoutInput } from "../schemas/billing.schemas.ts";
import { AppError, badRequest, conflict, notFound } from "../utils/errors.ts";
import type { Logger } from "../utils/logger.ts";
import type { PublicUser } from "./auth.service.ts";
import type { EntitlementService } from "./entitlement.service.ts";
import { limitsOf } from "./quota.service.ts";
import type { RazorpayClient, RemotePayment, RemoteSubscription } from "./razorpay.service.ts";

const PAID_PLAN = "pro";
/** Razorpay does not accept less than one rupee. */
export const MIN_PRICE = 100;
/** The daily job may run for 5 minutes. What is left waits for the next day. */
const SYNC_ALL_MS = 200_000;

export const publicPlan = (p: Plan) => ({
  slug: p.slug,
  name: p.name,
  price: p.price,
  currency: p.currency,
  billingInterval: p.billingInterval,
  limits: limitsOf(p),
  features: p.features,
});

const publicPayment = (p: Payment) => ({
  id: p.id,
  paymentId: p.razorpayPaymentId,
  invoiceId: p.razorpayInvoiceId,
  amount: p.amount,
  currency: p.currency,
  status: p.status,
  failureReason: p.failureReason,
  date: p.paidAt ?? p.createdAt,
});

/**
 * Keeps our copy of a subscription equal to Razorpay's. Browser and webhooks only say "look again":
 * what counts is the state that this server then fetches from Razorpay itself.
 */
export class BillingService {
  constructor(
    private readonly db: Database,
    private readonly razorpay: RazorpayClient | null,
    private readonly plans: PlanRepository,
    private readonly subscriptions: SubscriptionRepository,
    private readonly payments: PaymentRepository,
    private readonly entitlements: EntitlementService,
    private readonly logger: Logger,
  ) {}

  /** Plans that can be shown to everyone. */
  async listPlans() {
    return (await this.plans.list()).filter((p) => p.isActive).map(publicPlan);
  }

  async overview(userId: string) {
    const [{ plan, until }, latest, payments, plans] = await Promise.all([
      this.entitlements.resolve(userId),
      this.subscriptions.findLatest(userId),
      this.payments.listByUser(userId),
      this.listPlans(),
    ]);
    // An unfinished checkout is not a subscription yet.
    const shown = latest && latest.subscription.status !== "created" && latest.subscription.status !== "expired" ? latest : null;
    const failed = payments[0]?.status === "failed" ? payments[0].failureReason : null;
    return {
      plan: publicPlan(plan),
      until,
      subscription: shown && {
        status: shown.subscription.status,
        planName: shown.plan.name,
        amount: shown.amount,
        currency: shown.currency,
        currentPeriodEnd: shown.subscription.currentPeriodEnd,
        nextBillingAt:
          shown.subscription.status === "active" && !shown.subscription.cancelAtPeriodEnd
            ? shown.subscription.currentPeriodEnd
            : null,
        cancelAtPeriodEnd: shown.subscription.cancelAtPeriodEnd,
        isOpen: isOpen(shown.subscription.status),
        paymentProblem: ["pending", "halted"].includes(shown.subscription.status)
          ? { reason: failed, payUrl: shown.subscription.shortUrl }
          : null,
      },
      payments: payments.map(publicPayment),
      plans,
      canBuy: this.razorpay !== null && plans.some((p) => p.slug === PAID_PLAN && p.price !== null),
      testMode: this.razorpay?.config.mode === "test",
    };
  }

  /** Prepares a subscription for Razorpay Checkout. Price and plan come from our database, never from the browser. */
  async checkout(user: PublicUser) {
    const razorpay = this.requireRazorpay();
    const plan = await this.plans.findBySlug(PAID_PLAN);
    if (!plan?.isActive || plan.price === null) throw conflict("This plan cannot be bought at the moment.");
    const price = { planId: plan.id, mode: razorpay.config.mode, amount: plan.price, currency: plan.currency, billingInterval: plan.billingInterval };
    const { razorpayPlanId } =
      (await this.plans.findRazorpayPlan(price)) ??
      (await this.plans.saveRazorpayPlan({ ...price, razorpayPlanId: await razorpay.createPlan({ ...price, name: plan.name }) }));

    let subscription = await this.reusable(user.id, razorpayPlanId);
    if (!subscription) {
      const remote = await razorpay.createSubscription(razorpayPlanId, { userId: user.id });
      subscription = await this.subscriptions.create({
        userId: user.id,
        planId: plan.id,
        razorpayPlanId,
        razorpaySubscriptionId: remote.id,
        status: remote.status,
        shortUrl: remote.shortUrl,
      });
      if (!subscription) {
        // A second click was faster. Use that one, so that nobody can pay twice.
        await razorpay.cancelSubscription(remote.id, false).catch((err: unknown) => {
          this.logger.warn({ err, razorpaySubscriptionId: remote.id }, "An unused subscription was left at Razorpay");
        });
        subscription = await this.reusable(user.id, razorpayPlanId);
        if (!subscription) throw conflict("Please try again.");
      }
    }
    return {
      keyId: razorpay.config.keyId, // public by design, unlike the key secret
      subscriptionId: subscription.razorpaySubscriptionId,
      planName: plan.name,
      amount: plan.price,
      currency: plan.currency,
      customer: { name: user.name, email: user.email },
    };
  }

  /** After the checkout window. The signature proves an authorised payment; Razorpay then says what that is worth. */
  async verify(userId: string, input: VerifyCheckoutInput) {
    const razorpay = this.requireRazorpay();
    const subscription = await this.subscriptions.findByRazorpayId(input.subscriptionId);
    if (subscription?.userId !== userId) throw notFound("Subscription");
    if (!razorpay.isCheckoutSignature(input.paymentId, subscription.razorpaySubscriptionId, input.signature)) {
      this.logger.warn({ userId }, "Checkout with a wrong signature");
      throw badRequest("The payment could not be verified.");
    }
    await this.sync(subscription.razorpaySubscriptionId);
    return this.overview(userId);
  }

  async refresh(userId: string) {
    const open = await this.subscriptions.findOpen(userId);
    if (open && this.razorpay) await this.sync(open.razorpaySubscriptionId);
    return this.overview(userId);
  }

  /** The customer keeps what is already paid for. */
  async cancel(userId: string) {
    const open = await this.subscriptions.findOpen(userId);
    const current = open && (await this.sync(open.razorpaySubscriptionId));
    if (!current || !isOpen(current.status)) throw notFound("Active subscription");
    if (!current.cancelAtPeriodEnd) await this.end(current, true);
    return this.overview(userId);
  }

  /** For admins. "atOnce" also ends the time that is already paid for. */
  async cancelById(id: string, atOnce: boolean) {
    const subscription = await this.refreshById(id); // our copy may be old, and a paid month must not get lost
    if (!isOpen(subscription.status)) throw conflict("This subscription has already ended.");
    if (atOnce) return this.endNow(subscription, false);
    return this.end(subscription, true);
  }

  async refreshById(id: string) {
    return (await this.sync((await this.requireById(id)).razorpaySubscriptionId))!;
  }

  /** Before an account is deleted. Fails when Razorpay cannot be told, because then charges would go on. */
  async endAll(userId: string) {
    if (this.subscriptions.mode === "test" && (await this.subscriptions.hasOpenLive(userId))) {
      // A test server on the real database. It has no key to stop the real charges.
      throw conflict("Your account has a live subscription that this test server cannot cancel, so it was not deleted.");
    }
    for (const subscription of await this.subscriptions.listOpen(userId)) {
      try {
        const current = (await this.sync(subscription.razorpaySubscriptionId))!;
        if (isOpen(current.status)) await this.endNow(current, true);
      } catch (err) {
        this.logger.error({ err, userId }, "Account not deleted, because the subscription could not be cancelled");
        throw new AppError(
          502,
          "PAYMENT_PROVIDER_ERROR",
          "Your subscription could not be cancelled, so your account was not deleted. Please try again in a few minutes.",
        );
      }
    }
  }

  /** Finds changes whose webhook never arrived. Returns how many could not be checked. */
  async syncAll(limit: number): Promise<{ checked: number; failed: number }> {
    if (!this.razorpay) return { checked: 0, failed: 0 };
    const open = await this.subscriptions.listAllOpen(limit);
    let failed = 0;
    const waiting = [...open];
    const stopAt = Date.now() + SYNC_ALL_MS;
    let checked = 0;
    const work = async () => {
      while (waiting.length > 0 && Date.now() < stopAt) {
        const next = waiting.shift()!;
        checked++;
        try {
          await this.sync(next.razorpaySubscriptionId);
        } catch (err) {
          failed++;
          this.logger.error({ err, subscriptionId: next.id }, "Could not compare a subscription with Razorpay");
          await this.subscriptions.update(next.id, {}); // to the end of the queue, so it does not block others
        }
      }
    };
    await Promise.all([work(), work(), work()]);
    return { checked, failed };
  }

  /** Copies the current state from Razorpay. Returns undefined for a subscription that is not ours. */
  async sync(razorpayId: string, payment?: RemotePayment): Promise<Subscription | undefined> {
    const razorpay = this.requireRazorpay();
    const known = await this.subscriptions.findByRazorpayId(razorpayId);
    if (known?.mode !== razorpay.config.mode) return undefined;
    const [remote, payments] = await Promise.all([
      razorpay.fetchSubscription(razorpayId),
      payment ? [payment] : razorpay.listPaidInvoices(razorpayId),
    ]);
    return this.apply(remote, payments);
  }

  /** Subscription and payments change together or not at all. */
  private apply(remote: RemoteSubscription, payments: RemotePayment[], extra: SubscriptionChanges = {}) {
    return this.db.transaction(async (tx) => {
      const subscriptions = new SubscriptionRepository(tx, this.subscriptions.mode);
      const paymentRows = new PaymentRepository(tx);
      const row = await subscriptions.findByRazorpayId(remote.id, true); // others wait here
      if (!row) return undefined;
      for (const payment of payments) await paymentRows.save(row, payment);
      const updated = await subscriptions.update(row.id, { ...changesFrom(row, remote), ...extra });
      if (updated.status !== row.status) {
        this.logger.info({ subscriptionId: row.id, from: row.status, to: updated.status }, "Subscription changed");
      }
      return updated;
    });
  }

  /** At the end of the paid period where Razorpay supports that, otherwise now. */
  private async end(subscription: Subscription, keepPaidTime: boolean) {
    if (subscription.status !== "active") return this.endNow(subscription, keepPaidTime);
    const remote = await this.requireRazorpay().cancelSubscription(subscription.razorpaySubscriptionId, true);
    return (await this.apply(remote, [], { cancelAtPeriodEnd: true }))!;
  }

  private async endNow(subscription: Subscription, keepPaidTime: boolean) {
    const remote = await this.requireRazorpay().cancelSubscription(subscription.razorpaySubscriptionId, false);
    return (await this.apply(remote, [], { cancelAtPeriodEnd: keepPaidTime }))!;
  }

  /** An unfinished checkout at the same price is used again. Anything else that is open must be dealt with first. */
  private async reusable(userId: string, razorpayPlanId: string): Promise<Subscription | undefined> {
    const open = await this.subscriptions.findOpen(userId);
    const current = open && (await this.sync(open.razorpaySubscriptionId));
    if (!current || !isOpen(current.status)) return undefined;
    if (current.status === "created" && current.razorpayPlanId === razorpayPlanId) return current;
    if (current.status === "created" || current.status === "halted") {
      await this.endNow(current, true);
      return undefined;
    }
    throw conflict(
      current.cancelAtPeriodEnd
        ? "Your subscription is cancelled but still runs. You can subscribe again when it has ended."
        : "You already have a subscription.",
    );
  }

  private async requireById(id: string) {
    const subscription = await this.subscriptions.findById(id);
    if (!subscription) throw notFound("Subscription");
    return subscription;
  }

  private requireRazorpay(): RazorpayClient {
    if (!this.razorpay) throw new AppError(503, "PAYMENTS_OFF", "Payments are not set up on this site yet.");
    return this.razorpay;
  }
}

/** Messages can be late or in the wrong order, so not every state may replace every other. */
export function changesFrom(row: Subscription, remote: RemoteSubscription): SubscriptionChanges {
  if (!isOpen(row.status)) return {}; // ended is ended
  const isBeginning = (status: Subscription["status"]) => status === "created" || status === "authenticated";
  if (isBeginning(remote.status) && !isBeginning(row.status)) return {}; // older than what we know
  if (remote.status === "created" && row.status === "authenticated") return {};
  const changes: SubscriptionChanges = { status: remote.status, endedAt: remote.endedAt, shortUrl: remote.shortUrl };
  // Only a cycle that was paid extends the access. Razorpay moves the dates on even when a renewal fails.
  const { currentStart, currentEnd, paidCount } = remote;
  // "cancelled" counts too: the last payment may have arrived just before it.
  const isPaid = ["active", "completed", "cancelled"].includes(remote.status) && paidCount > row.paidCount;
  if (isPaid && currentEnd && (!row.currentPeriodEnd || currentEnd > row.currentPeriodEnd)) {
    Object.assign(changes, { paidCount, currentPeriodStart: currentStart, currentPeriodEnd: currentEnd });
  }
  return changes;
}
