"use client";

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type {
  ApiKey,
  Billing,
  ConversationDetail,
  ConversationSummary,
  KnowledgeBase,
  PdfDocument,
  Plan,
  RequestLog,
  UsageAnalytics,
  UsageOverview,
  User,
} from "./types";

export const keys = {
  me: ["me"],
  knowledgeBases: ["knowledge-bases"],
  documents: ["documents"],
  conversations: ["conversations"],
  conversation: (id: string) => ["conversations", id],
  apiKeys: ["api-keys"],
  usage: ["usage"],
  requestLogs: ["request-logs"],
  billing: ["billing"],
  plans: ["plans"],
  admin: ["admin"],
};

const POLL_MS = 4000;
export const isPending = (d: PdfDocument) => d.status === "uploaded" || d.status === "processing";

export const useMe = () =>
  useQuery({
    queryKey: keys.me,
    queryFn: async () => (await api<{ user: User }>("/me")).user,
    staleTime: 5 * 60_000,
  });

export const useKnowledgeBases = () =>
  useQuery({
    queryKey: keys.knowledgeBases,
    queryFn: async () => (await api<{ knowledgeBases: KnowledgeBase[] }>("/knowledge-bases")).knowledgeBases,
  });

/** All documents, refreshed automatically while any of them is still being processed. */
export const useDocuments = () =>
  useQuery({
    queryKey: keys.documents,
    queryFn: async () => (await api<{ documents: PdfDocument[] }>("/documents")).documents,
    refetchInterval: (query) => (query.state.data?.some(isPending) ? POLL_MS : false),
  });

export const useConversations = () =>
  useQuery({
    queryKey: keys.conversations,
    queryFn: async () => (await api<{ conversations: ConversationSummary[] }>("/conversations")).conversations,
  });

export const useConversation = (id: string) =>
  useQuery({
    queryKey: keys.conversation(id),
    queryFn: () => api<ConversationDetail>(`/conversations/${id}`),
  });

export const useApiKeys = () =>
  useQuery({ queryKey: keys.apiKeys, queryFn: async () => (await api<{ apiKeys: ApiKey[] }>("/api-keys")).apiKeys });

export const useUsage = () => useQuery({ queryKey: keys.usage, queryFn: () => api<UsageOverview>("/usage") });

export const useAnalytics = (days: number) =>
  useQuery({
    queryKey: [...keys.usage, "analytics", days],
    queryFn: () => api<UsageAnalytics>(`/usage/analytics?days=${days}`),
    placeholderData: keepPreviousData, // the charts stay while another period loads
  });

export interface LogFilter {
  status?: string;
  apiKeyId?: string;
}

export const useRequestLogs = (filter: LogFilter) =>
  useInfiniteQuery({
    queryKey: [...keys.requestLogs, filter],
    queryFn: ({ pageParam }) =>
      api<{ logs: RequestLog[]; nextCursor: string | null; historyDays: number }>(
        `/request-logs${toQuery({ ...filter, after: pageParam })}`,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });

export const useBilling = () => useQuery({ queryKey: keys.billing, queryFn: () => api<Billing>("/billing") });

/** Public: also works for visitors who are not signed in. */
export const usePlans = () =>
  useQuery({ queryKey: keys.plans, queryFn: async () => (await api<{ plans: Plan[] }>("/plans")).plans });

/** Leaves out empty values. */
export function toQuery(params: Record<string, string | number | undefined>) {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== "");
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)]))}` : "";
}

/** A mutation that refreshes the given lists when it succeeds. */
export function useApiMutation<Input, Output = void>(
  run: (input: Input) => Promise<Output>,
  refresh: readonly (readonly string[])[],
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => Promise.all(refresh.map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
}
