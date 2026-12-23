"use client";

import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { KbFormDialog } from "@/components/knowledge-bases/kb-form-dialog";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { plural } from "@/lib/format";
import { useKnowledgeBases } from "@/lib/queries";

export function KnowledgeBasesView() {
  const { data, error, refetch } = useKnowledgeBases();
  const create = <KbFormDialog trigger={<Button><PlusIcon /> New knowledge base</Button>} />;
  return (
    <Page
      title="Knowledge bases"
      description="Each one is a separate collection of PDFs. A question searches one collection at a time."
      action={!!data?.length && create}
    >
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <ListSkeleton />
      ) : data.length === 0 ? (
        <EmptyState title="Create your first knowledge base" action={create}>
          Group PDFs that belong together, for example manuals, contracts or lecture notes.
        </EmptyState>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((kb) => (
            <li key={kb.id}>
              <Link
                href={`/knowledge-bases/${kb.id}`}
                className="flex h-full flex-col rounded-xl border bg-card p-5 outline-none transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="font-medium break-words">{kb.name}</span>
                {kb.description && (
                  <span className="mt-1 line-clamp-2 text-sm text-muted-foreground">{kb.description}</span>
                )}
                <span className="mt-auto pt-4 text-sm text-muted-foreground">{plural(kb.documentCount, "document")}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
