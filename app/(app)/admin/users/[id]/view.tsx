"use client";

import { use } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { QuotaMeters } from "@/components/developer/quota-meters";
import { ApiKeyStatus, Status, SubscriptionBadge } from "@/components/developer/status";
import { ListSkeleton, LoadError, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useAdminUser } from "@/lib/admin-queries";
import { api, errorMessage } from "@/lib/api";
import { formatDate, formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { keys, useApiMutation } from "@/lib/queries";

export function AdminUserView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, refetch } = useAdminUser(id);
  const setStatus = useApiMutation((status: "active" | "suspended") => api(`/admin/users/${id}`, { method: "PATCH", body: { status } }), [keys.admin]);
  const revoke = useApiMutation((keyId: string) => api(`/admin/users/${id}/api-keys/${keyId}/revoke`, { method: "POST" }), [keys.admin]);
  if (error) return <Page title="User"><LoadError error={error} retry={() => void refetch()} /></Page>;
  if (!data) return <Page title="User"><ListSkeleton /></Page>;
  const { user, planName, until, quota, apiKeys, subscriptions } = data;

  async function reactivate() {
    try {
      await setStatus.mutateAsync("active");
      toast.success("The account is active again");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  return (
    <Page
      title={user.name}
      description={`${user.email}, joined ${formatDate(user.createdAt)}`}
      action={
        user.role !== "admin" &&
        (user.status === "suspended" ? (
          <Button disabled={setStatus.isPending} onClick={reactivate}>Reactivate account</Button>
        ) : (
          <ConfirmDialog
            trigger={<Button variant="destructive">Suspend account</Button>}
            title={`Suspend ${user.name}?`}
            confirmLabel="Suspend account"
            busyLabel="Suspending…"
            onConfirm={() => setStatus.mutateAsync("suspended")}
          >
            They cannot sign in, and all their API keys stop working at once. This does not cancel a subscription: do that
            separately, or they keep paying.
          </ConfirmDialog>
        ))
      }
    >
      <div className="space-y-10">
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Status tone={user.status === "active" ? "good" : "bad"}>{user.status === "active" ? "Active" : "Suspended"}</Status>
          <span>{planName} plan{until && `, paid until ${formatDate(until)}`}</span>
          {user.role === "admin" && <span>Administrator</span>}
        </div>
        <section>
          <h2 className="mb-3 font-medium">Request limits</h2>
          <QuotaMeters quota={quota} />
        </section>
        <section>
          <h2 className="mb-3 font-medium">API keys</h2>
          {apiKeys.length === 0 ? <p className="text-sm text-muted-foreground">No API keys.</p> : (
            <ul className="divide-y rounded-xl border bg-card">
              {apiKeys.map((k) => (
                <li key={k.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="font-medium break-words">{k.name} <code className="font-mono text-xs font-normal text-muted-foreground">{k.keyPrefix}…</code></p>
                    <p className="text-sm text-muted-foreground">
                      {formatNumber(k.requestsThisMonth)} requests this month, last used {k.lastUsedAt ? formatDateTime(k.lastUsedAt) : "never"}
                    </p>
                  </div>
                  <ApiKeyStatus apiKey={k} />
                  {k.status !== "revoked" && (
                    <ConfirmDialog
                      trigger={<Button variant="outline" size="sm">Revoke</Button>}
                      title={`Revoke the key "${k.name}"?`}
                      confirmLabel="Revoke key"
                      busyLabel="Revoking…"
                      onConfirm={() => revoke.mutateAsync(k.id)}
                    >
                      It stops working at once and can never be used again.
                    </ConfirmDialog>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h2 className="mb-3 font-medium">Subscriptions</h2>
          {subscriptions.length === 0 ? <p className="text-sm text-muted-foreground">No subscriptions.</p> : (
            <ul className="divide-y rounded-xl border bg-card">
              {subscriptions.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
                  <span className="flex-1 basis-56">{s.planName}, {formatMoney(s.amount, s.currency)} a month{s.mode === "test" && " (test)"}</span>
                  <code className="font-mono text-xs text-muted-foreground">{s.razorpaySubscriptionId}</code>
                  <SubscriptionBadge status={s.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Page>
  );
}
