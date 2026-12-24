import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { keys, toQuery } from "./queries";
import type { ApiKey, PlanFeatures, Quota, SubscriptionStatus } from "./types";

export interface AdminOverview {
  users: { total: number; suspended: number };
  apiKeys: number;
  requests: { month: number; today: number };
  subscriptions: { active: number; withProblem: number };
  failedPaymentsThisMonth: number;
  failedWebhooks: number;
  mode: "test" | "live";
  geminiUsage: { usageDate: string; model: string; requests: number; inputTokens: number; outputTokens: number }[];
}

interface AdminUserBase {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  status: "active" | "suspended";
  createdAt: string;
}
export type AdminUser = AdminUserBase & { apiKeyCount: number; requestsThisMonth: number; planName: string };

export interface AdminSubscription {
  id: string;
  userId: string;
  email: string;
  planName: string;
  mode: "test" | "live";
  status: SubscriptionStatus;
  amount: number;
  currency: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  razorpaySubscriptionId: string;
  createdAt: string;
}

export interface AdminUserDetail {
  user: AdminUserBase;
  planName: string;
  until: string | null;
  quota: Quota;
  apiKeys: ApiKey[];
  subscriptions: AdminSubscription[];
}

export interface AdminPayment {
  id: string;
  userId: string | null;
  email: string | null;
  mode: "test" | "live" | null;
  razorpayPaymentId: string;
  razorpayInvoiceId: string | null;
  amount: number;
  currency: string;
  status: string;
  failureReason: string | null;
  createdAt: string;
}

export interface AdminWebhookEvent {
  id: string;
  eventType: string;
  providerEventId: string;
  razorpaySubscriptionId: string | null;
  processingStatus: "received" | "processed" | "ignored" | "failed";
  attempts: number;
  error: string | null;
  receivedAt: string;
}

export interface AdminPlan {
  id: string;
  slug: string;
  name: string;
  price: number | null;
  currency: string;
  requestsPerMinute: number;
  requestsPerWeek: number;
  requestsPerMonth: number;
  isActive: boolean;
  features: PlanFeatures;
}

export const useAdminOverview = () =>
  useQuery({ queryKey: [...keys.admin, "overview"], queryFn: () => api<AdminOverview>("/admin/overview") });

export const useAdminUser = (id: string) =>
  useQuery({ queryKey: [...keys.admin, "users", id], queryFn: () => api<AdminUserDetail>(`/admin/users/${id}`) });

export const useAdminPlans = () =>
  useQuery({ queryKey: [...keys.admin, "plans"], queryFn: async () => (await api<{ plans: AdminPlan[] }>("/admin/plans")).plans });

interface Lists {
  users: AdminUser;
  subscriptions: AdminSubscription;
  payments: AdminPayment;
  "webhook-events": AdminWebhookEvent;
}

/** One page of a list. The previous page stays visible while the next one loads. */
export const useAdminList = <L extends keyof Lists>(list: L, params: { page: number; status?: string; search?: string }) =>
  useQuery({
    queryKey: [...keys.admin, list, params],
    queryFn: () => api<{ items: Lists[L][]; hasMore: boolean }>(`/admin/${list}${toQuery(params)}`),
    placeholderData: keepPreviousData,
  });
