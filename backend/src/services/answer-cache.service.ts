import type { Redis } from "ioredis";
import type { Logger } from "../utils/logger.ts";
import type { Answer } from "./answer.service.ts";

/** Remembers finished answers, so that asking the same thing again needs no search and no Gemini request. */
export interface AnswerCache {
  get(key: string): Promise<Answer | null>;
  set(key: string, answer: Answer): Promise<void>;
}

const PREFIX = "answer:v1:";
/** Answers quote the documents, so they are not kept longer than a day. */
const KEEP_SECONDS = 24 * 60 * 60;

/** Only saves time: when Redis has a problem, the question is answered the normal way. */
export class RedisAnswerCache implements AnswerCache {
  constructor(
    private readonly redis: Redis,
    private readonly logger: Logger,
  ) {}

  async get(key: string): Promise<Answer | null> {
    try {
      const saved = await this.redis.get(PREFIX + key);
      return saved ? (JSON.parse(saved) as Answer) : null;
    } catch (err) {
      this.logger.warn({ err }, "Could not read a saved answer");
      return null;
    }
  }

  async set(key: string, answer: Answer): Promise<void> {
    try {
      await this.redis.set(PREFIX + key, JSON.stringify(answer), "EX", KEEP_SECONDS);
    } catch (err) {
      this.logger.warn({ err }, "Could not save an answer");
    }
  }
}
