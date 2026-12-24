import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import { formatDateTime, formatNumber } from "@/lib/format";
import type { Quota, QuotaWindow } from "@/lib/types";
import { cn } from "@/lib/utils";

export const WINDOWS: { key: QuotaWindow; label: string }[] = [
  { key: "minute", label: "Last 60 seconds" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
];

export type QuotaLevel = "ok" | "warning" | "reached";
export const quotaLevel = ({ used, limit }: { used: number; limit: number }): QuotaLevel =>
  used >= limit ? "reached" : used >= limit * 0.8 ? "warning" : "ok";

/** The three limits side by side. All of them apply at the same time. */
export function QuotaMeters({ quota }: { quota: Quota }) {
  return (
    <ul className="grid divide-y rounded-xl border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      {WINDOWS.map(({ key, label }) => {
        const { used, limit, remaining, resetAt } = quota[key];
        const level = quotaLevel(quota[key]);
        const percent = Math.min(100, (used / limit) * 100);
        return (
          <li key={key} className="space-y-3 px-5 py-4">
            <p className="text-sm text-muted-foreground">{label}</p>
            <p>
              <span className="text-2xl font-semibold">{formatNumber(used)}</span>
              <span className="text-muted-foreground"> of {formatNumber(limit)}</span>
            </p>
            <div
              role="meter"
              aria-label={`${label}: ${used} of ${limit} requests used`}
              aria-valuemin={0}
              aria-valuemax={limit}
              aria-valuenow={Math.min(used, limit)}
              className="h-2 overflow-hidden rounded-full bg-succeeded/15"
            >
              <div
                className={cn("h-full rounded-full", level === "reached" ? "bg-failed" : level === "warning" ? "bg-highlight" : "bg-succeeded")}
                style={{ width: `${percent}%` }}
              />
            </div>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {level === "warning" && <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden />}
              {level === "reached" && <CircleAlertIcon className="size-3.5 shrink-0" aria-hidden />}
              {level === "reached" ? "Limit reached" : `${formatNumber(remaining)} left`}
              {key !== "minute" && `, resets ${formatDateTime(resetAt)}`}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
