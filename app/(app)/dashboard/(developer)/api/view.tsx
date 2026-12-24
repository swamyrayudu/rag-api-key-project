"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { AgentPrompt } from "@/components/developer/agent-prompt";
import { QuotaMeters } from "@/components/developer/quota-meters";
import { RequestTable } from "@/components/developer/request-table";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { buttonVariants } from "@/components/ui/button";
import { formatDate, formatNumber } from "@/lib/format";
import { useBilling, useUsage } from "@/lib/queries";

const DESCRIPTION = "Use your knowledge bases from your own programs.";

export function ApiOverviewView() {
  const usage = useUsage();
  const billing = useBilling().data;
  if (usage.error) {
    return <Page title="API overview"><LoadError error={usage.error} retry={() => void usage.refetch()} /></Page>;
  }
  if (!usage.data) return <Page title="API overview" description={DESCRIPTION}><ListSkeleton /></Page>;

  const { plan, quota, requestsToday, apiKeyCount, recentRequests } = usage.data;
  const renewal = billing?.subscription?.nextBillingAt;
  const canUpgrade = plan.slug === "free" && billing?.canBuy;
  const facts: { label: string; value: ReactNode; href: string }[] = [
    { label: canUpgrade ? "Current plan, upgrade to Pro" : "Current plan", value: plan.name, href: "/dashboard/billing" },
    { label: "Requests today (UTC)", value: formatNumber(requestsToday), href: "/dashboard/usage" },
    { label: `API keys of ${plan.features.maxApiKeys}`, value: apiKeyCount, href: "/dashboard/api-keys" },
    ...(plan.slug === "free"
      ? []
      : [{
          label: renewal ? "Renews on" : "Pro ends on",
          value: renewal ? formatDate(renewal) : usage.data.until ? formatDate(usage.data.until) : "Not planned",
          href: "/dashboard/billing",
        }]),
  ];

  return (
    <Page
      title="API overview"
      description={DESCRIPTION}
      action={<Link href="/docs" className={buttonVariants({ variant: "outline" })}>Read the documentation</Link>}
    >
      <div className="space-y-10">
        <ul className="grid divide-y overflow-hidden rounded-xl border bg-card sm:auto-cols-fr sm:grid-flow-col sm:divide-x sm:divide-y-0">
          {facts.map((f) => (
            <li key={f.label}>
              <Link href={f.href} className="block px-5 py-4 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring">
                <span className="block text-2xl font-semibold">{f.value}</span>
                <span className="text-sm text-muted-foreground">{f.label}</span>
              </Link>
            </li>
          ))}
        </ul>
        <section>
          <h2 className="mb-3 font-medium">Request limits</h2>
          <QuotaMeters quota={quota} />
        </section>
        <section>
          <h2 className="font-medium">Let an AI agent add it to your code</h2>
          <p className="mt-1 mb-3 text-sm text-muted-foreground">Paste this prompt into Claude Code, Cursor or another agent.</p>
          <AgentPrompt />
        </section>
        <section>
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="font-medium">Recent requests</h2>
            <Link href="/dashboard/logs" className="text-sm text-muted-foreground underline-offset-4 hover:underline">See all</Link>
          </div>
          {recentRequests.length > 0 ? (
            <RequestTable logs={recentRequests} />
          ) : apiKeyCount === 0 ? (
            <EmptyState title="No API key yet" action={<Link href="/dashboard/api-keys" className={buttonVariants()}>Create an API key</Link>}>
              A key lets your program ask questions about your documents.
            </EmptyState>
          ) : (
            <EmptyState title="No requests yet" action={<Link href="/dashboard/playground" className={buttonVariants()}>Try it in the playground</Link>}>
              Requests made with your API keys appear here.
            </EmptyState>
          )}
        </section>
      </div>
    </Page>
  );
}
