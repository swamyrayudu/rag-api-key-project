import { and, count, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { apiKeys, apiUsage, requestLogs } from "../db/schema.ts";
import type { PeriodCounts } from "../services/quota-store.service.ts";

export interface LogFilter {
  since: Date;
  status?: "success" | "failed";
  apiKeyId?: string;
  /** Continue after this entry. */
  after?: string;
  limit: number;
}

/** An unfinished request has no status code, and counts as failed. */
const succeeded = sql`${apiUsage.statusCode} is not null and ${apiUsage.statusCode} < 400`;

export class ApiUsageRepository {
  constructor(private readonly db: Database) {}

  async start(data: Omit<typeof apiUsage.$inferInsert, "id">): Promise<void> {
    await this.db.insert(apiUsage).values(data);
  }

  /** Does nothing when the request was rejected before it counted as usage. */
  async finish(requestId: string, result: { statusCode: number; processingTimeMs: number }): Promise<void> {
    await this.db.update(apiUsage).set(result).where(eq(apiUsage.requestId, requestId));
  }

  /** True only the first time, so a request can be given back once. */
  async uncount(requestId: string): Promise<boolean> {
    const rows = await this.db
      .update(apiUsage)
      .set({ counted: false })
      .where(and(eq(apiUsage.requestId, requestId), eq(apiUsage.counted, true)))
      .returning({ id: apiUsage.id });
    return rows.length > 0;
  }

  /** Counted requests since a moment: "all" for the account, and one number per key that still exists. */
  async countByKey(userId: string, since: Date): Promise<PeriodCounts> {
    const rows = await this.db
      .select({ apiKeyId: apiUsage.apiKeyId, requests: count() })
      .from(apiUsage)
      .where(and(eq(apiUsage.userId, userId), eq(apiUsage.counted, true), gte(apiUsage.createdAt, since)))
      .groupBy(apiUsage.apiKeyId);
    const counts: PeriodCounts = { all: 0 };
    for (const { apiKeyId, requests } of rows) {
      counts.all! += requests;
      if (apiKeyId) counts[apiKeyId] = requests;
    }
    return counts;
  }

  /** One row per day (UTC) that had requests. */
  daily(userId: string, sinceDate: string) {
    return this.db
      .select({
        date: apiUsage.usageDate,
        succeeded: sql<number>`(count(*) filter (where ${succeeded}))::int`,
        failed: sql<number>`(count(*) filter (where not (${succeeded})))::int`,
        /** Of the successful ones. A sum can be combined into weeks and months, an average cannot. */
        totalMs: sql<number>`coalesce(sum(${apiUsage.processingTimeMs}) filter (where ${succeeded}), 0)::float`,
      })
      .from(apiUsage)
      .where(and(eq(apiUsage.userId, userId), gte(apiUsage.usageDate, sinceDate)))
      .groupBy(apiUsage.usageDate)
      .orderBy(apiUsage.usageDate);
  }

  perKey(userId: string, sinceDate: string) {
    return this.db
      .select({ apiKeyId: apiUsage.apiKeyId, name: apiKeys.name, requests: count() })
      .from(apiUsage)
      .leftJoin(apiKeys, eq(apiKeys.id, apiUsage.apiKeyId))
      .where(and(eq(apiUsage.userId, userId), gte(apiUsage.usageDate, sinceDate)))
      .groupBy(apiUsage.apiKeyId, apiKeys.name)
      .orderBy(desc(count()));
  }

  listLogs(userId: string, { since, status, apiKeyId, after, limit }: LogFilter) {
    const cursor =
      after &&
      sql`(${requestLogs.createdAt}, ${requestLogs.id}) < (select l.created_at, l.id from request_logs l where l.id = ${after} and l.user_id = ${userId})`;
    return this.db
      .select({
        id: requestLogs.id,
        requestId: requestLogs.requestId,
        endpoint: requestLogs.endpoint,
        status: requestLogs.status,
        statusCode: requestLogs.statusCode,
        latencyMs: requestLogs.latencyMs,
        errorCode: requestLogs.errorCode,
        createdAt: requestLogs.createdAt,
        apiKeyName: apiKeys.name,
      })
      .from(requestLogs)
      .leftJoin(apiKeys, eq(apiKeys.id, requestLogs.apiKeyId))
      .where(
        and(
          eq(requestLogs.userId, userId),
          gte(requestLogs.createdAt, since),
          status && eq(requestLogs.status, status),
          apiKeyId ? eq(requestLogs.apiKeyId, apiKeyId) : undefined,
          cursor || undefined,
        ),
      )
      .orderBy(desc(requestLogs.createdAt), desc(requestLogs.id))
      .limit(limit);
  }

  async log(data: Omit<typeof requestLogs.$inferInsert, "id">): Promise<void> {
    await this.db.insert(requestLogs).values(data);
  }

  async deleteLogsBefore(date: Date): Promise<number> {
    return (await this.db.delete(requestLogs).where(lt(requestLogs.createdAt, date)).returning({ id: requestLogs.id })).length;
  }
}
