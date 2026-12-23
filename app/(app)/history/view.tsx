"use client";

import { PencilIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { keys, useApiMutation, useConversations } from "@/lib/queries";
import type { ConversationSummary } from "@/lib/types";

export function HistoryView() {
  const { data, error, refetch } = useConversations();
  return (
    <Page title="History" description="Your conversations, newest first.">
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <ListSkeleton rows={5} />
      ) : data.length === 0 ? (
        <EmptyState title="No conversations yet" action={<Link href="/chat" className={buttonVariants()}>Ask a question</Link>}>
          Questions and answers are saved here so you can come back to them.
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {data.map((c) => <ConversationRow key={c.id} conversation={c} />)}
        </ul>
      )}
    </Page>
  );
}

function ConversationRow({ conversation: c }: { conversation: ConversationSummary }) {
  const [title, setTitle] = useState<string | null>(null); // null = not renaming
  const refresh = [keys.conversations];
  const rename = useApiMutation((next: string) => api(`/conversations/${c.id}`, { method: "PATCH", body: { title: next } }), refresh);
  const remove = useApiMutation(() => api(`/conversations/${c.id}`, { method: "DELETE" }), refresh);

  async function save(event: FormEvent) {
    event.preventDefault();
    try {
      await rename.mutateAsync(title!);
      setTitle(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  if (title !== null) {
    return (
      <li className="px-4 py-3">
        <form onSubmit={save} className="flex gap-2">
          <Input autoFocus aria-label="Conversation title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          <Button type="submit" disabled={rename.isPending || !title.trim()}>Save</Button>
          <Button type="button" variant="ghost" onClick={() => setTitle(null)}>Cancel</Button>
        </form>
      </li>
    );
  }
  return (
    <li className="flex items-center gap-2 px-4 py-3">
      <Link href={`/chat/${c.id}`} className="min-w-0 flex-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="block truncate font-medium">{c.title}</span>
        <span className="block text-sm text-muted-foreground">{c.knowledgeBaseName}, {formatDate(c.createdAt)}</span>
      </Link>
      <Button variant="ghost" size="icon" aria-label={`Rename ${c.title}`} onClick={() => setTitle(c.title)}><PencilIcon /></Button>
      <ConfirmDialog
        trigger={<Button variant="ghost" size="icon" aria-label={`Delete ${c.title}`}><Trash2Icon /></Button>}
        title="Delete this conversation?"
        confirmLabel="Delete conversation"
        onConfirm={() => remove.mutateAsync(undefined)}
      >
        All of its questions and answers will be removed for good. Your documents stay.
      </ConfirmDialog>
    </li>
  );
}
