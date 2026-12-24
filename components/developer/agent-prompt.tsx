"use client";

import { ChevronRightIcon } from "lucide-react";
import { CopyButton } from "@/components/developer/copy-button";
import { agentPrompt } from "@/lib/agent-prompt";
import { useOrigin } from "@/lib/use-origin";

/** A prompt that lets an AI coding agent build the API into the developer's own project. */
export function AgentPrompt({ knowledgeBaseId, open }: { knowledgeBaseId?: string; open?: boolean }) {
  const prompt = agentPrompt(useOrigin(), knowledgeBaseId);
  return (
    <div className="relative rounded-xl border bg-card">
      <details open={open} className="group">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-xl py-2 pr-36 pl-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon className="size-4 shrink-0 transition-transform group-open:rotate-90" />
          Prompt for your AI agent
        </summary>
        <pre tabIndex={0} aria-label="Prompt for your AI agent" className="max-h-96 overflow-y-auto border-t p-4 font-mono text-[0.8125rem] leading-6 break-words whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring">{prompt}</pre>
      </details>
      <span className="absolute top-2 right-2"><CopyButton text={prompt} label="Copy prompt" /></span>
    </div>
  );
}
