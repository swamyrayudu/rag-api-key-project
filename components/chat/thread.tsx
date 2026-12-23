"use client";

import { LoaderCircleIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { Answer } from "@/components/chat/answer";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api";
import type { Message } from "@/lib/types";

/** Saved messages, plus the question that is being answered right now (or that just failed). */
export function Thread({ messages, pendingQuestion, typedAnswer = "", error, onRetry }: {
  messages: Message[];
  pendingQuestion?: string;
  /** The part of the answer that is on screen so far. */
  typedAnswer?: string;
  error: unknown;
  onRetry: () => void;
}) {
  // Follow the answer down the page, unless the person scrolled up to read something.
  const following = useRef(true);
  useEffect(() => {
    const onScroll = () => {
      const page = document.documentElement;
      following.current = page.scrollHeight - window.scrollY - window.innerHeight < 80;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (pendingQuestion) following.current = true;
  }, [pendingQuestion]);
  useEffect(() => {
    if (following.current) window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [messages.length, pendingQuestion, typedAnswer, error]);

  return (
    <div className="space-y-8" aria-live="polite" aria-busy={Boolean(pendingQuestion && !error)}>
      {messages.map((m) => (m.role === "user" ? <Question key={m.id}>{m.content}</Question> : <Answer key={m.id} id={m.id} content={m.content} sources={m.sources} />))}
      {pendingQuestion && (
        <>
          <Question>{pendingQuestion}</Question>
          {error ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
              <span>{errorMessage(error)}</span>
              <Button size="sm" variant="outline" onClick={onRetry}>Try again</Button>
            </div>
          ) : typedAnswer ? (
            <Answer id="typing" content={typedAnswer} sources={[]} typing />
          ) : (
            <p className="flex items-center gap-2 text-muted-foreground">
              <LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
              Searching your documents…
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Question({ children }: { children: string }) {
  return (
    <p className="ml-auto w-fit max-w-[85%] rounded-xl bg-secondary px-4 py-2.5 whitespace-pre-wrap break-words text-secondary-foreground">
      {children}
    </p>
  );
}
