import { Redis } from "ioredis";
import type { Logger } from "../utils/logger.ts";

/**
 * "request": used while a visitor waits, so give up quickly.
 * "worker": BullMQ workers must wait for Redis to come back instead of failing.
 */
export function createRedis(url: string, purpose: "request" | "worker", logger: Logger): Redis {
  const redis = new Redis(url, {
    maxRetriesPerRequest: purpose === "worker" ? null : 1,
    connectTimeout: 5000,
    ...(purpose === "request" && { commandTimeout: 5000 }),
  });
  redis.on("error", (err: Error) => logger.warn({ reason: err.message }, "Redis connection problem"));
  return redis;
}
