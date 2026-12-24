import { and, eq, lt, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { webhookEvents } from "../db/schema.ts";

type WebhookEvent = typeof webhookEvents.$inferSelect;
type NewEvent = Pick<WebhookEvent, "provider" | "providerEventId" | "eventType" | "razorpaySubscriptionId">;

export class WebhookEventRepository {
  constructor(private readonly db: Database) {}

  /** Saves the event, or finds the one that arrived earlier with the same id. */
  async receive(event: NewEvent): Promise<WebhookEvent> {
    const [row] = await this.db
      .insert(webhookEvents)
      .values(event)
      .onConflictDoUpdate({
        target: [webhookEvents.provider, webhookEvents.providerEventId],
        set: { attempts: sql`${webhookEvents.attempts} + 1` },
      })
      .returning();
    return row!;
  }

  async finish(id: string, processingStatus: "processed" | "ignored" | "failed", error: string | null = null): Promise<void> {
    await this.db
      .update(webhookEvents)
      .set({ processingStatus, error: error?.slice(0, 300) ?? null, processedAt: new Date() })
      .where(eq(webhookEvents.id, id));
  }

  /** Failed ones stay, because someone should look at them. */
  async deleteFinishedBefore(date: Date): Promise<number> {
    const finished = sql`${webhookEvents.processingStatus} in ('processed', 'ignored')`;
    return (
      await this.db.delete(webhookEvents).where(and(finished, lt(webhookEvents.receivedAt, date))).returning({ id: webhookEvents.id })
    ).length;
  }
}
