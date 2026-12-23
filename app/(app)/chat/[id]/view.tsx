"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Composer } from "@/components/chat/composer";
import { Thread } from "@/components/chat/thread";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { buttonVariants } from "@/components/ui/button";
import { ApiError, apiStream } from "@/lib/api";
import { keys, useConversation, useKnowledgeBases } from "@/lib/queries";
import type { ConversationDetail } from "@/lib/types";
import { useTypedText } from "@/lib/use-typed-text";

export function ChatView({ id }: { id: string }) {
  const client = useQueryClient();
  const { data, error, refetch } = useConversation(id);
  const knowledgeBases = useKnowledgeBases();
  const [question, setQuestion] = useState("");

  const { typed, receive } = useTypedText();

  const ask = useMutation({
    mutationFn: (text: string) =>
      receive((progress) => apiStream<ConversationDetail>(`/conversations/${id}/messages`, { question: text }, progress)),
    onSuccess: (added) => {
      client.setQueryData<ConversationDetail>(
        keys.conversation(id),
        (old) => old && { ...old, messages: [...old.messages, ...added.messages] },
      );
    },
  });

  if (error instanceof ApiError && error.status === 404) {
    return (
      <Page title="Conversation not found">
        <EmptyState title="It may have been deleted" action={<Link href="/chat" className={buttonVariants()}>Ask a new question</Link>}>
          Deleting a knowledge base also removes its conversations.
        </EmptyState>
      </Page>
    );
  }
  if (error) return <Page title="Conversation"><LoadError error={error} retry={() => void refetch()} /></Page>;
  if (!data) return <Page title="Conversation"><ListSkeleton /></Page>;

  const kb = knowledgeBases.data?.find((k) => k.id === data.conversation.knowledgeBaseId);
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-3.5rem)] w-full max-w-3xl flex-col px-4 sm:px-8 md:min-h-dvh">
      <header className="border-b py-4">
        <h1 className="font-medium break-words">{data.conversation.title}</h1>
        {kb && (
          <p className="text-sm text-muted-foreground">
            Answers from <Link href={`/knowledge-bases/${kb.id}`} className="underline underline-offset-2">{kb.name}</Link>
          </p>
        )}
      </header>
      <div className="flex-1 py-8">
        <Thread
          messages={data.messages}
          pendingQuestion={ask.isPending || ask.isError ? ask.variables : undefined}
          typedAnswer={typed}
          error={ask.error}
          onRetry={() => ask.mutate(ask.variables!)}
        />
      </div>
      <div className="sticky bottom-0 bg-background pb-4">
        <Composer
          value={question}
          onChange={setQuestion}
          disabled={ask.isPending}
          onSend={() => {
            ask.mutate(question.trim());
            setQuestion("");
          }}
        />
      </div>
    </div>
  );
}
