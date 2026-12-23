"use client";

import { MessageSquareIcon, PencilIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DocumentList } from "@/components/documents/document-list";
import { UploadZone } from "@/components/documents/upload-zone";
import { KbFormDialog } from "@/components/knowledge-bases/kb-form-dialog";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { api } from "@/lib/api";
import { keys, useApiMutation, useDocuments, useKnowledgeBases } from "@/lib/queries";

export function KnowledgeBaseView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const knowledgeBases = useKnowledgeBases();
  const documents = useDocuments();
  const remove = useApiMutation(
    () => api(`/knowledge-bases/${id}`, { method: "DELETE" }),
    [keys.knowledgeBases, keys.documents, keys.conversations],
  );
  const kb = knowledgeBases.data?.find((k) => k.id === id);
  const error = knowledgeBases.error ?? documents.error;

  if (error) {
    return (
      <Page title="Knowledge base">
        <LoadError error={error} retry={() => void Promise.all([knowledgeBases.refetch(), documents.refetch()])} />
      </Page>
    );
  }
  if (!knowledgeBases.data || !documents.data) return <Page title="Knowledge base"><ListSkeleton /></Page>;
  if (!kb) {
    return (
      <Page title="Knowledge base not found">
        <EmptyState title="It may have been deleted" action={<Link href="/knowledge-bases" className={buttonVariants()}>All knowledge bases</Link>}>
          Check the address, or pick another knowledge base from the list.
        </EmptyState>
      </Page>
    );
  }

  const docs = documents.data.filter((d) => d.knowledgeBaseId === id);
  return (
    <Page
      title={kb.name}
      description={kb.description}
      action={
        <div className="flex gap-2">
          <KbFormDialog knowledgeBase={kb} trigger={<Button variant="outline" size="icon" aria-label="Edit name and description"><PencilIcon /></Button>} />
          <ConfirmDialog
            trigger={<Button variant="outline" size="icon" aria-label="Delete knowledge base"><Trash2Icon /></Button>}
            title={`Delete ${kb.name}?`}
            confirmLabel="Delete knowledge base"
            onConfirm={async () => {
              await remove.mutateAsync(undefined);
              router.push("/knowledge-bases");
            }}
          >
            Its documents and every conversation about them will be removed for good.
          </ConfirmDialog>
          <Link href={`/chat?kb=${id}`} className={buttonVariants()}>
            <MessageSquareIcon /> Ask a question
          </Link>
        </div>
      }
    >
      <div className="space-y-6">
        <UploadZone knowledgeBaseId={id} />
        {docs.length > 0 && <DocumentList documents={docs} />}
      </div>
    </Page>
  );
}
