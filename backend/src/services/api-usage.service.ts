import type { ApiUsageRepository } from "../repositories/api-usage.repository.ts";
import type { Logger } from "../utils/logger.ts";
import type { ApiCaller } from "./api-key.service.ts";
import type { Reservation } from "./quota.service.ts";

export interface ApiRequest {
  caller: ApiCaller;
  requestId: string;
  endpoint: string;
}

export interface ApiResult {
  statusCode: number;
  latencyMs: number;
  errorCode?: string;
}

export class ApiUsageService {
  constructor(
    private readonly repo: ApiUsageRepository,
    private readonly logger: Logger,
  ) {}

  /** Called before the work starts. If this cannot be saved the request fails: no answer without a usage record. */
  async start({ caller, requestId, endpoint }: ApiRequest, { counted, admittedAt }: Reservation): Promise<void> {
    await this.repo.start({
      userId: caller.userId,
      apiKeyId: caller.apiKeyId,
      counted,
      requestId,
      endpoint,
      usageDate: admittedAt.toISOString().slice(0, 10),
      createdAt: admittedAt, // the same moment that decided which week and month it belongs to
    });
  }

  /** Marks a request as not used. Returns true if it was counted until now. */
  async uncount(requestId: string): Promise<boolean> {
    try {
      return await this.repo.uncount(requestId);
    } catch (err) {
      this.logger.error({ err, requestId }, "Could not give back an API request");
      return false;
    }
  }

  /** Never fails: the answer is ready, and a problem with the log should not take it away. */
  async finish(
    { caller, requestId, endpoint }: ApiRequest,
    { statusCode, latencyMs, errorCode }: ApiResult,
    writeLog = true,
  ) {
    try {
      await Promise.all([
        this.repo.finish(requestId, { statusCode, processingTimeMs: latencyMs }),
        writeLog &&
          this.repo.log({
            userId: caller.userId,
            apiKeyId: caller.apiKeyId,
            requestId,
            endpoint,
            status: statusCode < 400 ? "success" : "failed",
            statusCode,
            latencyMs,
            errorCode,
          }),
      ]);
    } catch (err) {
      this.logger.error({ err, requestId }, "Could not save the result of an API request");
    }
  }
}
