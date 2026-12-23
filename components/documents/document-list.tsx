"use client";

import { FileTextIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { StatusBadge } from "@/components/documents/status-badge";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/format";
import { keys, useApiMutation, useKnowledgeBases } from "@/lib/queries";
import type { PdfDocument } from "@/lib/types";

export function DocumentList({ documents, showKnowledgeBase = false }: {
  documents: PdfDocument[];
  showKnowledgeBase?: boolean;
}) {
  const knowledgeBases = useKnowledgeBases().data;
  const refresh = [keys.documents, keys.knowledgeBases];
  const remove = useApiMutation((id: string) => api(`/documents/${id}`, { method: "DELETE" }), refresh);
  const retry = useApiMutation((id: string) => api(`/documents/${id}/retry`, { method: "POST" }), refresh);

  return (
    <ul className="divide-y rounded-xl border bg-card">
      {documents.map((doc) => (
        <li key={doc.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <FileTextIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1 basis-48">
            <p className="truncate font-medium" title={doc.filename}>{doc.filename}</p>
            <p className="text-sm text-muted-foreground">
              {[
                showKnowledgeBase && knowledgeBases?.find((kb) => kb.id === doc.knowledgeBaseId)?.name,
                formatBytes(doc.fileSize),
                formatDate(doc.createdAt),
              ].filter(Boolean).join(", ")}
            </p>
            {doc.errorMessage && <p className="mt-1 text-sm text-destructive">{doc.errorMessage}</p>}
          </div>
          <StatusBadge status={doc.status} />
          <div className="flex">
            {doc.status === "failed" && (
              <Button
                variant="ghost"
                size="sm"
                disabled={retry.isPending}
                onClick={() => retry.mutate(doc.id, { onError: (e) => toast.error(errorMessage(e)) })}
              >
                <RotateCcwIcon /> Retry
              </Button>
            )}
            <ConfirmDialog
              trigger={<Button variant="ghost" size="icon" aria-label={`Delete ${doc.filename}`}><Trash2Icon /></Button>}
              title={`Delete ${doc.filename}?`}
              confirmLabel="Delete document"
              onConfirm={() => remove.mutateAsync(doc.id)}
            >
              The file and everything read from it will be removed for good. Past answers keep their quotes.
            </ConfirmDialog>
          </div>
        </li>
      ))}
    </ul>
  );
}
