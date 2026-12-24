import type { ErrorRequestHandler, RequestHandler } from "express";
import { AppError } from "../utils/errors.ts";
import { isEventStream, sendEvent } from "../utils/event-stream.ts";
import type { Logger } from "../utils/logger.ts";

export const notFoundHandler: RequestHandler = (req) => {
  throw new AppError(404, "NOT_FOUND", `No route for ${req.method} ${req.path}`);
};

/** The one place where errors become HTTP responses. Unknown errors never leak their details. */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, _req, res, next) => {
    const appError = outdatedDatabase(err) ?? toAppError(err);
    if (appError.status >= 500) logger.error({ err }, "Request failed");
    const error = { code: appError.code, message: appError.message, details: appError.details };
    if (res.headersSent) {
      if (!isEventStream(res)) return next(err);
      // The answer broke off halfway. The status is already sent, so the error travels as an event.
      sendEvent(res, "error", error);
      return res.end();
    }
    res.status(appError.status).json({ error });
  };
}

/** PostgreSQL codes for "table does not exist" and "column does not exist". */
const MISSING_IN_DATABASE = ["42P01", "42703"];

/** Tells a developer what to do. Visitors of the live site get the general message. */
function outdatedDatabase(err: unknown): AppError | undefined {
  const { cause } = (err ?? {}) as { cause?: { code?: string } };
  if (process.env.NODE_ENV !== "development" || !MISSING_IN_DATABASE.includes(cause?.code ?? "")) return undefined;
  return new AppError(500, "DATABASE_OUTDATED", "The database is missing the latest update. Run: npm run setup");
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  // Errors from express.json(): malformed or oversized bodies.
  const type = (err as { type?: string } | null)?.type;
  if (type === "entity.too.large") return new AppError(413, "TOO_LARGE", "The request is too large.");
  if (type === "entity.parse.failed") return new AppError(400, "BAD_REQUEST", "The request is not valid JSON.");
  return new AppError(500, "INTERNAL_ERROR", "Something went wrong on our side. Please try again.");
}
