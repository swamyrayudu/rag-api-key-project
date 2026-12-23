import type { Request } from "express";
import { z } from "zod";
import { AppError } from "../utils/errors.ts";

/** Parses untrusted input or throws a 422 that lists each invalid field. */
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  const fields = result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
  throw new AppError(422, "VALIDATION_ERROR", fields[0]?.message ?? "Invalid input", fields);
}

const uuid = z.uuid();

/** Reads a uuid from the URL. A malformed id cannot exist, so it is simply "not found". */
export function idParam(req: Request, name = "id"): string {
  const result = uuid.safeParse(req.params[name]);
  if (!result.success) throw new AppError(404, "NOT_FOUND", "That item was not found.");
  return result.data;
}
