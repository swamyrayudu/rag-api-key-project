import type { Plan, Subscription } from "../db/schema.ts";
import type { PlanRepository } from "../repositories/plan.repository.ts";
import type { SubscriptionRepository } from "../repositories/subscription.repository.ts";

export const FREE_PLAN = "free";
const DAY_MS = 24 * 60 * 60 * 1000;

export interface Entitlement {
  plan: Plan;
  /** When a paid plan stops, unless it is paid again. Empty for Free. */
  until: Date | null;
}

type PaidPeriod = Pick<Subscription, "status" | "currentPeriodEnd" | "cancelAtPeriodEnd" | "endedAt">;

/**
 * How long a subscription gives access. Calculated from the time that was paid for, never stored as
 * "is Pro", so a message from Razorpay that never arrives cannot leave a paid plan switched on.
 */
export function paidUntil(subscription: PaidPeriod, graceDays: number): Date | null {
  const { status, currentPeriodEnd: end, cancelAtPeriodEnd, endedAt } = subscription;
  if (!end) return null;
  const withGrace = new Date(end.getTime() + graceDays * DAY_MS);
  switch (status) {
    case "active":
      return cancelAtPeriodEnd ? end : withGrace;
    case "pending": // the renewal failed and Razorpay is still trying
      return withGrace;
    case "halted":
    case "paused":
    case "completed":
      return end;
    case "cancelled":
      // Whoever cancels keeps what is paid. Only a subscription that was ended at once stops earlier.
      return !cancelAtPeriodEnd && endedAt && endedAt < end ? endedAt : end;
    case "created":
    case "authenticated":
    case "expired":
      return null;
  }
}

export class EntitlementService {
  constructor(
    private readonly plans: PlanRepository,
    private readonly subscriptions: SubscriptionRepository,
  ) {}

  /** The plan whose limits and features apply to this user right now. */
  async resolve(userId: string, now = new Date()): Promise<Entitlement> {
    return (await this.resolveMany([userId], now)).get(userId)!;
  }

  async resolveMany(userIds: string[], now = new Date()): Promise<Map<string, Entitlement>> {
    const [free, paid] = await Promise.all([this.plans.findBySlug(FREE_PLAN), this.subscriptions.listPaid(userIds)]);
    if (!free) throw new Error('The plan "free" is missing. Run the database migrations.');
    const result = new Map<string, Entitlement>(userIds.map((id) => [id, { plan: free, until: null }]));
    for (const { subscription, plan } of paid) {
      const until = paidUntil(subscription, plan.features.graceDays);
      const best = result.get(subscription.userId)?.until;
      if (until && until > now && (!best || until > best)) result.set(subscription.userId, { plan, until });
    }
    return result;
  }
}
