import { desc, gte, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { geminiUsage } from "../db/schema.ts";
import type { GeminiUsage } from "../services/gemini.service.ts";

export class GeminiUsageRepository {
  constructor(private readonly db: Database) {}

  async add({ model, inputTokens, outputTokens }: GeminiUsage): Promise<void> {
    await this.db
      .insert(geminiUsage)
      .values({ usageDate: new Date().toISOString().slice(0, 10), model, requests: 1, inputTokens, outputTokens })
      .onConflictDoUpdate({
        target: [geminiUsage.usageDate, geminiUsage.model],
        set: {
          requests: sql`${geminiUsage.requests} + 1`,
          inputTokens: sql`${geminiUsage.inputTokens} + excluded.input_tokens`,
          outputTokens: sql`${geminiUsage.outputTokens} + excluded.output_tokens`,
        },
      });
  }

  list(sinceDate: string) {
    return this.db.select().from(geminiUsage).where(gte(geminiUsage.usageDate, sinceDate)).orderBy(desc(geminiUsage.usageDate), geminiUsage.model);
  }
}
