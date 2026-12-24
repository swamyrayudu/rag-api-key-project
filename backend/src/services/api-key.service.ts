import { FREE_KEY_LIMITS } from "../config/constants.ts";
import type { ApiKey } from "../db/schema.ts";
import type { ApiKeyRepository } from "../repositories/api-key.repository.ts";
import type { ApiUsageRepository } from "../repositories/api-usage.repository.ts";
import type { CreateApiKeyInput, UpdateApiKeyInput } from "../schemas/api-key.schemas.ts";
import { generateApiKey, hashApiKey, looksLikeApiKey } from "../utils/api-key.ts";
import { accountSuspended, AppError, conflict, notFound } from "../utils/errors.ts";
import type { KeyVault } from "../utils/key-vault.ts";
import type { Logger } from "../utils/logger.ts";
import { monthOf } from "../utils/periods.ts";
import type { EntitlementService } from "./entitlement.service.ts";
import type { OptionalLimits } from "./quota-store.service.ts";

/** What the owner gets to see: never the hash. */
export type PublicApiKey = Omit<ApiKey, "userId" | "keyHash" | "requestsPerMinute" | "requestsPerWeek" | "requestsPerMonth">;
/** Who is calling the API, and with which key. */
export interface ApiCaller {
  userId: string;
  apiKeyId: string;
  /** Limits of this key alone, on top of those of the account. They count only on the Free plan. */
  limits: OptionalLimits;
}

const toPublic = (k: ApiKey): PublicApiKey => ({
  id: k.id,
  name: k.name,
  keyPrefix: k.keyPrefix,
  status: k.status,
  expiresAt: k.expiresAt,
  lastUsedAt: k.lastUsedAt,
  createdAt: k.createdAt,
  updatedAt: k.updatedAt,
});

/** "Last used" does not need to be exact, and this avoids a database write on every request. */
const LAST_USED_PRECISION_MS = 60_000;

export class ApiKeyService {
  constructor(
    private readonly repo: ApiKeyRepository,
    private readonly entitlements: EntitlementService,
    private readonly usage: ApiUsageRepository,
    private readonly vault: KeyVault,
    private readonly logger: Logger,
  ) {}

  async list(userId: string): Promise<(PublicApiKey & { requestsThisMonth: number })[]> {
    const [keys, used] = await Promise.all([
      this.repo.list(userId),
      this.usage.countByKey(userId, monthOf(new Date()).start),
    ]);
    return keys.map((key) => ({ ...toPublic(key), requestsThisMonth: used[key.id] ?? 0 }));
  }

  async create(userId: string, input: CreateApiKeyInput): Promise<{ apiKey: PublicApiKey; key: string }> {
    const { key, ...stored } = generateApiKey();
    const { plan } = await this.entitlements.resolve(userId);
    const { maxApiKeys } = plan.features;
    // Fixed by us, not chosen by the customer. Saved for every key, because a paid plan can end.
    const limits = {
      requestsPerMinute: FREE_KEY_LIMITS.minute,
      requestsPerWeek: FREE_KEY_LIMITS.week,
      requestsPerMonth: FREE_KEY_LIMITS.month,
    };
    const row = await this.repo.create({ userId, ...input, ...limits, ...stored }, (id) => this.vault.seal(id, key), maxApiKeys);
    if (!row) throw conflict(`The ${plan.name} plan includes up to ${maxApiKeys} API keys. Revoke or delete one first.`);
    return { apiKey: toPublic(row), key };
  }

  async update(userId: string, id: string, input: UpdateApiKeyInput): Promise<PublicApiKey> {
    return toPublic(await this.change(userId, id, input));
  }

  /** The old key stops working at once. Name, settings and history stay. */
  async regenerate(userId: string, id: string): Promise<{ apiKey: PublicApiKey; key: string }> {
    const { key, ...stored } = generateApiKey();
    const row = await this.repo.replaceKey(userId, id, stored, (keyId) => this.vault.seal(keyId, key));
    return { apiKey: toPublic(row ?? (await this.explainMissing(userId, id))), key };
  }

  /** The full key, for its owner to copy. */
  async reveal(userId: string, id: string): Promise<string> {
    const row = await this.repo.find(userId, id);
    if (!row) throw notFound("API key");
    if (row.status === "revoked") throw conflict("This API key was revoked and cannot be copied.");
    const sealed = await this.repo.findSecret(id);
    if (!sealed) {
      throw conflict("This key was created before keys could be copied. Click Regenerate once. After that you can copy it at any time.");
    }
    const key = this.vault.open(id, sealed);
    if (!key || hashApiKey(key) !== row.keyHash) {
      this.logger.warn({ apiKeyId: id }, "A saved API key could not be decrypted. Was API_KEY_ENCRYPTION_SECRET changed?");
      throw conflict("This key still works, but it cannot be copied here. Click Regenerate to get a new one.");
    }
    this.logger.info({ userId, apiKeyId: id }, "API key copied by its owner");
    return key;
  }

  async revoke(userId: string, id: string): Promise<PublicApiKey> {
    return toPublic(await this.change(userId, id, { status: "revoked" }));
  }

  async delete(userId: string, id: string): Promise<void> {
    if (!(await this.repo.delete(userId, id))) throw notFound("API key");
  }

  /** Looks the key up every time, without a cache, so that revoking it works from the next request on. */
  async authenticate(key: string): Promise<ApiCaller> {
    const found = looksLikeApiKey(key) ? await this.repo.findByHash(hashApiKey(key)) : undefined;
    if (!found) throw invalidKey();
    const { row, ownerStatus } = found;
    if (row.status === "revoked") throw new AppError(401, "API_KEY_REVOKED", "This API key was revoked.");
    if (row.status === "disabled") throw new AppError(403, "API_KEY_DISABLED", "This API key is switched off.");
    if (ownerStatus === "suspended") throw accountSuspended();
    const now = new Date();
    if (row.expiresAt && row.expiresAt <= now) throw new AppError(401, "API_KEY_EXPIRED", "This API key has expired.");
    await this.markUsed(row, now);
    return {
      userId: row.userId,
      apiKeyId: row.id,
      limits: { minute: row.requestsPerMinute, week: row.requestsPerWeek, month: row.requestsPerMonth },
    };
  }

  /** Only information for the owner, so a problem here must not fail the request. */
  private async markUsed(row: ApiKey, now: Date) {
    const olderThan = new Date(now.getTime() - LAST_USED_PRECISION_MS);
    if (row.lastUsedAt && row.lastUsedAt >= olderThan) return;
    try {
      await this.repo.markUsed(row.id, now, olderThan);
    } catch (err) {
      this.logger.warn({ err, apiKeyId: row.id }, "Could not save when the API key was last used");
    }
  }

  private async change(userId: string, id: string, changes: Parameters<ApiKeyRepository["updateUnlessRevoked"]>[2]) {
    const row = await this.repo.updateUnlessRevoked(userId, id, changes);
    return row ?? this.explainMissing(userId, id);
  }

  private async explainMissing(userId: string, id: string): Promise<never> {
    if (await this.repo.find(userId, id)) throw conflict("This API key was revoked and cannot be changed.");
    throw notFound("API key");
  }
}

export const invalidKey = () =>
  new AppError(401, "INVALID_API_KEY", 'Send a valid API key in the header "Authorization: Bearer YOUR_API_KEY".');
