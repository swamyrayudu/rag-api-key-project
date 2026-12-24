import { BanIcon, CircleAlertIcon, CircleCheckIcon, CirclePauseIcon, ClockIcon, type LucideIcon } from "lucide-react";
import type { ApiKey, SubscriptionStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const TONES = {
  good: { icon: CircleCheckIcon, className: "text-emerald-700 dark:text-emerald-400" },
  bad: { icon: CircleAlertIcon, className: "text-destructive" },
  waiting: { icon: ClockIcon, className: "text-muted-foreground" },
  off: { icon: CirclePauseIcon, className: "text-muted-foreground" },
  ended: { icon: BanIcon, className: "text-muted-foreground" },
} satisfies Record<string, { icon: LucideIcon; className: string }>;

export type Tone = keyof typeof TONES;

export function Status({ tone, children }: { tone: Tone; children: string }) {
  const { icon: Icon, className } = TONES[tone];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm whitespace-nowrap", className)}>
      <Icon className="size-4" aria-hidden />
      {children}
    </span>
  );
}

export const isExpired = (key: Pick<ApiKey, "expiresAt">) => !!key.expiresAt && new Date(key.expiresAt) <= new Date();

export function ApiKeyStatus({ apiKey }: { apiKey: Pick<ApiKey, "status" | "expiresAt"> }) {
  if (apiKey.status === "revoked") return <Status tone="ended">Revoked</Status>;
  if (isExpired(apiKey)) return <Status tone="ended">Expired</Status>;
  if (apiKey.status === "disabled") return <Status tone="off">Disabled</Status>;
  return <Status tone="good">Active</Status>;
}

const SUBSCRIPTION: Record<SubscriptionStatus, [Tone, string]> = {
  created: ["waiting", "Not paid yet"],
  authenticated: ["waiting", "Waiting for payment"],
  active: ["good", "Active"],
  pending: ["bad", "Payment failed, retrying"],
  halted: ["bad", "Stopped, payment failed"],
  paused: ["off", "Paused"],
  cancelled: ["ended", "Cancelled"],
  completed: ["ended", "Completed"],
  expired: ["ended", "Expired"],
};
export const SUBSCRIPTION_STATUSES = Object.keys(SUBSCRIPTION) as SubscriptionStatus[];
export const subscriptionLabel = (status: SubscriptionStatus) => SUBSCRIPTION[status][1];

export function SubscriptionBadge({ status }: { status: SubscriptionStatus }) {
  const [tone, label] = SUBSCRIPTION[status];
  return <Status tone={tone}>{label}</Status>;
}

export function PaymentStatus({ status }: { status: string }) {
  if (status === "captured") return <Status tone="good">Paid</Status>;
  if (status === "failed") return <Status tone="bad">Failed</Status>;
  return <Status tone="waiting">{status === "refunded" ? "Refunded" : "Waiting"}</Status>;
}
