"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Notice } from "@/components/developer/notice";
import { quotaLevel } from "@/components/developer/quota-meters";
import { buttonVariants } from "@/components/ui/button";
import { formatDate, formatDateTime } from "@/lib/format";
import { useBilling, useUsage } from "@/lib/queries";

/** Things a developer should know on every page: a failed payment, and limits that are nearly used up. */
export function Banners() {
  const billing = useBilling().data;
  const usage = useUsage().data;
  const onBillingPage = usePathname() === "/dashboard/billing";
  // The billing page shows the payment problem itself, with the reason and what to do.
  const problem = !onBillingPage && billing?.subscription?.paymentProblem;
  // The minute refills by itself, so only the long limits are worth a warning.
  const limits = usage
    ? ([["weekly", usage.quota.week], ["monthly", usage.quota.month]] as const).filter(([, q]) => quotaLevel(q) !== "ok")
    : [];
  const [worst] = limits.toSorted((a, b) => b[1].used / b[1].limit - a[1].used / a[1].limit);
  const reached = worst && quotaLevel(worst[1]) === "reached";
  const billingLink = (label: string) =>
    !onBillingPage && <Link href="/dashboard/billing" className={buttonVariants({ variant: "outline", size: "sm" })}>{label}</Link>;

  if (!problem && !worst) return null;
  return (
    <div className="mx-auto w-full max-w-5xl space-y-3 px-4 pt-6 sm:px-8">
      {problem && (
        <Notice tone="problem" action={billingLink("See billing")}>
          Your last payment failed.{" "}
          {billing.plan.slug !== "free" && billing.until
            ? `You keep ${billing.plan.name} until ${formatDate(billing.until)}.`
            : "Your account is on the Free plan until the payment succeeds."}
        </Notice>
      )}
      {worst && (
        <Notice tone={reached ? "problem" : "warning"} action={usage?.plan.slug === "free" && billing?.canBuy && billingLink("Upgrade to Pro")}>
          {reached
            ? `Your ${worst[0]} request limit is reached. API requests are refused until ${formatDateTime(worst[1].resetAt)}.`
            : `You have used ${Math.floor((worst[1].used / worst[1].limit) * 100)}% of your ${worst[0]} requests.`}
        </Notice>
      )}
    </div>
  );
}
