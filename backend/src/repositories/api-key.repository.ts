import { and, count, desc, eq, isNull, lt, ne, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { apiKeys, apiKeySecrets, users, type ApiKey, type User } from "../db/schema.ts";

type Settings = Pick<ApiKey, "expiresAt" | "requestsPerMinute" | "requestsPerWeek" | "requestsPerMonth">;
type NewApiKey = Pick<ApiKey, "userId" | "name" | "keyPrefix" | "keyHash"> & Partial<Settings>;
type Changes = Partial<Pick<ApiKey, "name" | "status" | "keyPrefix" | "keyHash"> & Settings>;

/** Encrypts the full key for the row with this id. */
type Seal = (id: string) => string;

export class ApiKeyRepository {
  constructor(private readonly db: Database) {}

  list(userId: string): Promise<ApiKey[]> {
    return this.db.select().from(apiKeys).where(eq(apiKeys.userId, userId)).orderBy(desc(apiKeys.createdAt));
  }

  async find(userId: string, id: string): Promise<ApiKey | undefined> {
    return (await this.db.select().from(apiKeys).where(this.owned(userId, id)))[0];
  }

  /** Not limited to one user: the key itself proves who is asking. */
  async findByHash(keyHash: string): Promise<{ row: ApiKey; ownerStatus: User["status"] } | undefined> {
    return (
      await this.db
        .select({ row: apiKeys, ownerStatus: users.status })
        .from(apiKeys)
        .innerJoin(users, eq(users.id, apiKeys.userId))
        .where(eq(apiKeys.keyHash, keyHash))
    )[0];
  }

  /** Returns undefined when the user already has "max" usable keys. */
  create(data: NewApiKey, seal: Seal, max: number): Promise<ApiKey | undefined> {
    return this.db.transaction(async (tx) => {
      // Requests of the same user wait here for each other, so two at once cannot both take the last place.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, data.userId)).for("update");
      const [row] = await tx
        .select({ usable: count() })
        .from(apiKeys)
        .where(and(eq(apiKeys.userId, data.userId), ne(apiKeys.status, "revoked")));
      if (row!.usable >= max) return undefined;
      const [created] = await tx.insert(apiKeys).values(data).returning();
      await tx.insert(apiKeySecrets).values({ apiKeyId: created!.id, sealedKey: seal(created!.id) });
      return created;
    });
  }

  async findSecret(id: string): Promise<string | undefined> {
    const rows = await this.db.select({ sealedKey: apiKeySecrets.sealedKey }).from(apiKeySecrets).where(eq(apiKeySecrets.apiKeyId, id));
    return rows[0]?.sealedKey;
  }

  /** Hash and encrypted key change together, so nobody can copy a key that no longer works. */
  replaceKey(userId: string, id: string, stored: Pick<ApiKey, "keyPrefix" | "keyHash">, seal: Seal): Promise<ApiKey | undefined> {
    return this.db.transaction(async (tx) => {
      const row = await new ApiKeyRepository(tx).updateUnlessRevoked(userId, id, stored);
      if (!row) return undefined;
      const sealedKey = seal(id);
      await tx
        .insert(apiKeySecrets)
        .values({ apiKeyId: id, sealedKey })
        .onConflictDoUpdate({ target: apiKeySecrets.apiKeyId, set: { sealedKey } });
      return row;
    });
  }

  /** The status is checked by the same statement, so nothing can bring a revoked key back. */
  async updateUnlessRevoked(userId: string, id: string, changes: Changes): Promise<ApiKey | undefined> {
    return (
      await this.db
        .update(apiKeys)
        .set({ ...changes, updatedAt: new Date() })
        .where(and(this.owned(userId, id), ne(apiKeys.status, "revoked")))
        .returning()
    )[0];
  }

  /** Does nothing when the key was already marked as used after "olderThan". */
  async markUsed(id: string, now: Date, olderThan: Date): Promise<void> {
    await this.db
      .update(apiKeys)
      .set({ lastUsedAt: now })
      .where(and(eq(apiKeys.id, id), or(isNull(apiKeys.lastUsedAt), lt(apiKeys.lastUsedAt, olderThan))));
  }

  async delete(userId: string, id: string): Promise<boolean> {
    return (await this.db.delete(apiKeys).where(this.owned(userId, id)).returning({ id: apiKeys.id })).length > 0;
  }

  private owned(userId: string, id: string) {
    return and(eq(apiKeys.id, id), eq(apiKeys.userId, userId));
  }
}
