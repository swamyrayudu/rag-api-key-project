"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type {
  ConversationDetail,
  ConversationSummary,
  KnowledgeBase,
  PdfDocument,
  User,
} from "./types";

export const keys = {
  me: ["me"],
  knowledgeBases: ["knowledge-bases"],
  documents: ["documents"],
  conversations: ["conversations"],
  conversation: (id: string) => ["conversations", id],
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
