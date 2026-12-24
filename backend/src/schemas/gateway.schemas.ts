import { z } from "zod";
import { startConversationSchema } from "./conversation.schemas.ts";

/** The same rules as for a question on the website. */
export const ragQuerySchema = startConversationSchema;
/** Chosen by the customer's program, for example a UUID per question. */
export const ragQueryHeadersSchema = z.object({
  "idempotency-key": z
    .string()
    .regex(/^[\x21-\x7e]{1,100}$/, "Idempotency-Key must be 1 to 100 visible characters")
    .optional(),
});
export type RagQueryInput = z.infer<typeof ragQuerySchema>;
