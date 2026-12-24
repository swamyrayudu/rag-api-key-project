"use client";

import { CheckIcon, CopyIcon, KeyRoundIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ApiKeyFormDialog } from "@/components/developer/api-key-form-dialog";
import { NewKeyDialog } from "@/components/developer/new-key-dialog";
import { ApiKeyStatus, isExpired } from "@/components/developer/status";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/api";
import { copyWhenReady } from "@/lib/copy";
import { formatDate, formatDateTime, formatNumber, plural } from "@/lib/format";
import { keys, useApiKeys, useApiMutation, useUsage } from "@/lib/queries";
import type { ApiKey } from "@/lib/types";

const REFRESH = [keys.apiKeys, keys.usage];

export function ApiKeysView() {
  const { data, error, refetch } = useApiKeys();
  const plan = useUsage().data?.plan;
  const [newKey, setNewKey] = useState<string | null>(null);
  const create = (
    <ApiKeyFormDialog trigger={<Button><PlusIcon /> Create API key</Button>} onCreated={setNewKey} />
  );
  const usable = data?.filter((k) => k.status !== "revoked").length ?? 0;
  return (
    <Page
      title="API keys"
      description={plan ? `${usable} of ${plural(plan.features.maxApiKeys, "key")} in your ${plan.name} plan. All keys share the request limits of your account.` : "All keys share the request limits of your account."}
      action={!!data?.length && create}
    >
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <ListSkeleton />
      ) : data.length === 0 ? (
        <EmptyState title="Create your first API key" action={create}>
          Your program sends the key with every request. Keep it secret, like a password.
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {data.map((k) => <KeyRow key={k.id} apiKey={k} onNewKey={setNewKey} />)}
        </ul>
      )}
      <NewKeyDialog apiKey={newKey} onClose={() => setNewKey(null)} />
    </Page>
  );
}

function KeyRow({ apiKey: k, onNewKey }: { apiKey: ApiKey; onNewKey: (key: string) => void }) {
  const path = `/api-keys/${k.id}`;
  const setStatus = useApiMutation((status: "active" | "disabled") => api(path, { method: "PATCH", body: { status } }), REFRESH);
  const regenerate = useApiMutation(() => api<{ key: string }>(`${path}/regenerate`, { method: "POST" }), REFRESH);
  const revoke = useApiMutation(() => api(`${path}/revoke`, { method: "POST" }), REFRESH);
  const remove = useApiMutation(() => api(path, { method: "DELETE" }), REFRESH);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const revoked = k.status === "revoked";
  const small = { variant: "outline", size: "sm" } as const;

  async function copyKey() {
    setCopying(true);
    const key = api<{ key: string }>(`${path}/reveal`, { method: "POST" }).then((r) => r.key);
    const done = copyWhenReady(key);
    try {
      const value = await key;
      if (!(await done)) return onNewKey(value); // shows it, to be copied by hand
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setCopying(false);
    }
  }

  async function toggle() {
    try {
      await setStatus.mutateAsync(k.status === "active" ? "disabled" : "active");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <li className="space-y-3 px-4 py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <KeyRoundIcon className="hidden size-4 text-muted-foreground sm:block" aria-hidden />
        <span className="min-w-0 font-medium break-words">{k.name}</span>
        <span className="flex items-center gap-2">
          <code className="font-mono text-xs text-muted-foreground">{k.keyPrefix}…</code>
          {!revoked && (
            <Button {...small} disabled={copying} onClick={copyKey}>
              {copied ? <CheckIcon /> : <CopyIcon />}
              <span aria-live="polite">{copied ? "Copied" : "Copy key"}</span>
            </Button>
          )}
        </span>
        <span className="sm:ml-auto"><ApiKeyStatus apiKey={k} /></span>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground [&_dd]:text-foreground [&>div]:flex [&>div]:gap-1.5">
        <div><dt>Requests this month</dt><dd>{formatNumber(k.requestsThisMonth)}</dd></div>
        <div><dt>Last used</dt><dd>{k.lastUsedAt ? formatDateTime(k.lastUsedAt) : "Never"}</dd></div>
        <div><dt>Created</dt><dd>{formatDate(k.createdAt)}</dd></div>
        {k.expiresAt && <div><dt>{isExpired(k) ? "Expired" : "Expires"}</dt><dd>{formatDate(k.expiresAt)}</dd></div>}
      </dl>
      <div className="flex flex-wrap gap-2">
        {!revoked && (
          <>
            <ApiKeyFormDialog apiKey={k} trigger={<Button {...small}>Edit</Button>} />
            <Button {...small} disabled={setStatus.isPending} onClick={toggle}>{k.status === "active" ? "Disable" : "Enable"}</Button>
            <ConfirmDialog
              trigger={<Button {...small}>Regenerate</Button>}
              title={`Replace the key "${k.name}"?`}
              confirmLabel="Replace key"
              busyLabel="Replacing…"
              onConfirm={async () => onNewKey((await regenerate.mutateAsync(undefined)).key)}
            >
              The old key stops working at once. Programs that use it need the new one.
            </ConfirmDialog>
            <ConfirmDialog
              trigger={<Button {...small}>Revoke</Button>}
              title={`Revoke the key "${k.name}"?`}
              confirmLabel="Revoke key"
              busyLabel="Revoking…"
              onConfirm={() => revoke.mutateAsync(undefined)}
            >
              It stops working at once and can never be used again. To switch it off for a while, disable it instead.
            </ConfirmDialog>
          </>
        )}
        <ConfirmDialog
          trigger={<Button variant="ghost" size="sm">Delete</Button>}
          title={`Delete the key "${k.name}"?`}
          confirmLabel="Delete key"
          onConfirm={() => remove.mutateAsync(undefined)}
        >
          It stops working at once and disappears from this list. Its requests still count towards your limits.
        </ConfirmDialog>
      </div>
    </li>
  );
}
