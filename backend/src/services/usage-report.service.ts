import type { ApiKeyRepository } from "../repositories/api-key.repository.ts";
import type { ApiUsageRepository, LogFilter } from "../repositories/api-usage.repository.ts";
import { publicPlan } from "./billing.service.ts";
import type { EntitlementService } from "./entitlement.service.ts";
import type { QuotaService } from "./quota.service.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
const dateOnly = (date: Date) => date.toISOString().slice(0, 10);

/** Numbers for the developer dashboard. How far back they go depends on the plan. */
export class UsageReportService {
  constructor(
    private readonly usage: ApiUsageRepository,
    private readonly apiKeys: ApiKeyRepository,
    private readonly entitlements: EntitlementService,
    private readonly quota: QuotaService,
  ) {}

  async overview(userId: string) {
    const { plan, until } = await this.entitlements.resolve(userId);
    const [quota, keys, [today], recent] = await Promise.all([
      this.quota.current(userId, plan),
      this.apiKeys.list(userId),
      this.usage.daily(userId, dateOnly(new Date())),
      this.usage.listLogs(userId, { since: daysAgo(plan.features.historyDays), limit: 5 }),
    ]);
    return {
      plan: publicPlan(plan),
      until,
      quota,
      requestsToday: today ? today.succeeded + today.failed : 0,
      apiKeyCount: keys.filter((k) => k.status !== "revoked").length,
      recentRequests: recent,
    };
  }

  async analytics(userId: string, wantedDays: number) {
    const { plan } = await this.entitlements.resolve(userId);
    const { historyDays } = plan.features;
    const days = Math.min(wantedDays, historyDays);
    const since = dateOnly(daysAgo(days - 1)); // today is one of the days
    const [daily, perKey] = await Promise.all([this.usage.daily(userId, since), this.usage.perKey(userId, since)]);
    return { days, historyDays, since, daily, perKey };
  }

  async logs(userId: string, filter: Omit<LogFilter, "since" | "limit">) {
    const PAGE_SIZE = 25;
    const { plan } = await this.entitlements.resolve(userId);
    const { historyDays } = plan.features;
    const rows = await this.usage.listLogs(userId, { ...filter, since: daysAgo(historyDays), limit: PAGE_SIZE + 1 });
    const logs = rows.slice(0, PAGE_SIZE);
    return { logs, nextCursor: rows.length > PAGE_SIZE ? logs.at(-1)!.id : null, historyDays };
  }
}
