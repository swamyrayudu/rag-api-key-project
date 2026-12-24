"use client";

import { useState } from "react";
import { AdminList } from "@/components/admin-list";
import { Status, type Tone } from "@/components/developer/status";
import { OptionSelect } from "@/components/option-select";
import { Page } from "@/components/page";
import { TableCell, TableRow } from "@/components/ui/table";
import { useAdminList, type AdminWebhookEvent } from "@/lib/admin-queries";
import { formatDateTime } from "@/lib/format";

const ALL = "all";
const STATUS: Record<AdminWebhookEvent["processingStatus"], [Tone, string]> = {
  processed: ["good", "Processed"],
  failed: ["bad", "Failed"],
  received: ["waiting", "Received"],
  ignored: ["off", "Not relevant"],
};
const OPTIONS = [{ value: ALL, label: "All events" }, ...Object.entries(STATUS).map(([value, [, label]]) => ({ value, label }))];

export function AdminWebhooksView() {
  const [{ status, page }, setShown] = useState({ status: ALL, page: 1 });
  const query = useAdminList("webhook-events", { page, status: status === ALL ? undefined : status });
  return (
    <Page title="Webhook events" description="Messages from Razorpay. It sends failed ones again for 24 hours, and a daily job checks every open subscription.">
      <div className="mb-4"><OptionSelect label="Status" options={OPTIONS} value={status} onChange={(s) => setShown({ status: s, page: 1 })} /></div>
      <AdminList
        query={query}
        page={page}
        onPage={(p) => setShown({ status, page: p })}
        empty="No webhook events"
        columns={["Received", "Event", "Status", { label: "Tries", numeric: true }, "Subscription"]}
        row={(e) => (
          <TableRow key={e.id}>
            <TableCell className="whitespace-nowrap">{formatDateTime(e.receivedAt)}</TableCell>
            <TableCell>
              {e.eventType}
              <span className="block font-mono text-xs text-muted-foreground">{e.providerEventId}</span>
            </TableCell>
            <TableCell>
              <Status tone={STATUS[e.processingStatus][0]}>{STATUS[e.processingStatus][1]}</Status>
              {e.error && <span className="block max-w-sm text-xs break-words text-muted-foreground">{e.error}</span>}
            </TableCell>
            <TableCell className="text-right tabular-nums">{e.attempts}</TableCell>
            <TableCell className="font-mono text-xs">{e.razorpaySubscriptionId ?? "–"}</TableCell>
          </TableRow>
        )}
      />
    </Page>
  );
}
