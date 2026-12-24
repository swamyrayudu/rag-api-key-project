import { DrizzleQueryError } from "drizzle-orm";
import pino from "pino";

export type Logger = pino.Logger;

export function createLogger(level: string, destination?: pino.DestinationStream): Logger {
  const options: pino.LoggerOptions = {
    level,
    redact: {
      paths: ["req.headers.authorization", "req.headers.cookie", 'res.headers["set-cookie"]'],
      remove: true,
    },
    serializers: { err: serializeError },
  };
  return destination ? pino(options, destination) : pino(options);
}

const hasQueryError = (err: Error): boolean =>
  err.cause instanceof Error && (err.cause instanceof DrizzleQueryError || hasQueryError(err.cause));

/**
 * Drizzle puts the values of a failed query into the error text: key hashes, questions, email addresses.
 * Keep the SQL, which only has placeholders, and the reason. Leave out the values.
 */
function serializeError(err: unknown): unknown {
  if (!(err instanceof DrizzleQueryError)) {
    if (!(err instanceof Error) || !hasQueryError(err)) return pino.stdSerializers.err(err as Error);
    // pino would add the text of every cause to the message, and with it the values.
    return { type: err.name, message: err.message, stack: err.stack, cause: serializeError(err.cause) };
  }
  const { cause } = err as { cause?: Error & { code?: string } };
  return {
    type: "DrizzleQueryError",
    message: `Failed query: ${err.query}`,
    code: cause?.code,
    reason: cause?.message,
    stack: err.stack?.split("\n").filter((line) => /^\s+at /.test(line)).join("\n"),
  };
}
