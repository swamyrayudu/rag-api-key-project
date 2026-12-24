import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { plans, razorpayPlans, subscriptions, type Subscription } from "../db/schema.ts";

/** Statuses that can still lead to a charge. Must match the unique index on the table. */
export const OPEN_STATUSES = ["created", "authenticated", "active", "pending", "halted", "paused"] as const;
export const isOpen = (status: Subscription["status"]) => (OPEN_STATUSES as readonly string[]).includes(status);

export type SubscriptionChanges = Partial<
  Pick<Subscription, "status" | "paidCount" | "currentPeriodStart" | "currentPeriodEnd" | "cancelAtPeriodEnd" | "endedAt" | "shortUrl">
>;

export class SubscriptionRepository {
  constructor(
    private readonly db: Database,
    /** Test and live subscriptions live in the same table but never see each other. */
    readonly mode: Subscription["mode"],
  ) {}

  /** Everything that was paid at least once, together with its plan. */
  listPaid(userIds: string[]) {
    return this.db
      .select({ subscription: subscriptions, plan: plans })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(
        and(
          inArray(subscriptions.userId, userIds),
          eq(subscriptions.mode, this.mode),
          isNotNull(subscriptions.currentPeriodEnd),
        ),
      );
  }

  /** The latest one, with the price this customer pays. */
  async findLatest(userId: string) {
    return (
      await this.db
        .select({ subscription: subscriptions, plan: plans, amount: razorpayPlans.amount, currency: razorpayPlans.currency })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .innerJoin(razorpayPlans, eq(razorpayPlans.razorpayPlanId, subscriptions.razorpayPlanId))
        .where(this.of(userId))
        .orderBy(desc(subscriptions.createdAt))
        .limit(1)
    )[0];
  }

  async findOpen(userId: string): Promise<Subscription | undefined> {
    return (await this.listOpen(userId))[0];
  }

  listOpen(userId: string): Promise<Subscription[]> {
    return this.db
      .select()
      .from(subscriptions)
      .where(and(this.of(userId), inArray(subscriptions.status, OPEN_STATUSES)));
  }

  /** Also looks at live subscriptions when this server runs in test mode. */
  async hasOpenLive(userId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, userId), eq(subscriptions.mode, "live"), inArray(subscriptions.status, OPEN_STATUSES)))
      .limit(1);
    return rows.length > 0;
  }

  /** For the daily check: paying customers before unfinished checkouts, then the longest not looked at. */
  listAllOpen(limit: number): Promise<Subscription[]> {
    return this.db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.mode, this.mode), inArray(subscriptions.status, OPEN_STATUSES)))
      .orderBy(sql`${subscriptions.status} = 'created'`, subscriptions.updatedAt)
      .limit(limit);
  }

  async findById(id: string): Promise<Subscription | undefined> {
    return (await this.db.select().from(subscriptions).where(and(eq(subscriptions.id, id), eq(subscriptions.mode, this.mode))))[0];
  }

  async findByRazorpayId(razorpayId: string, lock = false): Promise<Subscription | undefined> {
    const query = this.db.select().from(subscriptions).where(eq(subscriptions.razorpaySubscriptionId, razorpayId));
    return (await (lock ? query.for("update") : query))[0];
  }

  /** Returns undefined when the user already has an open subscription. */
  async create(data: Omit<typeof subscriptions.$inferInsert, "id" | "mode">): Promise<Subscription | undefined> {
    return (await this.db.insert(subscriptions).values({ ...data, mode: this.mode }).onConflictDoNothing().returning())[0];
  }

  async update(id: string, changes: SubscriptionChanges): Promise<Subscription> {
    return (
      await this.db.update(subscriptions).set({ ...changes, updatedAt: new Date() }).where(eq(subscriptions.id, id)).returning()
    )[0]!;
  }

  private of(userId: string) {
    return and(eq(subscriptions.userId, userId), eq(subscriptions.mode, this.mode));
  }
}
