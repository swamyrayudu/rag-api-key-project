import { CircleAlertIcon, CircleCheckIcon, ClockIcon, LoaderCircleIcon } from "lucide-react";
import type { DocumentStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS = {
  uploaded: { label: "Uploaded", icon: ClockIcon, className: "text-muted-foreground" },
  processing: { label: "Processing", icon: LoaderCircleIcon, className: "text-primary [&>svg]:animate-spin motion-reduce:[&>svg]:animate-none" },
  completed: { label: "Completed", icon: CircleCheckIcon, className: "text-emerald-700 dark:text-emerald-400" },
  failed: { label: "Failed", icon: CircleAlertIcon, className: "text-destructive" },
};

export function StatusBadge({ status }: { status: DocumentStatus }) {
  const { label, icon: Icon, className } = STATUS[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm whitespace-nowrap", className)}>
      <Icon className="size-4" aria-hidden />
      {label}
    </span>
  );
}
