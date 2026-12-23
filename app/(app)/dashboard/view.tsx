"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { DocumentList } from "@/components/documents/document-list";
import { KbFormDialog } from "@/components/knowledge-bases/kb-form-dialog";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { useConversations, useDocuments, useKnowledgeBases, useMe } from "@/lib/queries";

export function DashboardView() {
  const me = useMe();
  const knowledgeBases = useKnowledgeBases();
  const documents = useDocuments();
  const conversations = useConversations();
  const queries = [knowledgeBases, documents, conversations];
  const error = queries.find((q) => q.error)?.error;
  const title = `Hello, ${me.data?.name.split(" ")[0] ?? "there"}`;

  if (error) {
    return <Page title={title}><LoadError error={error} retry={() => queries.forEach((q) => void q.refetch())} /></Page>;
  }
  if (!knowledgeBases.data || !documents.data || !conversations.data) return <Page title={title}><ListSkeleton /></Page>;
  if (knowledgeBases.data.length === 0) {
    return (
      <Page title={title}>
        <EmptyState title="Start with a knowledge base" action={<KbFormDialog trigger={<Button>Create a knowledge base</Button>} />}>
          Create one, upload a few PDFs, and ask your first question when they are ready.
        </EmptyState>
      </Page>
    );
  }

  const ready = documents.data.filter((d) => d.status === "completed").length;
  const stats = [
    { label: "Knowledge bases", value: knowledgeBases.data.length, href: "/knowledge-bases" },
    { label: "Documents ready", value: `${ready} of ${documents.data.length}`, href: "/documents" },
    { label: "Conversations", value: conversations.data.length, href: "/history" },
  ];

  return (
    <Page title={title} action={<Link href="/chat" className={buttonVariants()}>Ask a question</Link>}>
      <div className="space-y-10">
        <ul className="grid divide-y rounded-xl border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {stats.map((s) => (
            <li key={s.label}>
              <Link href={s.href} className="block px-5 py-4 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring">
                <span className="block text-2xl font-semibold tabular-nums">{s.value}</span>
                <span className="text-sm text-muted-foreground">{s.label}</span>
              </Link>
            </li>
          ))}
        </ul>
        {conversations.data.length > 0 && (
          <Section title="Recent conversations" href="/history">
            <ul className="divide-y rounded-xl border bg-card">
              {conversations.data.slice(0, 4).map((c) => (
                <li key={c.id}>
                  <Link href={`/chat/${c.id}`} className="block px-4 py-3 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="block truncate font-medium">{c.title}</span>
                    <span className="text-sm text-muted-foreground">{c.knowledgeBaseName}, {formatDate(c.createdAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        )}
        <Section title="Recent documents" href="/documents">
          {documents.data.length > 0 ? (
            <DocumentList documents={documents.data.slice(0, 4)} showKnowledgeBase />
          ) : (
            <EmptyState title="No documents yet" action={<Link href={`/knowledge-bases/${knowledgeBases.data[0]!.id}`} className={buttonVariants()}>Upload a PDF</Link>}>
              Add a PDF to {knowledgeBases.data[0]!.name} to start asking questions.
            </EmptyState>
          )}
        </Section>
      </div>
    </Page>
  );
}

function Section({ title, href, children }: { title: string; href: string; children: ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="font-medium">{title}</h2>
        <Link href={href} className="text-sm text-muted-foreground underline-offset-2 hover:underline">View all</Link>
      </div>
      {children}
    </section>
  );
}
