import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { FREE_KEY_LIMITS } from "@/backend/src/config/constants.ts";
import { AgentPrompt } from "@/components/developer/agent-prompt";
import { CodeExamples } from "@/components/developer/code-examples";
import { Logo } from "@/components/logo";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { API_ERRORS } from "@/lib/api-errors";
import { PlanLimits } from "./plan-limits";

export const metadata: Metadata = {
  title: "API documentation",
  description: "Ask questions about your documents from your own programs.",
};

const SECTIONS = [
  ["start", "Get started"],
  ["ai-agent", "Use an AI agent"],
  ["authentication", "Authentication"],
  ["query", "Ask a question"],
  ["limits", "Limits"],
  ["errors", "Errors"],
  ["retries", "Retries"],
] as const;

const SUCCESS = `{
  "success": true,
  "requestId": "req_5f0c1f4e-6f0a-4a52-9a55-0f2f7d1c8c11",
  "answer": "The warranty lasts 24 months [1].",
  "sources": [
    {
      "citation": 1,
      "documentId": "0b1c6c1e-7f1d-4c53-9f6e-3b0a4f1f2a77",
      "filename": "laptop-manual.pdf",
      "pageNumber": 12,
      "excerpt": "The warranty covers parts and labour for 24 months.",
      "similarity": 0.83
    }
  ]
}`;
const LIMITED = `{
  "success": false,
  "requestId": "req_0d7f6b0c-2a41-4f0b-8d2e-5b6c7d8e9f10",
  "error": {
    "code": "QUOTA_EXCEEDED",
    "message": "Your monthly API request limit has been reached."
  },
  "usage": {
    "used": 1000,
    "limit": 1000,
    "remaining": 0,
    "resetAt": "2027-01-01T00:00:00.000Z"
  },
  "upgradeUrl": "https://yourdomain.com/dashboard/billing"
}`;

export default function DocsPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-8">
      <header className="flex items-center justify-between gap-4 border-b py-4">
        <Link href="/dashboard/api" aria-label="RAGFlow dashboard"><Logo /></Link>
        <Link href="/dashboard/api-keys" className="text-sm underline-offset-4 hover:underline">Get an API key</Link>
      </header>
      <div className="gap-12 lg:grid lg:grid-cols-[12rem_minmax(0,1fr)]">
        <nav aria-label="On this page" className="hidden py-10 lg:block">
          <ul className="sticky top-10 space-y-2 text-sm">
            {SECTIONS.map(([id, title]) => (
              <li key={id}><a href={`#${id}`} className="text-muted-foreground hover:text-foreground">{title}</a></li>
            ))}
          </ul>
        </nav>
        <main className="max-w-3xl space-y-14 py-10">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">API documentation</h1>
            <p className="mt-3 text-lg text-muted-foreground">
              Send a question, get an answer from your own PDFs, with the page each part comes from.
            </p>
          </div>
          <Section id="start" title="Get started">
            <ol className="list-decimal space-y-2 pl-5">
              <li>Create a <A href="/knowledge-bases">knowledge base</A> and upload your PDFs. Wait until they are processed.</li>
              <li>Create an <A href="/dashboard/api-keys">API key</A> and copy it.</li>
              <li>
                Find the ID of your knowledge base: it is the last part of its address, and the{" "}
                <A href="/dashboard/playground">playground</A> shows it too.
              </li>
              <li>Send your first request:</li>
            </ol>
            <CodeExamples />
          </Section>
          <Section id="ai-agent" title="Use an AI agent">
            <p>
              Do you write code with an AI agent, such as Claude Code or Cursor? Copy this prompt, open your project and paste it.
              It contains everything on this page that the agent needs.
            </p>
            <AgentPrompt open />
            <p>
              Put your key into your project&apos;s environment settings yourself, as <Code>ASKDOC_API_KEY</Code>. Do not paste it
              into the chat with the agent.
            </p>
          </Section>
          <Section id="authentication" title="Authentication">
            <p>Send your key with every request in the <Code>Authorization</Code> header:</p>
            <Block>Authorization: Bearer YOUR_API_KEY</Block>
            <p>
              Keep the key on your server. Anyone who has it can use your account, so never put it into a website, an app or a
              public repository. If a key got out, replace it with <b>Regenerate</b>. The old one stops working at once.
            </p>
          </Section>
          <Section id="query" title="Ask a question">
            <Block>POST /api/v1/rag/query</Block>
            <Table>
              <thead><tr><TableHead>Field</TableHead><TableHead>Type</TableHead><TableHead>Meaning</TableHead></tr></thead>
              <tbody>
                <TableRow><TableCell><Code>question</Code></TableCell><TableCell>text</TableCell><TableCell>1 to 2,000 characters.</TableCell></TableRow>
                <TableRow><TableCell><Code>knowledgeBaseId</Code></TableCell><TableCell>UUID</TableCell><TableCell>The knowledge base to search. It must belong to your account.</TableCell></TableRow>
              </tbody>
            </Table>
            <p>
              Every question stands alone: earlier questions are not remembered. A number in square brackets in the answer points
              to the entry in <Code>sources</Code> with the same <Code>citation</Code>.
            </p>
            <Block label="Example response">{SUCCESS}</Block>
          </Section>
          <Section id="limits" title="Limits">
            <p>Three limits apply at the same time. They belong to your account, so more keys do not give more requests.</p>
            <PlanLimits />
            <p>
              On the Free plan, one key can make up to {FREE_KEY_LIMITS.minute} requests a minute, {FREE_KEY_LIMITS.week} a week and{" "}
              {FREE_KEY_LIMITS.month} a month. On paid plans, one key can use everything your plan includes.
            </p>
            <ul className="list-disc space-y-2 pl-5">
              <li>The minute is a moving window: it always looks at the last 60 seconds.</li>
              <li>The week starts on Monday at 00:00 UTC, the month on its first day at 00:00 UTC.</li>
              <li>Refused requests do not count. If our side fails (status 500 and above), the request is given back to your week and month.</li>
              <li>You are never charged for extra requests.</li>
            </ul>
            <p>Every counted answer tells you where you stand, for the limit that will run out first:</p>
            <Table>
              <thead><tr><TableHead>Header</TableHead><TableHead>Meaning</TableHead></tr></thead>
              <tbody>
                <TableRow><TableCell><Code>X-RateLimit-Limit</Code></TableCell><TableCell>Requests allowed</TableCell></TableRow>
                <TableRow><TableCell><Code>X-RateLimit-Remaining</Code></TableCell><TableCell>Requests left</TableCell></TableRow>
                <TableRow><TableCell><Code>X-RateLimit-Reset</Code></TableCell><TableCell>When there is room again, as Unix time in seconds</TableCell></TableRow>
                <TableRow><TableCell><Code>Retry-After</Code></TableCell><TableCell>Seconds to wait, only with status 429 and 503</TableCell></TableRow>
              </tbody>
            </Table>
            <Block label="Response when a limit is reached (status 429)">{LIMITED}</Block>
          </Section>
          <Section id="errors" title="Errors">
            <p>
              Failed requests have <Code>&quot;success&quot;: false</Code> and an <Code>error</Code> with a <Code>code</Code> for your
              program and a <Code>message</Code> for people. Please send us the <Code>requestId</Code> when you ask for help.
            </p>
            <Table>
              <thead><tr><TableHead>Status</TableHead><TableHead>Code</TableHead><TableHead>Meaning</TableHead><TableHead>What to do</TableHead></tr></thead>
              <tbody>
                {API_ERRORS.map(([status, code, meaning, action]) => (
                  <TableRow key={code}><TableCell>{status}</TableCell><TableCell><Code>{code}</Code></TableCell><TableCell>{meaning}</TableCell><TableCell>{action}</TableCell></TableRow>
                ))}
              </tbody>
            </Table>
          </Section>
          <Section id="retries" title="Retries">
            <p>
              After status 429, 500 or 503, wait and send the request again. Wait longer after each failure, and at least as long
              as <Code>Retry-After</Code> says.
            </p>
            <p>
              If the connection breaks, you cannot know whether the request was counted. Send a value of your own in the{" "}
              <Code>Idempotency-Key</Code> header, for example a new UUID per question. A repeat with the same value within 24 hours
              gets the first answer again and does not count towards your week and month. If the first request failed or still
              runs, the repeat is answered and counted like a new one.
            </p>
            <Block>Idempotency-Key: 3f1c9f0e-8a43-4a0c-9f53-2f6f6d1f7c55</Block>
          </Section>
        </main>
      </div>
    </div>
  );
}

const Section = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section id={id} className="scroll-mt-8 space-y-4 leading-7">
    <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
    {children}
  </section>
);
const A = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="underline underline-offset-4">{children}</Link>
);
const Code = ({ children }: { children: ReactNode }) => (
  <code className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[0.85em]">{children}</code>
);
const Block = ({ label, children }: { label?: string; children: string }) => (
  <div>
    {label && <p className="mb-2 text-sm text-muted-foreground">{label}</p>}
    <pre tabIndex={0} aria-label={label ?? "Code"} className="overflow-x-auto rounded-xl border bg-card p-4 font-mono text-[0.8125rem] leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring"><code>{children}</code></pre>
  </div>
);
