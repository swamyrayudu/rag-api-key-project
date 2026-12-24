"use client";

import { useState } from "react";
import { CopyButton } from "@/components/developer/copy-button";
import { useOrigin } from "@/lib/use-origin";
import { cn } from "@/lib/utils";

type Language = "cURL" | "JavaScript" | "Python";
const LANGUAGES: Language[] = ["cURL", "JavaScript", "Python"];

function example(language: Language, origin: string, knowledgeBaseId: string, question: string): string {
  const url = `${origin}/api/v1/rag/query`;
  const body = JSON.stringify({ question, knowledgeBaseId }, null, 2);
  const indented = body.replaceAll("\n", "\n    ");
  if (language === "cURL") {
    return `curl -X POST ${url} \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${body.replaceAll("'", "'\\''")}'`;
  }
  if (language === "JavaScript") {
    return `const response = await fetch("${url}", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.ASKDOC_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify(${body.replaceAll("\n", "\n  ")}),
});

const result = await response.json();
if (!result.success) throw new Error(result.error.message);
console.log(result.answer);`;
  }
  return `import os
import requests

response = requests.post(
    "${url}",
    headers={"Authorization": f"Bearer {os.environ['ASKDOC_API_KEY']}"},
    json=${indented},
    timeout=60,
)

result = response.json()
if not result["success"]:
    raise RuntimeError(result["error"]["message"])
print(result["answer"])`;
}

/** The same request in three languages. Never contains a real key. */
export function CodeExamples({ knowledgeBaseId = "YOUR_KNOWLEDGE_BASE_ID", question = "How long is the warranty?" }: {
  knowledgeBaseId?: string;
  question?: string;
}) {
  const [language, setLanguage] = useState<Language>("cURL");
  const code = example(language, useOrigin(), knowledgeBaseId, question);
  return (
    <div className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-1 border-b p-2">
        {LANGUAGES.map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={l === language}
            onClick={() => setLanguage(l)}
            className={cn(
              "rounded-md px-2.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
              l === language ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {l}
          </button>
        ))}
        <span className="ml-auto"><CopyButton text={code} /></span>
      </div>
      <pre tabIndex={0} aria-label={`${language} example`} className="overflow-x-auto p-4 font-mono text-[0.8125rem] leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring"><code>{code}</code></pre>
    </div>
  );
}
