"use client";

import { useQueryClient } from "@tanstack/react-query";
import { UploadIcon, XIcon } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api";
import { keys } from "@/lib/queries";
import { MAX_FILE_MB, uploadPdf } from "@/lib/upload";
import { cn } from "@/lib/utils";

interface Upload {
  id: string;
  name: string;
  percent: number;
  error?: string;
}

function checkFile(file: File): string | undefined {
  if (!/\.pdf$/i.test(file.name)) return "Only PDF files are supported.";
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_FILE_MB * 1024 * 1024) return `PDFs can be up to ${MAX_FILE_MB} MB.`;
}

export function UploadZone({ knowledgeBaseId }: { knowledgeBaseId: string }) {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploads, setUploads] = useState<Upload[]>([]);

  const change = (id: string, patch: Partial<Upload>) =>
    setUploads((all) => all.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  const dismiss = (id: string) => setUploads((all) => all.filter((u) => u.id !== id));

  async function add(files: File[]) {
    const items = files.map((file) => ({ file, id: crypto.randomUUID() }));
    setUploads((all) => [
      ...all,
      ...items.map(({ file, id }) => ({ id, name: file.name, percent: 0, error: checkFile(file) })),
    ]);
    // One after the other: kinder to slow connections, and each file succeeds or fails by itself.
    for (const { file, id } of items) {
      if (checkFile(file)) continue;
      try {
        await uploadPdf(knowledgeBaseId, file, (percent) => change(id, { percent }));
        dismiss(id);
        void client.invalidateQueries({ queryKey: keys.documents });
        void client.invalidateQueries({ queryKey: keys.knowledgeBases });
      } catch (error) {
        change(id, { error: errorMessage(error) });
      }
    }
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    void add([...event.dataTransfer.files]);
  }

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
        className={cn(
          "flex flex-wrap items-center justify-center gap-x-4 gap-y-3 rounded-xl border border-dashed px-6 py-8 text-center",
          dragging && "border-primary bg-accent",
        )}
      >
        <Button onClick={() => input.current?.click()}>
          <UploadIcon /> Upload PDFs
        </Button>
        <p className="text-sm text-muted-foreground">or drop them here, up to {MAX_FILE_MB} MB each</p>
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          hidden
          aria-label="Upload PDFs"
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = ""; // so the same file can be chosen again after an error
          }}
        />
      </div>
      {uploads.length > 0 && (
        <ul className="space-y-2" aria-live="polite">
          {uploads.map((u) => (
            <li key={u.id} className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{u.name}</span>
              {u.error ? (
                <>
                  <span className="text-destructive">{u.error}</span>
                  <Button variant="ghost" size="icon-sm" aria-label={`Dismiss ${u.name}`} onClick={() => dismiss(u.id)}>
                    <XIcon />
                  </Button>
                </>
              ) : (
                <>
                  <progress className="h-1.5 w-28 accent-primary" max={100} value={u.percent} aria-label={`Uploading ${u.name}`} />
                  <span className="w-20 text-right text-muted-foreground tabular-nums">
                    {u.percent < 100 ? `${u.percent}%` : "Checking…"}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
