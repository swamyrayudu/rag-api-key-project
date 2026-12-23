"use client";

import Link from "next/link";
import { useState } from "react";
import { DocumentList } from "@/components/documents/document-list";
import { UploadZone } from "@/components/documents/upload-zone";
import { KbSelect } from "@/components/knowledge-bases/kb-select";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { buttonVariants } from "@/components/ui/button";
import { useDocuments, useKnowledgeBases } from "@/lib/queries";

export function DocumentsView() {
  const documents = useDocuments();
  const knowledgeBases = useKnowledgeBases();
  const [chosen, setChosen] = useState<string | null>(null);
  const target = chosen ?? knowledgeBases.data?.[0]?.id ?? null;
  const error = documents.error ?? knowledgeBases.error;

  return (
    <Page title="Documents" description="Every PDF you have uploaded, across all knowledge bases.">
      {error ? (
        <LoadError error={error} retry={() => void Promise.all([documents.refetch(), knowledgeBases.refetch()])} />
      ) : !documents.data || !knowledgeBases.data ? (
        <ListSkeleton />
      ) : !target ? (
        <EmptyState title="Create a knowledge base first" action={<Link href="/knowledge-bases" className={buttonVariants()}>Go to knowledge bases</Link>}>
          Every document belongs to a knowledge base.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-muted-foreground">Upload to</span>
              <KbSelect options={knowledgeBases.data} value={target} onChange={setChosen} />
            </div>
            <UploadZone knowledgeBaseId={target} />
          </div>
          {documents.data.length > 0 && <DocumentList documents={documents.data} showKnowledgeBase />}
        </div>
      )}
    </Page>
  );
}
