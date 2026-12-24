/** An expected error whose message is safe to show to the user. Anything else becomes a generic 500. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AppError";
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, "BAD_REQUEST", message, details);
export const unauthorized = (message = "Please sign in to continue.") =>
  new AppError(401, "UNAUTHORIZED", message);
export const accountSuspended = () =>
  new AppError(403, "ACCOUNT_SUSPENDED", "This account is suspended. Please contact support.");
export const notFound = (what: string) => new AppError(404, "NOT_FOUND", `${what} was not found.`);
export const conflict = (message: string) => new AppError(409, "CONFLICT", message);

/** The document itself is the problem (damaged, no text...). Trying again cannot help. */
export class UnprocessableDocumentError extends Error {
  override name = "UnprocessableDocumentError";
}
