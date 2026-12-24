"use client";

import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import { groupUsage, type Grouping } from "@/components/developer/usage-grouping";
import { QuotaMeters } from "@/components/developer/quota-meters";
import { OptionSelect } from "@/components/option-select";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { formatNumber, plural } from "@/lib/format";
import { useAnalytics, useUsage } from "@/lib/queries";
import { cn } from "@/lib/utils";

const loading = () => <Skeleton className="h-64 w-full" />;
// The chart library is large, so it loads only on this page and after the numbers are visible.
const RequestsChart = dynamic(() => import("@/components/developer/usage-charts").then((m) => m.RequestsChart), { ssr: false, loading });
const DurationChart = dynamic(() => import("@/components/developer/usage-charts").then((m) => m.DurationChart), { ssr: false, loading });

const PERIODS = [7, 30, 90];
const GROUPINGS: { value: Grouping; label: string }[] = [
  { value: "day", label: "Daily" },
  { value: "week", label: "Weekly" },
  { value: "month", label: "Monthly" },
];

export function UsageView() {
  const [days, setDays] = useState(30);
  const [grouping, setGrouping] = useState<Grouping>("day");
  const usage = useUsage();
  const analytics = useAnalytics(days);
  const error = usage.error ?? analytics.error;
  const title = "Usage";
  if (error) {
    return <Page title={title}><LoadError error={error} retry={() => { void usage.refetch(); void analytics.refetch(); }} /></Page>;
  }
  if (!usage.data || !analytics.data) return <Page title={title}><ListSkeleton /></Page>;

  const { daily, since, historyDays, perKey, days: shownDays } = analytics.data;
  const points = groupUsage(daily, since, shownDays, grouping);
  const sum = (pick: (p: (typeof daily)[number]) => number) => daily.reduce((n, p) => n + pick(p), 0);
  const [succeeded, failed, totalMs] = [sum((p) => p.succeeded), sum((p) => p.failed), sum((p) => p.totalMs)];
  const total = succeeded + failed;
  const periods = PERIODS.filter((p) => p <= historyDays).map((p) => ({ value: String(p), label: `Last ${p} days` }));
  const facts = [
    { label: "Requests", value: formatNumber(total) },
    { label: "Succeeded", value: total ? `${Math.floor((succeeded / total) * 100)}%` : "–" },
    { label: "Average response time", value: succeeded ? `${(totalMs / succeeded / 1000).toFixed(1)} s` : "–" },
  ];

  return (
    <Page title={title} description="Requests that reached the AI. Refused requests are in the request logs.">
      <div className="space-y-10">
        <section>
          <h2 className="mb-3 font-medium">Request limits</h2>
          <QuotaMeters quota={usage.data.quota} />
        </section>
        <section className="space-y-6">
          <div className="flex flex-wrap items-center gap-3">
            <OptionSelect label="Period" options={periods} value={String(shownDays)} onChange={(v) => setDays(Number(v))} />
            <OptionSelect label="Group by" options={GROUPINGS} value={grouping} onChange={(v) => setGrouping(v as Grouping)} />
            {historyDays < 90 && <p className="text-sm text-muted-foreground">Your plan shows the last {plural(historyDays, "day")}.</p>}
          </div>
          {total === 0 ? (
            <EmptyState title="No requests in this period">Requests made with your API keys appear here.</EmptyState>
          ) : (
            <div className={cn("space-y-6 transition-opacity", analytics.isPlaceholderData && "opacity-60")}>
              <dl className="grid divide-y overflow-hidden rounded-xl border bg-card sm:auto-cols-fr sm:grid-flow-col sm:divide-x sm:divide-y-0">
                {facts.map((f) => (
                  <div key={f.label} className="flex flex-col-reverse justify-end px-5 py-4">
                    <dt className="text-sm text-muted-foreground">{f.label}</dt>
                    <dd className="text-2xl font-semibold">{f.value}</dd>
                  </div>
                ))}
              </dl>
              <Panel title="Requests"><RequestsChart points={points} /></Panel>
              <Panel title="Average response time"><DurationChart points={points} /></Panel>
              <Panel title="Requests per API key">
                <ul className="space-y-3">
                  {perKey.map((k) => (
                    <li key={k.apiKeyId ?? "deleted"} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 text-sm">
                      <span className="truncate">{k.name ?? "Deleted keys"}</span>
                      <span className="tabular-nums">{formatNumber(k.requests)}</span>
                      <span className="col-span-2 h-2" aria-hidden>
                        <span className="block h-full min-w-1 rounded-r-sm bg-succeeded" style={{ width: `${(k.requests / perKey[0]!.requests) * 100}%` }} />
                      </span>
                    </li>
                  ))}
                </ul>
              </Panel>
              <details className="group">
                <summary className="w-fit cursor-pointer rounded-sm text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                  Show these numbers as a table
                </summary>
                <div className="mt-3">
                  <Table>
                    <thead>
                      <tr>
                        <TableHead>Period (UTC)</TableHead>
                        <TableHead className="text-right">Succeeded</TableHead>
                        <TableHead className="text-right">Failed</TableHead>
                        <TableHead className="text-right">Average time</TableHead>
                      </tr>
                    </thead>
                    <tbody>
                      {points.toReversed().map((p) => (
                        <TableRow key={p.key}>
                          <TableCell>{p.label}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatNumber(p.succeeded)}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatNumber(p.failed)}</TableCell>
                          <TableCell className="text-right tabular-nums">{p.averageMs === null ? "–" : `${formatNumber(p.averageMs)} ms`}</TableCell>
                        </TableRow>
                      ))}
                    </tbody>
                  </Table>
                </div>
              </details>
            </div>
          )}
        </section>
      </div>
    </Page>
  );
}

const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="rounded-xl border bg-card p-5">
    <h3 className="mb-4 text-sm font-medium">{title}</h3>
    {children}
  </section>
);
