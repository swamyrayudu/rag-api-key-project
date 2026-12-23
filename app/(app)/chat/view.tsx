"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Composer } from "@/components/chat/composer";
import { Thread } from "@/components/chat/thread";
import { KbSelect } from "@/components/knowledge-bases/kb-select";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { buttonVariants } from "@/components/ui/button";
import { api } from "@/lib/api";
import { isPending, keys, useDocuments, useKnowledgeBases } from "@/lib/queries";
import type { ConversationDetail } from "@/lib/types";

export function NewChatView() {
  const router = useRouter();
  const client = useQueryClient();
  const fromLink = useSearchParams()?.get("kb");
  const knowledgeBases = useKnowledgeBases();
  const documents = useDocuments();
  const [chosen, setChosen] = useState<string | null>(null);
  const [question, setQuestion] = useState("");

  const start = useMutation({
    mutationFn: (input: { knowledgeBaseId: string; question: string }) =>
      api<ConversationDetail>("/conversations", { method: "POST", body: input }),
    onSuccess: (detail) => {
      client.setQueryData(keys.conversation(detail.conversation.id), detail);
      void client.invalidateQueries({ queryKey: keys.conversations, exact: true });
      router.push(`/chat/${detail.conversation.id}`);
    },
  });

  if (knowledgeBases.error) {
    return <Page title="New question"><LoadError error={knowledgeBases.error} retry={() => void knowledgeBases.refetch()} /></Page>;
  }
  if (!knowledgeBases.data) return <Page title="New question"><ListSkeleton /></Page>;
  if (knowledgeBases.data.length === 0) {
    return (
      <Page title="New question">
        <EmptyState title="Add some documents first" action={<Link href="/knowledge-bases" className={buttonVariants()}>Create a knowledge base</Link>}>
          Answers come from your own PDFs, so there has to be at least one to search.
        </EmptyState>
      </Page>
    );
  }

  const options = knowledgeBases.data;
  const selected = options.find((kb) => kb.id === (chosen ?? fromLink)) ?? (options.length === 1 ? options[0] : undefined);
  const docs = documents.data?.filter((d) => d.knowledgeBaseId === selected?.id);
  const ready = docs?.filter((d) => d.status === "completed").length ?? 0;
  const waiting = docs?.filter(isPending).length ?? 0;
  const asked = start.isIdle ? undefined : start.variables?.question;

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-3.5rem)] w-full max-w-3xl flex-col px-4 py-8 sm:px-8 md:min-h-dvh">
      <div className="flex flex-1 flex-col justify-center py-8">
        {asked ? (
          <Thread messages={[]} pendingQuestion={asked} error={start.error} onRetry={() => start.mutate(start.variables!)} />
        ) : (
          <>
            <h1 className="text-3xl font-semibold tracking-tight text-balance">What do you want to find out?</h1>
            <p className="mt-2 mb-6 text-muted-foreground">Choose where to look, then ask in your own words.</p>
            <KbSelect options={options} value={selected?.id ?? null} onChange={setChosen} />
            {selected && docs && ready === 0 && (
              <p className="mt-3 text-sm text-muted-foreground">
                {waiting > 0 ? "The documents here are still being processed. You can ask as soon as one is ready." : (
                  <>There are no documents ready to search here. <Link href={`/knowledge-bases/${selected.id}`} className="underline">Upload a PDF</Link></>
                )}
              </p>
            )}
          </>
        )}
      </div>
      <div className="sticky bottom-0 bg-background pb-4">
        <Composer
          value={question}
          onChange={setQuestion}
          disabled={!selected || ready === 0 || start.isPending || start.isSuccess}
          onSend={() => {
            start.mutate({ knowledgeBaseId: selected!.id, question: question.trim() });
            setQuestion("");
          }}
        />
      </div>
    </div>
  );
}
