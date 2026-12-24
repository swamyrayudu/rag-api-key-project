import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, Request, RequestHandler, Response } from "express";
import type { ApiUsageService } from "../services/api-usage.service.ts";
import { GeminiError } from "../services/gemini.service.ts";
import { QuotaExceededError, type QuotaService, type QuotaState } from "../services/quota.service.ts";
import { AppError } from "../utils/errors.ts";
import type { Logger } from "../utils/logger.ts";
import { currentCaller } from "./authenticate-api-key.ts";
import { toAppError } from "./error-handler.ts";

interface GatewayState {
  requestId: string;
  startedAt: number;
}

/** Gives every request an id that the customer can quote and that we can find in the logs. */
export const startGatewayRequest: RequestHandler = (_req, res, next) => {
  const state: GatewayState = { requestId: `req_${randomUUID()}`, startedAt: performance.now() };
  res.locals.gateway = state;
  res.set("X-Request-Id", state.requestId);
  next();
};

const stateOf = (res: Response) => res.locals.gateway as GatewayState;

export const gatewayRequest = (req: Request, res: Response) => ({
  caller: currentCaller(req),
  requestId: stateOf(res).requestId,
  endpoint: `${req.baseUrl}${req.path}`.slice(0, 100),
});

export function setRateLimitHeaders(res: Response, { limit, remaining, resetAt }: QuotaState) {
  res.set({
    "X-RateLimit-Limit": String(limit),
    "X-RateLimit-Remaining": String(remaining),
    "X-RateLimit-Reset": String(Math.ceil(resetAt.getTime() / 1000)), // Unix time in seconds
  });
}

/** Rejections per key, minute and error code that are written to the request log. */
const LOGGED_REJECTIONS = 20;
const DEFAULT_RETRY_SECONDS = 30;

interface Reply {
  status: number;
  body: object;
  errorCode?: string;
}

export class GatewayResponder {
  constructor(
    private readonly usage: ApiUsageService,
    private readonly quota: QuotaService,
    private readonly logger: Logger,
    private readonly upgradeUrl: string,
  ) {}

  /**
   * Saves the result first and answers afterwards, because a serverless function may be paused as soon as
   * the response is sent. Requests without a working key belong to nobody and are not saved.
   */
  async send(req: Request, res: Response, { status, body, errorCode }: Reply) {
    const { requestId, startedAt } = stateOf(res);
    if (req.apiCaller) {
      const rejected = errorCode !== undefined && status < 500;
      const max = status === 429 ? 1 : LOGGED_REJECTIONS;
      const writeLog = !rejected || (await this.quota.mayLogRejection(req.apiCaller, errorCode, max));
      const result = { statusCode: status, latencyMs: Math.round(performance.now() - startedAt), errorCode };
      await this.usage.finish(gatewayRequest(req, res), result, writeLog);
    }
    res.status(status).json({ success: errorCode === undefined, requestId, ...body });
  }

  /** Like errorHandler(), in the format promised to API customers. */
  handleError: ErrorRequestHandler = async (err: unknown, req, res, next) => {
    if (res.headersSent) return next(err);
    const error = err instanceof GeminiError ? forCustomers(err) : toAppError(err);
    if (error.status >= 500) this.logger.error({ err, requestId: stateOf(res).requestId }, "API request failed");
    if (error.status === 503) {
      const seconds = err instanceof GeminiError ? Math.ceil(err.retryAfterMs / 1000) : 0;
      res.set("Retry-After", String(seconds || DEFAULT_RETRY_SECONDS));
    }
    const { code, message, details } = error;
    const body: Record<string, unknown> = { error: { code, message, details } };
    if (error instanceof QuotaExceededError) {
      const { used, limit, remaining, resetAt } = error.state;
      setRateLimitHeaders(res, error.state);
      res.set("Retry-After", String(Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000))));
      body.usage = { used, limit, remaining, resetAt };
      if (error.canUpgrade) body.upgradeUrl = this.upgradeUrl;
    }
    await this.send(req, res, { status: error.status, errorCode: code, body });
  };
}

/**
 * The website's texts talk about our own Gemini key and quota. Customers cannot do anything about those, and
 * a 429 would wrongly say that they used up their own limit.
 */
function forCustomers(err: GeminiError): AppError {
  return err.kind === "blocked"
    ? new AppError(422, "AI_BLOCKED", "The AI declined to answer this question. Try rephrasing it.")
    : new AppError(503, "AI_UNAVAILABLE", "The AI service is temporarily unavailable. Please try again later.");
}
