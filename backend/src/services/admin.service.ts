import type { AdminRepository, Page } from "../repositories/admin.repository.ts";
import type { GeminiUsageRepository } from "../repositories/gemini-usage.repository.ts";
import type { PlanRepository } from "../repositories/plan.repository.ts";
import type { SubscriptionRepository } from "../repositories/subscription.repository.ts";
import type { UserRepository } from "../repositories/user.repository.ts";
import type { UpdatePlanInput } from "../schemas/admin.schemas.ts";
import { badRequest, notFound } from "../utils/errors.ts";
import type { Logger } from "../utils/logger.ts";
import { monthOf } from "../utils/periods.ts";
import type { ApiKeyService } from "./api-key.service.ts";
import { MIN_PRICE } from "./billing.service.ts";
import { FREE_PLAN, type EntitlementService } from "./entitlement.service.ts";
import type { QuotaService } from "./quota.service.ts";

const PAGE_SIZE = 25;
const DAY_MS = 24 * 60 * 60 * 1000;
const dateOnly = (date: Date) => date.toISOString().slice(0, 10);

export class AdminService {
  constructor(
    private readonly repo: AdminRepository,
    private readonly users: UserRepository,
    private readonly plans: PlanRepository,
    private readonly subscriptions: SubscriptionRepository,
    private readonly entitlements: EntitlementService,
    private readonly quota: QuotaService,
    private readonly gemini: GeminiUsageRepository,
    private readonly apiKeys: ApiKeyService,
    private readonly logger: Logger,
  ) {}

  async overview() {
    const now = new Date();
    const today = new Date(`${dateOnly(now)}T00:00:00Z`);
    const [totals, geminiUsage] = await Promise.all([
      this.repo.totals(today, monthOf(now).start, this.subscriptions.mode),
      this.gemini.list(dateOnly(new Date(now.getTime() - 29 * DAY_MS))),
    ]);
    return { ...totals, mode: this.subscriptions.mode, geminiUsage };
  }

  async listUsers(page: number, search?: string) {
    const { items, hasMore } = await paged(page, (p) => this.repo.listUsers(search, monthOf(new Date()).start, p));
    const plans = await this.entitlements.resolveMany(items.map((u) => u.id));
    return { hasMore, items: items.map((u) => ({ ...u, planName: plans.get(u.id)!.plan.name })) };
  }

  async getUser(id: string) {
    const user = await this.users.findById(id);
    if (!user) throw notFound("User");
    const { plan, until } = await this.entitlements.resolve(id);
    const [quota, apiKeys, subscriptions] = await Promise.all([
      this.quota.current(id, plan),
      this.apiKeys.list(id),
      this.repo.listSubscriptions({ userId: id }, { limit: 10, offset: 0 }),
    ]);
    const { name, email, role, status, createdAt } = user;
    return { user: { id, name, email, role, status, createdAt }, planName: plan.name, until, quota, apiKeys, subscriptions };
  }

  /** Suspending takes effect with the next request of that account, for the website and for all its API keys. */
  async setUserStatus(adminId: string, id: string, status: "active" | "suspended") {
    const user = await this.users.findById(id);
    if (!user) throw notFound("User");
    if (status === "suspended" && user.role === "admin") throw badRequest("Administrators cannot be suspended.");
    await this.users.setStatus(id, status);
    this.record(adminId, "set user status", { userId: id, status });
  }

  async revokeApiKey(adminId: string, userId: string, keyId: string) {
    const key = await this.apiKeys.revoke(userId, keyId);
    this.record(adminId, "revoke API key", { userId, keyId });
    return key;
  }

  listSubscriptions(page: number, status?: Parameters<AdminRepository["listSubscriptions"]>[0]["status"]) {
    return paged(page, (p) => this.repo.listSubscriptions({ status }, p));
  }

  listPayments(page: number, status?: string) {
    return paged(page, (p) => this.repo.listPayments(status, p));
  }

  listWebhookEvents(page: number, status?: Parameters<AdminRepository["listWebhookEvents"]>[0]) {
    return paged(page, (p) => this.repo.listWebhookEvents(status, p));
  }

  listPlans() {
    return this.plans.list();
  }

  /** Limits apply at once. A new price applies to new subscriptions, because Razorpay plans cannot be edited. */
  async updatePlan(adminId: string, id: string, changes: UpdatePlanInput) {
    const plan = (await this.plans.list()).find((p) => p.id === id);
    if (!plan) throw notFound("Plan");
    if (plan.slug === FREE_PLAN) {
      if (changes.price !== undefined && changes.price !== 0) throw badRequest("The Free plan has no price.");
      if (changes.isActive === false) throw badRequest("The Free plan is needed for everyone without a subscription.");
    } else if (typeof changes.price === "number" && changes.price < MIN_PRICE) {
      throw badRequest("The price must be at least 1.00, or empty.");
    }
    const updated = (await this.plans.update(id, changes))!;
    this.record(adminId, "update plan", { plan: plan.slug, changes });
    return updated;
  }

  record(adminId: string, action: string, details: object) {
    this.logger.info({ adminId, action, ...details }, "Admin action");
  }
}

/** Reads one entry more than shown, to know whether there is a next page. */
async function paged<T>(page: number, load: (page: Page) => Promise<T[]>): Promise<{ items: T[]; hasMore: boolean }> {
  const rows = await load({ limit: PAGE_SIZE + 1, offset: (page - 1) * PAGE_SIZE });
  return { items: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE };
}
