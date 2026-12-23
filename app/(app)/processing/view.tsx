"use client";

import { DocumentList } from "@/components/documents/document-list";
import { StatusBadge } from "@/components/documents/status-badge";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { isPending, useDocuments } from "@/lib/queries";
import type { DocumentStatus } from "@/lib/types";

const STATUSES: DocumentStatus[] = ["uploaded", "processing", "completed", "failed"];

export function ProcessingView() {
  const { data, error, refetch } = useDocuments();
  const pending = data?.filter(isPending) ?? [];
  const failed = data?.filter((d) => d.status === "failed") ?? [];

  return (
    <Page
      title="Processing"
      description="After an upload, the text is read, split into passages and made searchable. This page updates by itself."
    >
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <ListSkeleton />
      ) : (
        <div className="space-y-8">
          <dl className="grid grid-cols-2 divide-x divide-y rounded-xl border bg-card sm:grid-cols-4 sm:divide-y-0">
            {STATUSES.map((status) => (
              <div key={status} className="flex flex-col-reverse gap-1 px-5 py-4">
                <dt><StatusBadge status={status} /></dt>
                <dd className="text-2xl font-semibold tabular-nums">{data.filter((d) => d.status === status).length}</dd>
              </div>
            ))}
          </dl>
          {pending.length > 0 && (
            <section>
              <h2 className="mb-3 font-medium">In progress</h2>
              <DocumentList documents={pending} showKnowledgeBase />
            </section>
          )}
          {failed.length > 0 && (
            <section>
              <h2 className="mb-3 font-medium">Needs attention</h2>
              <DocumentList documents={failed} showKnowledgeBase />
            </section>
          )}
          {pending.length + failed.length === 0 && (
            <EmptyState title="Nothing is waiting">
              {data.length > 0 ? "All your documents are ready for questions." : "Documents you upload will show up here."}
            </EmptyState>
          )}
        </div>
      )}
    </Page>
  );
}
