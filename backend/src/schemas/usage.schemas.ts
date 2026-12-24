import { z } from "zod";

export const analyticsQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(90).default(30) });

export const requestLogsQuerySchema = z.object({
  status: z.enum(["success", "failed"]).optional(),
  apiKeyId: z.uuid().optional(),
  after: z.uuid().optional(),
});
