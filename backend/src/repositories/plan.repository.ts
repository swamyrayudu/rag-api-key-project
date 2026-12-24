import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { plans, razorpayPlans, type Plan } from "../db/schema.ts";

type RazorpayPlan = typeof razorpayPlans.$inferSelect;
type Price = Pick<RazorpayPlan, "planId" | "mode" | "amount" | "currency" | "billingInterval">;

export class PlanRepository {
  constructor(private readonly db: Database) {}

  list(): Promise<Plan[]> {
    return this.db.select().from(plans).orderBy(asc(plans.requestsPerMonth));
  }

  async findBySlug(slug: string): Promise<Plan | undefined> {
    return (await this.db.select().from(plans).where(eq(plans.slug, slug)))[0];
  }

  async update(id: string, changes: Partial<Omit<Plan, "id" | "slug" | "createdAt">>): Promise<Plan | undefined> {
    return (await this.db.update(plans).set({ ...changes, updatedAt: new Date() }).where(eq(plans.id, id)).returning())[0];
  }

  async findRazorpayPlan(price: Price): Promise<RazorpayPlan | undefined> {
    return (
      await this.db
        .select()
        .from(razorpayPlans)
        .where(
          and(
            eq(razorpayPlans.planId, price.planId),
            eq(razorpayPlans.mode, price.mode),
            eq(razorpayPlans.amount, price.amount),
            eq(razorpayPlans.currency, price.currency),
            eq(razorpayPlans.billingInterval, price.billingInterval),
          ),
        )
    )[0];
  }

  /** If two requests create the same plan at once, both use the one that was saved first. */
  async saveRazorpayPlan(plan: Price & { razorpayPlanId: string }): Promise<RazorpayPlan> {
    const [saved] = await this.db.insert(razorpayPlans).values(plan).onConflictDoNothing().returning();
    return saved ?? (await this.findRazorpayPlan(plan))!;
  }
}
