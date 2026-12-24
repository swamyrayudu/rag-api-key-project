import { z } from "zod";
import { subscriptionStatus, webhookStatus } from "../db/schema.ts";

const page = z.coerce.number().int().min(1).max(10_000).default(1);

export const listUsersSchema = z.object({ page, search: z.string().trim().max(100).optional() });
export const listSubscriptionsSchema = z.object({ page, status: z.enum(subscriptionStatus.enumValues).optional() });
export const listPaymentsSchema = z.object({ page, status: z.enum(["captured", "failed", "authorized"]).optional() });
export const listWebhookEventsSchema = z.object({ page, status: z.enum(webhookStatus.enumValues).optional() });

export const updateUserSchema = z.object({ status: z.enum(["active", "suspended"]) });
export const cancelSubscriptionSchema = z.object({ atOnce: z.boolean().default(false) });

const limit = z.number().int().min(1).max(10_000_000);
export const updatePlanSchema = z
  .object({
    /** In paise. null = cannot be bought. */
    price: z.number().int().min(0).max(100_000_000).nullable(),
    requestsPerMinute: limit,
    requestsPerWeek: limit,
    requestsPerMonth: limit,
    isActive: z.boolean(),
    features: z.object({
      maxApiKeys: z.number().int().min(1).max(1000),
      historyDays: z.number().int().min(1).max(90), // older logs are deleted
      prioritySupport: z.boolean(),
      graceDays: z.number().int().min(0).max(30),
    }),
  })
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, "Nothing to change");
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;
