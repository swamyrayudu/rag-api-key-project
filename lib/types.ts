export interface User {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  createdAt: string;
}

export interface KnowledgeBase {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  documentCount: number;
}

export type DocumentStatus = "uploaded" | "processing" | "completed" | "failed";

export interface PdfDocument {
  id: string;
  knowledgeBaseId: string;
  filename: string;
  fileSize: number;
  status: DocumentStatus;
  errorMessage: string | null;
  createdAt: string;
}

export interface Source {
  citation: number;
  documentId: string;
  filename: string;
  pageNumber: number;
  excerpt: string;
  similarity: number;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources: Source[];
  createdAt: string;
}

export interface Conversation {
  id: string;
  knowledgeBaseId: string;
  title: string;
  createdAt: string;
}

export interface ConversationSummary extends Conversation {
  knowledgeBaseName: string;
}

export interface ConversationDetail {
  conversation: Conversation;
  messages: Message[];
}

export type ApiKeyStatus = "active" | "disabled" | "revoked";

export interface ApiKey {
  id: string;
  name: string;
  keyPrefix: string;
  status: ApiKeyStatus;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  requestsThisMonth: number;
}

export type QuotaWindow = "minute" | "week" | "month";
export type Quota = Record<QuotaWindow, { used: number; limit: number; remaining: number; resetAt: string }>;

export interface Plan {
  slug: string;
  name: string;
  /** In the smallest unit, for example paise. null = not for sale yet. */
  price: number | null;
  currency: string;
  limits: Record<QuotaWindow, number>;
  features: PlanFeatures;
}

export interface PlanFeatures {
  maxApiKeys: number;
  historyDays: number;
  prioritySupport: boolean;
  graceDays: number;
}

export interface RequestLog {
  id: string;
  requestId: string;
  endpoint: string;
  status: "success" | "failed";
  statusCode: number;
  latencyMs: number;
  errorCode: string | null;
  createdAt: string;
  apiKeyName: string | null;
}

export interface UsageOverview {
  plan: Plan;
  until: string | null;
  quota: Quota;
  requestsToday: number;
  apiKeyCount: number;
  recentRequests: RequestLog[];
}

export interface DailyUsage {
  /** A day in UTC, for example 2026-12-24. */
  date: string;
  succeeded: number;
  failed: number;
  totalMs: number;
}

export interface UsageAnalytics {
  days: number;
  historyDays: number;
  since: string;
  daily: DailyUsage[];
  perKey: { apiKeyId: string | null; name: string | null; requests: number }[];
}

export type SubscriptionStatus =
  | "created" | "authenticated" | "active" | "pending" | "halted" | "paused" | "cancelled" | "completed" | "expired";

export interface Billing {
  plan: Plan;
  until: string | null;
  subscription: {
    status: SubscriptionStatus;
    planName: string;
    amount: number;
    currency: string;
    currentPeriodEnd: string | null;
    nextBillingAt: string | null;
    cancelAtPeriodEnd: boolean;
    isOpen: boolean;
    paymentProblem: { reason: string | null; payUrl: string | null } | null;
  } | null;
  payments: {
    id: string;
    paymentId: string;
    invoiceId: string | null;
    amount: number;
    currency: string;
    status: string;
    failureReason: string | null;
    date: string;
  }[];
  plans: Plan[];
  canBuy: boolean;
  testMode: boolean;
}

export interface Checkout {
  keyId: string;
  subscriptionId: string;
  planName: string;
  customer: { name: string; email: string };
}
