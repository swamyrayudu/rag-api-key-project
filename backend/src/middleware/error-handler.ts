import type { ErrorRequestHandler, RequestHandler } from "express";
import { AppError } from "../utils/errors.ts";
import type { Logger } from "../utils/logger.ts";

export const notFoundHandler: RequestHandler = (req) => {
  throw new AppError(404, "NOT_FOUND", `No route for ${req.method} ${req.path}`);
};

/** The one place where errors become HTTP responses. Unknown errors never leak their details. */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, _req, res, next) => {
    if (res.headersSent) return next(err);
    const appError = toAppError(err);
    if (appError.status >= 500) logger.error({ err }, "Request failed");
    res.status(appError.status).json({
      error: { code: appError.code, message: appError.message, details: appError.details },
    });
  };
}

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  // Errors from express.json(): malformed or oversized bodies.
  const type = (err as { type?: string } | null)?.type;
  if (type === "entity.too.large") return new AppError(413, "TOO_LARGE", "The request is too large.");
  if (type === "entity.parse.failed") return new AppError(400, "BAD_REQUEST", "The request is not valid JSON.");
  return new AppError(500, "INTERNAL_ERROR", "Something went wrong on our side. Please try again.");
}
