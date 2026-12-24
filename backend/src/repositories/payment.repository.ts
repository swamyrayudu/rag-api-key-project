import { desc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { payments, type Payment, type Subscription } from "../db/schema.ts";
import type { RemotePayment } from "../services/razorpay.service.ts";

export class PaymentRepository {
  constructor(private readonly db: Database) {}

  listByUser(userId: string, limit = 24): Promise<Payment[]> {
    return this.db.select().from(payments).where(eq(payments.userId, userId)).orderBy(desc(payments.createdAt)).limit(limit);
  }

  /** News about the same payment updates its row. An old message cannot turn a paid one back into a failed one. */
  async save({ id: subscriptionId, userId }: Pick<Subscription, "id" | "userId">, p: RemotePayment): Promise<void> {
    await this.db
      .insert(payments)
      .values({
        userId,
        subscriptionId,
        razorpayPaymentId: p.id,
        razorpayOrderId: p.orderId,
        razorpayInvoiceId: p.invoiceId,
        amount: p.amount,
        currency: p.currency,
        status: p.status.slice(0, 20),
        failureReason: p.failureReason?.slice(0, 300),
        paidAt: p.paidAt,
      })
      .onConflictDoUpdate({
        target: payments.razorpayPaymentId,
        set: {
          status: sql`excluded.status`,
          failureReason: sql`excluded.failure_reason`,
          paidAt: sql`coalesce(${payments.paidAt}, excluded.paid_at)`,
          razorpayOrderId: sql`coalesce(${payments.razorpayOrderId}, excluded.razorpay_order_id)`,
          razorpayInvoiceId: sql`coalesce(${payments.razorpayInvoiceId}, excluded.razorpay_invoice_id)`,
        },
        setWhere: sql`${payments.status} not in ('captured', 'refunded') or excluded.status in ('captured', 'refunded') and ${payments.status} <> 'refunded'`,
      });
  }
}
