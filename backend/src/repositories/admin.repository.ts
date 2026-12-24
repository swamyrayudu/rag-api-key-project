import { and, count, desc, eq, gte, ilike, inArray, ne, or, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { apiKeys, apiUsage, payments, plans, razorpayPlans, subscriptions, users, webhookEvents, type Subscription } from "../db/schema.ts";

export interface Page {
  limit: number;
  offset: number;
}

/** Questions about all accounts at once. Only used behind requireAdmin. */
export class AdminRepository {
  constructor(private readonly db: Database) {}

  async totals(today: Date, month: Date, mode: Subscription["mode"]) {
    const one = async <T>(query: Promise<T[]>) => (await query)[0]!;
    const [people, keys, usage, subs, failedPayments, failedWebhooks] = await Promise.all([
      one(
        this.db
          .select({ total: count(), suspended: sql<number>`(count(*) filter (where ${users.status} = 'suspended'))::int` })
          .from(users),
      ),
      one(this.db.select({ n: count() }).from(apiKeys).where(ne(apiKeys.status, "revoked"))),
      one(
        this.db
          .select({
            month: count(),
            today: sql<number>`(count(*) filter (where ${apiUsage.createdAt} >= ${today.toISOString()}::timestamptz))::int`,
          })
          .from(apiUsage)
          .where(gte(apiUsage.createdAt, month)),
      ),
      one(
        this.db
          .select({
            active: sql<number>`(count(*) filter (where ${subscriptions.status} = 'active'))::int`,
            withProblem: sql<number>`(count(*) filter (where ${subscriptions.status} in ('pending', 'halted')))::int`,
          })
          .from(subscriptions)
          .where(eq(subscriptions.mode, mode)),
      ),
      one(this.db.select({ n: count() }).from(payments).where(and(eq(payments.status, "failed"), gte(payments.createdAt, month)))),
      one(this.db.select({ n: count() }).from(webhookEvents).where(eq(webhookEvents.processingStatus, "failed"))),
    ]);
    return {
      users: people,
      apiKeys: keys.n,
      requests: usage,
      subscriptions: subs,
      failedPaymentsThisMonth: failedPayments.n,
      failedWebhooks: failedWebhooks.n,
    };
  }

  async listUsers(search: string | undefined, month: Date, { limit, offset }: Page) {
    const pattern = search && `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    const found = await this.db
      .select({ id: users.id, name: users.name, email: users.email, role: users.role, status: users.status, createdAt: users.createdAt })
      .from(users)
      .where(pattern ? or(ilike(users.email, pattern), ilike(users.name, pattern)) : undefined)
      .orderBy(desc(users.createdAt), users.id)
      .limit(limit)
      .offset(offset);
    if (found.length === 0) return [];
    const ids = found.map((u) => u.id);
    const [keys, requests] = await Promise.all([
      this.db
        .select({ userId: apiKeys.userId, n: count() })
        .from(apiKeys)
        .where(and(inArray(apiKeys.userId, ids), ne(apiKeys.status, "revoked")))
        .groupBy(apiKeys.userId),
      this.db
        .select({ userId: apiUsage.userId, n: count() })
        .from(apiUsage)
        .where(and(inArray(apiUsage.userId, ids), eq(apiUsage.counted, true), gte(apiUsage.createdAt, month)))
        .groupBy(apiUsage.userId),
    ]);
    const lookUp = (rows: { userId: string; n: number }[], id: string) => rows.find((r) => r.userId === id)?.n ?? 0;
    return found.map((u) => ({ ...u, apiKeyCount: lookUp(keys, u.id), requestsThisMonth: lookUp(requests, u.id) }));
  }

  listSubscriptions(filter: { status?: Subscription["status"]; userId?: string }, { limit, offset }: Page) {
    return this.db
      .select({
        id: subscriptions.id,
        userId: subscriptions.userId,
        email: users.email,
        planName: plans.name,
        mode: subscriptions.mode,
        status: subscriptions.status,
        amount: razorpayPlans.amount,
        currency: razorpayPlans.currency,
        currentPeriodEnd: subscriptions.currentPeriodEnd,
        cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
        razorpaySubscriptionId: subscriptions.razorpaySubscriptionId,
        createdAt: subscriptions.createdAt,
      })
      .from(subscriptions)
      .innerJoin(users, eq(users.id, subscriptions.userId))
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .innerJoin(razorpayPlans, eq(razorpayPlans.razorpayPlanId, subscriptions.razorpayPlanId))
      .where(
        and(
          filter.status && eq(subscriptions.status, filter.status),
          filter.userId ? eq(subscriptions.userId, filter.userId) : undefined,
        ),
      )
      .orderBy(desc(subscriptions.createdAt), subscriptions.id)
      .limit(limit)
      .offset(offset);
  }

  listPayments(status: string | undefined, { limit, offset }: Page) {
    return this.db
      .select({
        id: payments.id,
        userId: payments.userId,
        /** Empty when the account was deleted. */
        email: users.email,
        mode: subscriptions.mode,
        razorpayPaymentId: payments.razorpayPaymentId,
        razorpayInvoiceId: payments.razorpayInvoiceId,
        amount: payments.amount,
        currency: payments.currency,
        status: payments.status,
        failureReason: payments.failureReason,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .leftJoin(users, eq(users.id, payments.userId))
      .leftJoin(subscriptions, eq(subscriptions.id, payments.subscriptionId))
      .where(status ? eq(payments.status, status) : undefined)
      .orderBy(desc(payments.createdAt), payments.id)
      .limit(limit)
      .offset(offset);
  }

  listWebhookEvents(status: "processed" | "ignored" | "failed" | "received" | undefined, { limit, offset }: Page) {
    return this.db
      .select({
        id: webhookEvents.id,
        eventType: webhookEvents.eventType,
        providerEventId: webhookEvents.providerEventId,
        razorpaySubscriptionId: webhookEvents.razorpaySubscriptionId,
        processingStatus: webhookEvents.processingStatus,
        attempts: webhookEvents.attempts,
        error: webhookEvents.error,
        receivedAt: webhookEvents.receivedAt,
      })
      .from(webhookEvents)
      .where(status && eq(webhookEvents.processingStatus, status))
      .orderBy(desc(webhookEvents.receivedAt), webhookEvents.id)
      .limit(limit)
      .offset(offset);
  }
}
