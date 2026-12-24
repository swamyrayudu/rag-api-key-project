import type { Redis } from "ioredis";
import type { Period } from "../utils/periods.ts";

export interface Limits {
  minute: number;
  week: number;
  month: number;
}
export type OptionalLimits = { [window in keyof Limits]: number | null };

export interface QuotaRequest {
  userId: string;
  apiKeyId: string;
  requestId: string;
  week: Period;
  month: Period;
  accountLimits: Limits;
  keyLimits: OptionalLimits;
  /** Marks repeats of the same request. A repeat is free only while the first answer is saved, see saveAnswer. */
  idempotency?: { key: string; hash: string };
}

/** Requests per account ("all") and per key id. */
export type PeriodCounts = Record<string, number>;

export interface Usage {
  /** Used so far, including this request when it was admitted. */
  account: Limits;
  key: Limits;
  /** Milliseconds until the rolling minute has room again, or gets more room. */
  accountMinuteResetMs: number;
  keyMinuteResetMs: number;
}

export type AdmitResult =
  | { outcome: "missing" }
  | { outcome: "conflict" }
  | ({ outcome: "admitted" | "repeated" | "limited"; isRepeat: boolean } & Usage);

type PeriodPair = Pick<QuotaRequest, "week" | "month">;

export interface QuotaStore {
  /** Checks every limit and counts the request, as one step that nothing can come between. */
  admit(request: QuotaRequest): Promise<AdmitResult>;
  /** Fills in counters that Redis does not have. Does nothing to counters that exist. */
  rebuild(userId: string, periods: PeriodPair, counts: { week: PeriodCounts; month: PeriodCounts }): Promise<void>;
  /** Saves the answer of a request with an Idempotency-Key, so that a repeat costs nothing. */
  saveAnswer(request: QuotaRequest, answer: string): Promise<void>;
  findAnswer(request: QuotaRequest): Promise<string | null>;
  /** Takes one request off the week and the month again. */
  giveBack(request: QuotaRequest): Promise<void>;
  /** Account usage without counting anything, or null when a rebuild is needed first. */
  read(userId: string, periods: PeriodPair): Promise<(Limits & { minuteResetMs: number }) | null>;
  /** How often this happened during the last minute, including now. */
  countPerMinute(userId: string, what: string): Promise<number>;
}

const MINUTE_MS = 60_000;
const IDEMPOTENCY_SECONDS = 24 * 60 * 60;
/** Counters outlive their period a little, for requests that finish just after it. */
const EXTRA_SECONDS = 60 * 60;

/**
 * Redis runs a script without interruption, so parallel requests cannot all see "one left".
 * Minute: a sorted set of request ids by time, on the clock of Redis. Week and month: one hash each.
 */
const ADMIT = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local window = tonumber(ARGV[10])
if redis.call('EXISTS', KEYS[3]) == 0 or redis.call('EXISTS', KEYS[4]) == 0 then return {'missing'} end

local repeated = false
if ARGV[9] ~= '' then
  local seen = redis.call('GET', KEYS[5])
  if seen then
    if seen ~= ARGV[9] then return {'conflict'} end
    -- Without a saved answer the work is done again, so it counts again.
    repeated = redis.call('EXISTS', KEYS[6]) == 1
  end
end

redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now - window)
local used = {
  redis.call('ZCARD', KEYS[1]),
  tonumber(redis.call('HGET', KEYS[3], 'all') or 0),
  tonumber(redis.call('HGET', KEYS[4], 'all') or 0),
  redis.call('ZCARD', KEYS[2]),
  tonumber(redis.call('HGET', KEYS[3], ARGV[2]) or 0),
  tonumber(redis.call('HGET', KEYS[4], ARGV[2]) or 0)
}
local outcome = repeated and 'repeated' or 'admitted'
for i = 1, 6 do
  local limit = tonumber(ARGV[2 + i])
  local isMinute = i == 1 or i == 4
  if limit >= 0 and used[i] >= limit and (isMinute or not repeated) then outcome = 'limited' end
end

if outcome ~= 'limited' then
  for i = 1, 2 do
    redis.call('ZADD', KEYS[i], now, ARGV[1])
    redis.call('PEXPIRE', KEYS[i], window)
  end
  used[1] = used[1] + 1
  used[4] = used[4] + 1
  if outcome == 'admitted' then
    for i = 3, 4 do
      redis.call('HINCRBY', KEYS[i], 'all', 1)
      redis.call('HINCRBY', KEYS[i], ARGV[2], 1)
    end
    used[2] = used[2] + 1
    used[3] = used[3] + 1
    used[5] = used[5] + 1
    used[6] = used[6] + 1
    if ARGV[9] ~= '' then
      redis.call('SET', KEYS[5], ARGV[9], 'EX', tonumber(ARGV[11]))
      redis.call('DEL', KEYS[6])
    end
  end
end

-- When does the minute drop below its limit? When the request that is "limit" places from the end gets too old.
local function resetIn(key, count, limit)
  local position = 0
  if limit > 0 and count >= limit then position = count - limit end
  local entry = redis.call('ZRANGE', key, position, position, 'WITHSCORES')
  if entry[2] == nil then return window end
  return math.max(1, tonumber(entry[2]) + window - now)
end
return {outcome, used[1], used[2], used[3], used[4], used[5], used[6],
  resetIn(KEYS[1], used[1], tonumber(ARGV[3])), resetIn(KEYS[2], used[4], tonumber(ARGV[6])), repeated and 1 or 0}
`;

const REBUILD = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
for i = 2, #ARGV, 2 do redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1]) end
redis.call('EXPIREAT', KEYS[1], ARGV[1])
return 1
`;

const GIVE_BACK = `
for i = 1, 2 do
  for _, field in ipairs({'all', ARGV[1]}) do
    if tonumber(redis.call('HGET', KEYS[i], field) or 0) > 0 then redis.call('HINCRBY', KEYS[i], field, -1) end
  end
end
redis.call('DEL', KEYS[3])
return 1
`;

const READ = `
if redis.call('EXISTS', KEYS[2]) == 0 or redis.call('EXISTS', KEYS[3]) == 0 then return false end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local window = tonumber(ARGV[1])
local since = '(' .. (now - window)
local oldest = redis.call('ZRANGEBYSCORE', KEYS[1], since, '+inf', 'WITHSCORES')
local reset = window
if oldest[2] ~= nil then reset = math.max(1, tonumber(oldest[2]) + window - now) end
return {#oldest / 2, tonumber(redis.call('HGET', KEYS[2], 'all') or 0), tonumber(redis.call('HGET', KEYS[3], 'all') or 0), reset}
`;

const COUNT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return n
`;

export class RedisQuotaStore implements QuotaStore {
  constructor(private readonly redis: Redis) {}

  async admit(r: QuotaRequest): Promise<AdmitResult> {
    const limits = [
      ...[r.accountLimits.minute, r.accountLimits.week, r.accountLimits.month],
      ...[r.keyLimits.minute, r.keyLimits.week, r.keyLimits.month].map((v) => v ?? -1), // -1 = no limit of its own
    ];
    const reply = (await this.redis.eval(
      ADMIT,
      6,
      key(r.userId, "min"),
      key(r.userId, `min:${r.apiKeyId}`),
      key(r.userId, r.week.name),
      key(r.userId, r.month.name),
      key(r.userId, `idem:${r.idempotency?.key ?? ""}`),
      answerKey(r),
      r.requestId,
      r.apiKeyId,
      ...limits,
      r.idempotency?.hash ?? "",
      MINUTE_MS,
      IDEMPOTENCY_SECONDS,
    )) as [string, ...number[]];
    const outcome = reply[0] as AdmitResult["outcome"];
    if (outcome === "missing" || outcome === "conflict") return { outcome };
    const [aMinute, aWeek, aMonth, kMinute, kWeek, kMonth, accountMinuteResetMs, keyMinuteResetMs, isRepeat] = reply
      .slice(1)
      .map(Number) as [number, number, number, number, number, number, number, number, number];
    return {
      outcome,
      isRepeat: isRepeat === 1,
      account: { minute: aMinute, week: aWeek, month: aMonth },
      key: { minute: kMinute, week: kWeek, month: kMonth },
      accountMinuteResetMs,
      keyMinuteResetMs,
    };
  }

  async rebuild(userId: string, periods: PeriodPair, counts: { week: PeriodCounts; month: PeriodCounts }) {
    for (const window of ["week", "month"] as const) {
      const { name, end } = periods[window];
      await this.redis.eval(
        REBUILD,
        1,
        key(userId, name),
        Math.floor(end.getTime() / 1000) + EXTRA_SECONDS,
        ...Object.entries({ all: 0, ...counts[window] }).flat(),
      );
    }
  }

  async saveAnswer(request: QuotaRequest, answer: string) {
    await this.redis.set(answerKey(request), answer, "EX", IDEMPOTENCY_SECONDS);
  }

  findAnswer(request: QuotaRequest) {
    return this.redis.get(answerKey(request));
  }

  async giveBack({ userId, apiKeyId, week, month, idempotency }: QuotaRequest) {
    const idem = key(userId, `idem:${idempotency?.key ?? ""}`);
    await this.redis.eval(GIVE_BACK, 3, key(userId, week.name), key(userId, month.name), idem, apiKeyId);
  }

  async read(userId: string, { week, month }: PeriodPair) {
    const keys = [key(userId, "min"), key(userId, week.name), key(userId, month.name)];
    const reply = (await this.redis.eval(READ, 3, ...keys, MINUTE_MS)) as [number, number, number, number] | null;
    return reply && { minute: reply[0], week: reply[1], month: reply[2], minuteResetMs: reply[3] };
  }

  async countPerMinute(userId: string, what: string) {
    return (await this.redis.eval(COUNT, 1, key(userId, `count:${what}`), MINUTE_MS)) as number;
  }
}

/** The braces keep all keys of one user together if Redis is ever split over several servers. */
const key = (userId: string, name: string) => `quota:{${userId}}:${name}`;
const answerKey = (r: QuotaRequest) => key(r.userId, `answer:${r.idempotency?.key ?? ""}`);
