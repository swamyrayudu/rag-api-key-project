import type { Request, RequestHandler } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import type { Redis } from "ioredis";
import { RedisStore } from "rate-limit-redis";
import { AppError } from "../utils/errors.ts";

export interface RateLimiters {
  auth: RequestHandler;
  ai: RequestHandler;
  /** Per address, for the API that is used with keys. Quotas do the fine work, this only stops floods. */
  gateway: RequestHandler;
  /** Everything that makes us call Razorpay. */
  billing: RequestHandler;
}

/**
 * Counters live in Redis because every serverless instance has its own memory.
 * If Redis is down, requests are let through: a cache outage should not lock everyone out.
 */
export function createRateLimiters(redis: Redis | null): RateLimiters {
  const make = (prefix: string, windowMs: number, limit: number, key: (req: Request) => string) =>
    rateLimit({
      windowMs,
      limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      passOnStoreError: true,
      keyGenerator: key,
      handler: (_req, _res, next) =>
        next(new AppError(429, "RATE_LIMITED", "Too many attempts. Please wait a moment and try again.")),
      ...(redis && {
        store: new RedisStore({
          prefix: `rl:${prefix}:`,
          sendCommand: (command: string, ...args: string[]) => redis.call(command, ...args) as Promise<never>,
        }),
      }),
    });
  const byIp = (req: Request) => ipKeyGenerator(req.ip ?? "unknown");
  return {
    auth: make("auth", 15 * 60_000, 20, byIp),
    ai: make("ai", 60_000, 10, (req) => req.user?.id ?? byIp(req)),
    gateway: make("gateway", 60_000, 300, byIp),
    billing: make("billing", 60_000, 20, (req) => req.user?.id ?? byIp(req)),
  };
}
