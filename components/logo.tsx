import { cn } from "@/lib/utils";

/** Lines of text with one highlighted: the passage that answers the question. */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5 font-semibold tracking-tight", className)}>
      <svg viewBox="0 0 24 24" className="size-6 shrink-0" aria-hidden>
        <rect width="24" height="24" rx="6" className="fill-primary" />
        <rect x="5" y="6" width="14" height="2" rx="1" className="fill-primary-foreground/50" />
        <rect x="5" y="10" width="11" height="4" rx="1" className="fill-highlight" />
        <rect x="5" y="16" width="14" height="2" rx="1" className="fill-primary-foreground/50" />
      </svg>
      RAGFlow
    </span>
  );
}
