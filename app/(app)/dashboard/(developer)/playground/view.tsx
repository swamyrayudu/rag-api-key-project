"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AgentPrompt } from "@/components/developer/agent-prompt";
import { CodeExamples } from "@/components/developer/code-examples";
import { CopyButton } from "@/components/developer/copy-button";
import { Status } from "@/components/developer/status";
import { FormField } from "@/components/form-field";
import { KbSelect } from "@/components/knowledge-bases/kb-select";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatNumber } from "@/lib/format";
import { keys, useKnowledgeBases } from "@/lib/queries";

interface Result {
  status: number;
  milliseconds: number;
  body: string;
  headers: [name: string, value: string][];
}
const SHOWN_HEADERS = ["X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset", "Retry-After"];

export function PlaygroundView() {
  const client = useQueryClient();
  const { data: knowledgeBases, error, refetch } = useKnowledgeBases();
  // The key lives only in this field: it is not saved anywhere.
  const [key, setKey] = useState("");
  const [chosenKb, setChosenKb] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [failure, setFailure] = useState("");
  const knowledgeBaseId = chosenKb ?? knowledgeBases?.[0]?.id ?? null;

  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure("");
    const start = performance.now();
    try {
      const response = await fetch("/api/v1/rag/query", {
        method: "POST",
        headers: { Authorization: `Bearer ${key.trim()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ question, knowledgeBaseId }),
      });
      const text = await response.text();
      setResult({
        status: response.status,
        milliseconds: Math.round(performance.now() - start),
        body: pretty(text),
        headers: SHOWN_HEADERS.flatMap((name): Result["headers"] => {
          const value = response.headers.get(name);
          return value ? [[name, value]] : [];
        }),
      });
      for (const queryKey of [keys.usage, keys.requestLogs, keys.apiKeys]) void client.invalidateQueries({ queryKey });
    } catch {
      setResult(null);
      setFailure("The request could not be sent. Check your connection and the key, then try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page title="Playground" description="Send a real API request. It counts towards your limits.">
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !knowledgeBases ? (
        <ListSkeleton />
      ) : knowledgeBases.length === 0 ? (
        <EmptyState title="You need a knowledge base first" action={<Link href="/knowledge-bases" className={buttonVariants()}>Create a knowledge base</Link>}>
          The API answers from the PDFs in a knowledge base.
        </EmptyState>
      ) : (
        <div className="grid gap-8 lg:grid-cols-2 [&>*]:min-w-0">
          <form onSubmit={send} className="space-y-4">
            <FormField label="API key">
              {(field) => (
                <Input {...field} type="password" autoComplete="off" spellCheck={false} placeholder="askdoc_live_…" value={key} onChange={(e) => setKey(e.target.value)} />
              )}
            </FormField>
            <p className="-mt-2 text-sm text-muted-foreground">
              Not saved. No key at hand? <Link href="/dashboard/api-keys" className="underline underline-offset-4">Create one</Link>.
            </p>
            <div className="space-y-2">
              <KbSelect options={knowledgeBases} value={knowledgeBaseId} onChange={setChosenKb} />
              <p className="text-sm text-muted-foreground">
                knowledgeBaseId: <code className="font-mono text-xs break-all select-all">{knowledgeBaseId}</code>
              </p>
            </div>
            <FormField label="Question">
              {(field) => <Textarea {...field} rows={4} maxLength={2000} value={question} onChange={(e) => setQuestion(e.target.value)} />}
            </FormField>
            <Button type="submit" disabled={busy || !key.trim() || !question.trim()}>{busy ? "Waiting for the answer…" : "Send request"}</Button>
          </form>
          <section aria-label="Response" aria-live="polite" className="space-y-3">
            {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
            {result ? (
              <>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Status tone={result.status < 400 ? "good" : "bad"}>{`Status ${result.status}`}</Status>
                  <span className="text-sm text-muted-foreground">{formatNumber(result.milliseconds)} ms</span>
                  <span className="ml-auto"><CopyButton text={result.body} /></span>
                </div>
                <pre tabIndex={0} className="max-h-96 overflow-auto rounded-xl border bg-card p-4 font-mono text-xs leading-5 break-words whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring">{result.body}</pre>
                <dl className="space-y-1 font-mono text-xs text-muted-foreground">
                  {result.headers.map(([name, value]) => (
                    <div key={name} className="flex gap-2"><dt>{name}:</dt><dd className="text-foreground">{value}</dd></div>
                  ))}
                </dl>
              </>
            ) : (
              !failure && <EmptyState title="The response appears here">Fill in the form and send your first request.</EmptyState>
            )}
          </section>
          <section className="lg:col-span-2">
            <h2 className="mb-3 font-medium">The same request in your program</h2>
            <CodeExamples knowledgeBaseId={knowledgeBaseId ?? undefined} question={question || undefined} />
          </section>
          <section className="lg:col-span-2">
            <h2 className="font-medium">Let an AI agent add it to your code</h2>
            <p className="mt-1 mb-3 text-sm text-muted-foreground">
              Paste this prompt into Claude Code, Cursor or another agent. It contains the knowledge base chosen above, but not your key.
            </p>
            <AgentPrompt knowledgeBaseId={knowledgeBaseId ?? undefined} />
          </section>
        </div>
      )}
    </Page>
  );
}

function pretty(text: string) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
