export interface RetryOptions {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  /** The wait in ms the server asked for, 0 to use the default wait, or null to give up. */
  retryAfter: (err: unknown) => number | null;
  sleep?: (ms: number) => Promise<void>;
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Retries with growing, slightly random waits so many clients do not all retry at the same moment. */
export async function withRetry<T>(task: () => Promise<T>, options: RetryOptions): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await task();
    } catch (err) {
      const requested = options.retryAfter(err);
      if (requested === null || attempt >= options.attempts) throw err;
      // A long requested wait is the caller's problem (for example, the queue's), not ours.
      if (requested > options.maxDelayMs) throw err;
      const backoff = options.baseDelayMs * 2 ** (attempt - 1) * (0.75 + Math.random() / 2);
      await (options.sleep ?? sleep)(Math.min(Math.max(requested, backoff), options.maxDelayMs));
    }
  }
}
