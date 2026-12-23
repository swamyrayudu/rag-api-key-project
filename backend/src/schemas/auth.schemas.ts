import { z } from "zod";

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(100),
});
export const deleteAccountSchema = z.object({ confirmEmail: z.string().trim().toLowerCase() });
