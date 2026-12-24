"use client";

import { useState } from "react";
import { RequestTable } from "@/components/developer/request-table";
import { OptionSelect } from "@/components/option-select";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { plural } from "@/lib/format";
import { useApiKeys, useRequestLogs } from "@/lib/queries";
import { cn } from "@/lib/utils";

const ALL = "all";
const RESULTS = [
  { value: ALL, label: "All results" },
  { value: "success", label: "Succeeded" },
  { value: "failed", label: "Failed" },
];

export function LogsView() {
  const [status, setStatus] = useState(ALL);
  const [apiKeyId, setApiKeyId] = useState(ALL);
  const apiKeys = useApiKeys().data ?? [];
  const filter = { status: status === ALL ? undefined : status, apiKeyId: apiKeyId === ALL ? undefined : apiKeyId };
  const { data, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage, isPlaceholderData } = useRequestLogs(filter);
  const logs = data?.pages.flatMap((p) => p.logs) ?? [];
  const keyOptions = [{ value: ALL, label: "All API keys" }, ...apiKeys.map((k) => ({ value: k.id, label: k.name }))];
  const historyDays = data?.pages[0]?.historyDays;

  return (
    <Page
      title="Request logs"
      description={`Questions and answers are never saved here.${historyDays ? ` Your plan shows the last ${plural(historyDays, "day")}.` : ""}`}
    >
      <div className="mb-4 flex flex-wrap gap-3">
        <OptionSelect label="Result" options={RESULTS} value={status} onChange={setStatus} />
        <OptionSelect label="API key" options={keyOptions} value={apiKeyId} onChange={setApiKeyId} />
      </div>
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <ListSkeleton rows={6} />
      ) : logs.length === 0 ? (
        <EmptyState title="No requests found">
          {filter.status || filter.apiKeyId ? "Try other filters." : "Requests made with your API keys appear here."}
        </EmptyState>
      ) : (
        <div className={cn("space-y-4", isPlaceholderData && "opacity-60")}>
          <RequestTable logs={logs} />
          {hasNextPage && (
            <Button variant="outline" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
              {isFetchingNextPage ? "Loading…" : "Show older requests"}
            </Button>
          )}
        </div>
      )}
    </Page>
  );
}
