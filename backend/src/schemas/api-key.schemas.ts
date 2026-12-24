import { z } from "zod";

const name = z.string().trim().min(1, "Enter a name").max(80);
/** null = never expires. */
const expiresAt = z.iso
  .datetime({ offset: true, message: "Enter a valid date and time" })
  .transform((v) => new Date(v))
  .refine((date) => date.getTime() > Date.now(), "The expiry date must be in the future")
  .nullable();

export const createApiKeySchema = z.object({ name, expiresAt: expiresAt.optional() });
/** Revoking is a separate, final action, so it cannot happen through an ordinary edit. */
export const updateApiKeySchema = z
  .object({
    name: name.optional(),
    status: z.enum(["active", "disabled"]).optional(),
    expiresAt: expiresAt.optional(),
  })
  .refine((v) => Object.values(v).some((value) => value !== undefined), "Nothing to update");

export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;
export type UpdateApiKeyInput = z.infer<typeof updateApiKeySchema>;
