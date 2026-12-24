"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { AdminList } from "@/components/admin-list";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SubscriptionBadge, SUBSCRIPTION_STATUSES, subscriptionLabel } from "@/components/developer/status";
import { OptionSelect } from "@/components/option-select";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import { useAdminList, type AdminSubscription } from "@/lib/admin-queries";
import { api, errorMessage } from "@/lib/api";
import { formatDate, formatMoney } from "@/lib/format";
import { keys, useApiMutation } from "@/lib/queries";

const ALL = "all";
const OPTIONS = [{ value: ALL, label: "All statuses" }, ...SUBSCRIPTION_STATUSES.map((value) => ({ value, label: subscriptionLabel(value) }))];

export function AdminSubscriptionsView() {
  const [{ status, page }, setShown] = useState({ status: ALL, page: 1 });
  const query = useAdminList("subscriptions", { page, status: status === ALL ? undefined : status });
  return (
    <Page title="Subscriptions">
      <div className="mb-4"><OptionSelect label="Status" options={OPTIONS} value={status} onChange={(s) => setShown({ status: s, page: 1 })} /></div>
      <AdminList
        query={query}
        page={page}
        onPage={(p) => setShown({ status, page: p })}
        empty="No subscriptions"
        columns={["User", { label: "Amount", numeric: true }, "Status", "Paid until", "Actions"]}
        row={(s) => <SubscriptionRow key={s.id} subscription={s} />}
      />
    </Page>
  );
}

function SubscriptionRow({ subscription: s }: { subscription: AdminSubscription }) {
  const path = `/admin/subscriptions/${s.id}`;
  const refresh = useApiMutation(() => api(`${path}/refresh`, { method: "POST" }), [keys.admin]);
  const cancel = useApiMutation((atOnce: boolean) => api(`${path}/cancel`, { method: "POST", body: { atOnce } }), [keys.admin]);
  const ended = ["cancelled", "completed", "expired"].includes(s.status);

  async function check() {
    try {
      await refresh.mutateAsync(undefined);
      toast.success("The subscription is up to date");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <TableRow>
      <TableCell>
        <Link href={`/admin/users/${s.userId}`} className="underline-offset-4 hover:underline">{s.email}</Link>
        <span className="block text-muted-foreground">{s.planName}{s.mode === "test" && " (test)"}</span>
        <span className="block font-mono text-xs text-muted-foreground">{s.razorpaySubscriptionId}</span>
      </TableCell>
      <TableCell className="text-right tabular-nums">{formatMoney(s.amount, s.currency)}</TableCell>
      <TableCell>
        <SubscriptionBadge status={s.status} />
        {s.cancelAtPeriodEnd && !ended && <span className="block text-xs text-muted-foreground">Ends after this period</span>}
      </TableCell>
      <TableCell className="whitespace-nowrap">{s.currentPeriodEnd ? formatDate(s.currentPeriodEnd) : "–"}</TableCell>
      <TableCell>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={refresh.isPending} onClick={check}>Check</Button>
          {!ended && !s.cancelAtPeriodEnd && (
            <ConfirmDialog
              trigger={<Button variant="outline" size="sm">Cancel</Button>}
              title="Cancel at the end of the paid period?"
              confirmLabel="Cancel subscription"
              busyLabel="Cancelling…"
              onConfirm={() => cancel.mutateAsync(false)}
            >
              {s.email} keeps {s.planName} until the paid period ends. Nothing more is charged.
            </ConfirmDialog>
          )}
          {!ended && (
            <ConfirmDialog
              trigger={<Button variant="ghost" size="sm">End now</Button>}
              title="End this subscription now?"
              confirmLabel="End now"
              busyLabel="Ending…"
              onConfirm={() => cancel.mutateAsync(true)}
            >
              {s.email} moves to Free at once. No money is paid back: refunds are made in the Razorpay dashboard.
            </ConfirmDialog>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}
