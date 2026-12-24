import { CircleAlertIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const TONES = {
  info: { icon: InfoIcon, className: "bg-card" },
  warning: { icon: TriangleAlertIcon, className: "border-highlight bg-highlight/15" },
  problem: { icon: CircleAlertIcon, className: "border-destructive/40 bg-destructive/5" },
};

/** A short message above the content. The icon says the same as the colour. */
export function Notice({ tone = "info", children, action }: { tone?: keyof typeof TONES; children: ReactNode; action?: ReactNode }) {
  const { icon: Icon, className } = TONES[tone];
  return (
    <div role={tone === "info" ? undefined : "status"} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-4 py-3 text-sm", className)}>
      <p className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{children}</span>
      </p>
      {action}
    </div>
  );
}
