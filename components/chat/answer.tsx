"use client";

import Markdown from "react-markdown";
import type { Source } from "@/lib/types";

const CITATION = "#source-";
const CITATION_MARK =
  "mx-0.5 rounded bg-highlight px-1.5 py-0.5 text-xs font-medium text-highlight-foreground tabular-nums";

/** Turns [1] and [2, 3] into links that the renderer below draws as highlighter marks. */
function linkCitations(text: string, isKnown: (citation: number) => boolean) {
  return text.replace(/\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g, (whole, list: string) => {
    const numbers = list.split(",").map(Number).filter(isKnown);
    return numbers.length > 0 ? numbers.map((n) => `[${n}](${CITATION}${n})`).join("") : whole;
  });
}

/** While typing, the sources are not known yet: citations are drawn, but link nowhere until the answer is complete. */
export function Answer({ id, content, sources, typing = false }: {
  id: string;
  content: string;
  sources: Source[];
  typing?: boolean;
}) {
  const anchor = (n: number) => `source-${id}-${n}`;
  const text = typing
    ? linkCitations(content.replace(/\[[\d,\s]*$/, ""), () => true) // hides a half-typed "[1"
    : linkCitations(content, (n) => sources.some((s) => s.citation === n));
  return (
    <div>
      <div
        data-typing={typing || undefined}
        className="space-y-3 leading-7 break-words [&_code]:font-mono [&_code]:text-sm [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_ul]:list-disc [&_ul]:pl-6"
      >
        <Markdown
          // A malicious PDF could make the AI output an image whose address leaks data. Never load any.
          disallowedElements={["img"]}
          components={{
            a: ({ href, children }) => {
              if (!href?.startsWith(CITATION)) {
                return <a href={href} target="_blank" rel="noopener noreferrer" className="underline">{children}</a>;
              }
              if (typing) return <span className={CITATION_MARK}>{children}</span>;
              const source = sources.find((s) => s.citation === Number(href.slice(CITATION.length)));
              return (
                <a
                  href={`#${anchor(source?.citation ?? 0)}`}
                  title={source && `${source.filename}, page ${source.pageNumber}`}
                  aria-label={`Source ${source?.citation}`}
                  className={`${CITATION_MARK} outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring`}
                >
                  {children}
                </a>
              );
            },
          }}
        >
          {text}
        </Markdown>
      </div>
      {sources.length > 0 && (
        <ol aria-label="Sources" className="mt-5 space-y-2">
          {sources.map((s) => (
            <li
              key={s.citation}
              id={anchor(s.citation)}
              className="scroll-mt-20 rounded-lg border bg-card px-4 py-3 text-sm target:border-highlight target:ring-2 target:ring-highlight"
            >
              <p className="flex items-baseline gap-2">
                <span className="rounded bg-highlight px-1.5 text-xs font-medium text-highlight-foreground tabular-nums">{s.citation}</span>
                <span className="min-w-0 truncate font-medium" title={s.filename}>{s.filename}</span>
                <span className="shrink-0 text-muted-foreground">page {s.pageNumber}</span>
              </p>
              <p className="mt-1.5 line-clamp-3 text-muted-foreground">{s.excerpt}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
