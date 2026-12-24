"use client";

import Link from "next/link";
import { Notice } from "@/components/developer/notice";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { useAdminOverview, type AdminOverview } from "@/lib/admin-queries";
import { formatDate, formatNumber } from "@/lib/format";

export function AdminOverviewView() {
  const { data, error, refetch } = useAdminOverview();
  if (error) return <Page title="Administration"><LoadError error={error} retry={() => void refetch()} /></Page>;
  if (!data) return <Page title="Administration"><ListSkeleton /></Page>;
  const facts = [
    { label: `Users, ${formatNumber(data.users.suspended)} suspended`, value: data.users.total, href: "/admin/users" },
    { label: "Usable API keys", value: data.apiKeys, href: "/admin/users" },
    { label: "API requests this month", value: data.requests.month, href: "/admin/users" },
    { label: "API requests today (UTC)", value: data.requests.today, href: "/admin/users" },
    { label: "Active subscriptions", value: data.subscriptions.active, href: "/admin/subscriptions" },
    { label: "Subscriptions with a payment problem", value: data.subscriptions.withProblem, href: "/admin/subscriptions" },
    { label: "Failed payments this month", value: data.failedPaymentsThisMonth, href: "/admin/payments" },
    { label: "Failed webhook events", value: data.failedWebhooks, href: "/admin/webhooks" },
  ];
  return (
    <Page title="Administration">
      <div className="space-y-10">
        {data.mode === "test" && <Notice>Payments run in test mode. Subscriptions here are not real income.</Notice>}
        <ul className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {facts.map((f) => (
            <li key={f.label} className="bg-card">
              <Link href={f.href} className="block h-full px-5 py-4 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring">
                <span className="block text-2xl font-semibold">{formatNumber(f.value)}</span>
                <span className="text-sm text-muted-foreground">{f.label}</span>
              </Link>
            </li>
          ))}
        </ul>
        <section>
          <h2 className="font-medium">Gemini usage</h2>
          <p className="mt-1 mb-3 text-sm text-muted-foreground">Website and API together, last 30 days. Google&apos;s own limits are shown in Google AI Studio.</p>
          <GeminiUsage usage={data.geminiUsage} />
        </section>
      </div>
    </Page>
  );
}

function GeminiUsage({ usage }: { usage: AdminOverview["geminiUsage"] }) {
  if (usage.length === 0) return <EmptyState title="No Gemini requests yet">Requests appear here after the first question or upload.</EmptyState>;
  return (
    <Table>
      <thead>
        <tr>
          <TableHead>Day (UTC)</TableHead>
          <TableHead>Model</TableHead>
          <TableHead className="text-right">Requests</TableHead>
          <TableHead className="text-right">Input tokens</TableHead>
          <TableHead className="text-right">Output tokens</TableHead>
        </tr>
      </thead>
      <tbody>
        {usage.map((u) => (
          <TableRow key={u.usageDate + u.model}>
            <TableCell className="whitespace-nowrap">{formatDate(u.usageDate)}</TableCell>
            <TableCell className="font-mono text-xs">{u.model}</TableCell>
            {[u.requests, u.inputTokens, u.outputTokens].map((n, i) => (
              <TableCell key={i} className="text-right tabular-nums">{formatNumber(n)}</TableCell>
            ))}
          </TableRow>
        ))}
      </tbody>
    </Table>
  );
}
