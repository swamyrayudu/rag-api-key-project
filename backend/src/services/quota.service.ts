import type { Plan } from "../db/schema.ts";
import type { ApiUsageRepository } from "../repositories/api-usage.repository.ts";
import { AppError, conflict } from "../utils/errors.ts";
import type { Logger } from "../utils/logger.ts";
import { monthOf, weekOf } from "../utils/periods.ts";
import type { ApiCaller } from "./api-key.service.ts";
import type { Limits, QuotaRequest, QuotaStore, Usage } from "./quota-store.service.ts";

export type QuotaWindow = keyof Limits;

/** The state of one limit. */
export interface QuotaState {
  used: number;
  limit: number;
  remaining: number;
  resetAt: Date;
}
type NamedState = QuotaState & { window: QuotaWindow; scope: "account" | "key" };

/** Permission for one request. Keep it to give the request back if we fail to answer. */
export interface Reservation {
  request: QuotaRequest;
  /** False for a repeat with the same Idempotency-Key, which gets the saved answer. */
  counted: boolean;
  admittedAt: Date;
  /** The limit that will run out first. */
  tightest: QuotaState;
}

const NO_LIMITS: QuotaRequest["keyLimits"] = { minute: null, week: null, month: null };
const WINDOW_NAMES: Record<QuotaWindow, string> = { minute: "per-minute", week: "weekly", month: "monthly" };

export class QuotaExceededError extends AppError {
  constructor(
    readonly state: NamedState,
    readonly canUpgrade: boolean,
  ) {
    const whose = state.scope === "key" ? "This API key's" : "Your";
    super(
      429,
      // Different codes, because waiting a few seconds only helps with the first.
      state.window === "minute" ? "RATE_LIMIT_EXCEEDED" : "QUOTA_EXCEEDED",
      `${whose} ${WINDOW_NAMES[state.window]} API request limit has been reached.`,
    );
  }
}

export const limitsOf = (plan: Plan): Limits => ({
  minute: plan.requestsPerMinute,
  week: plan.requestsPerWeek,
  month: plan.requestsPerMonth,
});

/** The one place that decides whether an API request is allowed. Redis counts, Postgres remembers. */
export class QuotaService {
  constructor(
    private readonly store: QuotaStore,
    private readonly usage: ApiUsageRepository,
    private readonly logger: Logger,
  ) {}

  async admit(
    caller: ApiCaller,
    requestId: string,
    plan: Plan,
    idempotency?: QuotaRequest["idempotency"],
    now = new Date(),
  ): Promise<Reservation> {
    const isFree = plan.slug === "free";
    const request: QuotaRequest = {
      userId: caller.userId,
      apiKeyId: caller.apiKeyId,
      requestId,
      week: weekOf(now),
      month: monthOf(now),
      accountLimits: limitsOf(plan),
      keyLimits: isFree ? caller.limits : NO_LIMITS, // who pays can use the whole plan with one key
      idempotency,
    };
    const result = await this.askStore(request);
    if (result.outcome === "conflict") {
      throw conflict("This Idempotency-Key was already used for a different request.");
    }
    const states = statesOf(request, result, now);
    if (result.outcome === "limited") {
      // The one that takes longest to reset: waiting for any other would not help.
      // A repeat only has to respect the minute.
      const [blocking] = states
        .filter((s) => s.used >= s.limit && (s.window === "minute" || !result.isRepeat))
        .sort((a, b) => b.resetAt.getTime() - a.resetAt.getTime());
      throw new QuotaExceededError(blocking!, isFree);
    }
    const [tightest] = states.sort((a, b) => a.remaining - b.remaining || b.resetAt.getTime() - a.resetAt.getTime());
    return { request, counted: result.outcome === "admitted", admittedAt: now, tightest: tightest! };
  }

  /** The answer a repeat gets. Null when it is gone in the meantime. */
  findAnswer({ request }: Reservation): Promise<string | null> {
    return this.store.findAnswer(request);
  }

  /** Never fails: if it does not work, a repeat is answered again and counted again. */
  async saveAnswer({ request }: Reservation, answer: string): Promise<void> {
    if (!request.idempotency) return;
    try {
      await this.store.saveAnswer(request, answer);
    } catch (err) {
      this.logger.warn({ err, requestId: request.requestId }, "Could not save an answer for repeats");
    }
  }

  /** Never fails: if it does not work, the customer has one request less until the period ends. */
  async giveBack({ request }: Reservation): Promise<void> {
    try {
      await this.store.giveBack(request);
    } catch (err) {
      this.logger.error({ err, requestId: request.requestId }, "Could not give back an API request");
    }
  }

  /** For the dashboard. When Redis is down the numbers come from the database. */
  async current(userId: string, plan: Plan, now = new Date()): Promise<Record<QuotaWindow, QuotaState>> {
    const periods = { week: weekOf(now), month: monthOf(now) };
    const limits = limitsOf(plan);
    const used = await this.read(userId, periods, now);
    const state = (window: QuotaWindow, resetAt: Date): QuotaState => ({
      used: used[window],
      limit: limits[window],
      remaining: Math.max(0, limits[window] - used[window]),
      resetAt,
    });
    return {
      minute: state("minute", new Date(now.getTime() + used.minuteResetMs)),
      week: state("week", periods.week.end),
      month: state("month", periods.month.end),
    };
  }

  /** Keeps a program that hammers the API from filling the log table. Allows "max" entries a minute. */
  async mayLogRejection({ userId, apiKeyId }: ApiCaller, errorCode: string, max: number): Promise<boolean> {
    try {
      return (await this.store.countPerMinute(userId, `${apiKeyId}:${errorCode}`)) <= max;
    } catch {
      return true;
    }
  }

  private async askStore(request: QuotaRequest) {
    try {
      let result = await this.store.admit(request);
      if (result.outcome === "missing") {
        // First request of a week or month, or Redis lost its data: continue from the lasting record.
        await this.rebuild(request.userId, request);
        result = await this.store.admit(request);
      }
      if (result.outcome === "missing") throw new Error("The quota counters disappeared");
      return result;
    } catch (err) {
      // Without counting there is no limit, so do not guess.
      throw new AppError(503, "SERVICE_UNAVAILABLE", "The service is temporarily unavailable. Please try again later.", undefined, {
        cause: err,
      });
    }
  }

  private async rebuild(userId: string, periods: Pick<QuotaRequest, "week" | "month">) {
    const [week, month] = await Promise.all([
      this.usage.countByKey(userId, periods.week.start),
      this.usage.countByKey(userId, periods.month.start),
    ]);
    await this.store.rebuild(userId, periods, { week, month });
    return { week, month };
  }

  private async read(userId: string, periods: Pick<QuotaRequest, "week" | "month">, now: Date) {
    try {
      const used = await this.store.read(userId, periods);
      if (used) return used;
      const counts = await this.rebuild(userId, periods);
      return { minute: 0, week: counts.week.all ?? 0, month: counts.month.all ?? 0, minuteResetMs: 60_000 };
    } catch (err) {
      this.logger.warn({ err }, "Reading usage from the database instead of Redis");
      const since = [new Date(now.getTime() - 60_000), periods.week.start, periods.month.start];
      const [minute, week, month] = await Promise.all(since.map((start) => this.usage.countByKey(userId, start)));
      return { minute: minute!.all ?? 0, week: week!.all ?? 0, month: month!.all ?? 0, minuteResetMs: 60_000 };
    }
  }
}

/** All limits that apply to a request: three of the account and up to three of the key. */
function statesOf(request: QuotaRequest, usage: Usage, now: Date): NamedState[] {
  const resets = (minuteMs: number) => ({
    minute: new Date(now.getTime() + minuteMs),
    week: request.week.end,
    month: request.month.end,
  });
  const scopes = [
    { scope: "account" as const, limits: request.accountLimits, used: usage.account, resetAt: resets(usage.accountMinuteResetMs) },
    { scope: "key" as const, limits: request.keyLimits, used: usage.key, resetAt: resets(usage.keyMinuteResetMs) },
  ];
  return scopes.flatMap(({ scope, limits, used, resetAt }) =>
    (["minute", "week", "month"] as const).flatMap((window) => {
      const limit = limits[window];
      if (limit === null) return [];
      return [{ scope, window, limit, used: used[window], remaining: Math.max(0, limit - used[window]), resetAt: resetAt[window] }];
    }),
  );
}
