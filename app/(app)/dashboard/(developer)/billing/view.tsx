"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CheckIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Notice } from "@/components/developer/notice";
import { PaymentStatus, SubscriptionBadge } from "@/components/developer/status";
import { EmptyState, ListSkeleton, LoadError, Page } from "@/components/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { api, errorMessage } from "@/lib/api";
import { formatDate, formatMoney, formatNumber, plural } from "@/lib/format";
import { keys, useBilling } from "@/lib/queries";
import { openCheckout } from "@/lib/razorpay-checkout";
import type { Billing, Checkout, Plan } from "@/lib/types";

const CONFIRMATION_TRIES = 8;
const CONFIRMATION_WAIT_MS = 3000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function BillingView() {
  const client = useQueryClient();
  const { data, error, refetch } = useBilling();
  const [busy, setBusy] = useState<"" | "opening" | "confirming">("");

  /** Shows the new state here, and lets the other pages load their limits again. */
  function update(billing: Billing) {
    client.setQueryData(keys.billing, billing);
    void client.invalidateQueries({ queryKey: keys.usage });
  }

  async function buy() {
    setBusy("opening");
    try {
      const result = await openCheckout(await api<Checkout>("/billing/checkout", { method: "POST" }));
      if (!result) return;
      setBusy("confirming");
      // The browser's word is not enough: our server checks the signature and asks Razorpay itself.
      let billing = await api<Billing>("/billing/verify", { method: "POST", body: result });
      for (let i = 0; billing.plan.slug === "free" && i < CONFIRMATION_TRIES; i++) {
        await wait(CONFIRMATION_WAIT_MS);
        billing = await api<Billing>("/billing/refresh", { method: "POST" });
      }
      update(billing);
      if (billing.plan.slug === "free") toast.info("Your bank is still confirming the payment. Pro starts by itself as soon as it does.");
      else toast.success(`Welcome to ${billing.plan.name}. Your API keys have the new limits already.`);
    } catch (e) {
      toast.error(errorMessage(e));
      void refetch();
    } finally {
      setBusy("");
    }
  }

  if (error) return <Page title="Billing"><LoadError error={error} retry={() => void refetch()} /></Page>;
  if (!data) return <Page title="Billing"><ListSkeleton /></Page>;
  const { plan, until, subscription, plans, payments, canBuy, testMode } = data;
  const isFree = plan.slug === "free";
  const problem = subscription?.paymentProblem;
  // A stopped subscription can be replaced. In every other open state a second one would mean paying twice.
  const mayBuy = canBuy && isFree && (!subscription?.isOpen || subscription.status === "halted");

  return (
    <Page title="Billing">
      <div className="space-y-10">
        {testMode && <Notice>Payments run in test mode. No real money is charged.</Notice>}
        {problem && (
          <Notice
            tone="problem"
            action={problem.payUrl && (
              <a href={problem.payUrl} target="_blank" rel="noreferrer" className={buttonVariants({ size: "sm" })}>Update payment</a>
            )}
          >
            {problem.reason ? `The last payment failed: ${problem.reason}.` : "The last payment failed."}{" "}
            {subscription.status === "pending" ? "Razorpay tries again automatically." : "Razorpay has stopped trying."}
          </Notice>
        )}
        <section className="rounded-xl border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-sm text-muted-foreground">Current plan</h2>
              <p className="mt-1 text-2xl font-semibold">{plan.name}</p>
            </div>
            {subscription && <SubscriptionBadge status={subscription.status} />}
          </div>
          <dl className="mt-4 flex flex-wrap gap-x-10 gap-y-3 text-sm">
            <Fact label="Price">{subscription && !isFree ? `${formatMoney(subscription.amount, subscription.currency)} a month` : formatMoney(0, plan.currency)}</Fact>
            {subscription?.nextBillingAt && <Fact label="Next payment">{formatDate(subscription.nextBillingAt)}</Fact>}
            {!isFree && !subscription?.nextBillingAt && until && <Fact label={`${plan.name} ends`}>{formatDate(until)}</Fact>}
          </dl>
          {!isFree && until && (subscription?.cancelAtPeriodEnd || !subscription?.isOpen) && (
            <p className="mt-4 text-sm">Your subscription is cancelled. You keep {plan.name} until {formatDate(until)}, then your account moves to Free. Nothing more is charged.</p>
          )}
          {subscription?.isOpen && !subscription.cancelAtPeriodEnd && (
            <div className="mt-5 border-t pt-4">
              <ConfirmDialog
                trigger={<Button variant="outline">Cancel subscription</Button>}
                title="Cancel your subscription?"
                confirmLabel="Cancel subscription"
                busyLabel="Cancelling…"
                onConfirm={async () => {
                  update(await api<Billing>("/billing/cancel", { method: "POST" }));
                  toast.success("Your subscription is cancelled");
                }}
              >
                {subscription.nextBillingAt
                  ? `You keep ${subscription.planName} until ${formatDate(subscription.nextBillingAt)}. After that your account moves to the Free plan and nothing more is charged.`
                  : "Nothing more will be charged. Your account moves to the Free plan when the time you have paid for is over."}
              </ConfirmDialog>
            </div>
          )}
        </section>
        <section>
          <h2 className="mb-3 font-medium">Plans</h2>
          <ul className="grid gap-4 sm:grid-cols-2">
            {plans.map((p) => (
              <PlanCard key={p.slug} plan={p} current={p.slug === plan.slug}>
                {p.slug !== "free" && p.slug !== plan.slug && (
                  mayBuy ? (
                    <Button onClick={buy} disabled={busy !== ""}>
                      {busy === "opening" ? "Opening payment…" : busy === "confirming" ? "Confirming payment…" : `Upgrade to ${p.name}`}
                    </Button>
                  ) : !canBuy && <p className="text-sm text-muted-foreground">Not available yet.</p>
                )}
              </PlanCard>
            ))}
          </ul>
          <p className="mt-3 text-sm text-muted-foreground">You are never charged for extra requests. When a limit is reached, requests are refused until it resets.</p>
        </section>
        <section>
          <h2 className="mb-3 font-medium">Payments</h2>
          {payments.length === 0 ? (
            <EmptyState title="No payments yet">Payments and their invoice numbers appear here.</EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <TableHead>Date</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Payment</TableHead>
                  <TableHead>Invoice</TableHead>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="whitespace-nowrap">{formatDate(p.date)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(p.amount, p.currency)}</TableCell>
                    <TableCell>
                      <PaymentStatus status={p.status} />
                      {p.failureReason && <p className="mt-1 text-xs text-muted-foreground">{p.failureReason}</p>}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{p.paymentId}</TableCell>
                    <TableCell className="font-mono text-xs">{p.invoiceId ?? "–"}</TableCell>
                  </TableRow>
                ))}
              </tbody>
            </Table>
          )}
        </section>
      </div>
    </Page>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{children}</dd></div>
);

function PlanCard({ plan: p, current, children }: { plan: Plan; current: boolean; children: ReactNode }) {
  const points = [
    `${formatNumber(p.limits.minute)} requests a minute`,
    `${formatNumber(p.limits.week)} requests a week`,
    `${formatNumber(p.limits.month)} requests a month`,
    `Up to ${plural(p.features.maxApiKeys, "API key")}`,
    `${plural(p.features.historyDays, "day")} of request logs and usage charts`,
    ...(p.features.prioritySupport ? ["Priority support"] : []),
  ];
  return (
    <li className="flex flex-col rounded-xl border bg-card p-5">
      <p className="flex items-baseline justify-between gap-2">
        <span className="font-medium">{p.name}</span>
        {current && <span className="text-sm text-muted-foreground">Your plan</span>}
      </p>
      <p className="mt-1 mb-4">
        <span className="text-2xl font-semibold">{p.price === null ? "–" : formatMoney(p.price, p.currency)}</span>
        {p.price !== 0 && <span className="text-muted-foreground"> a month</span>}
      </p>
      <ul className="mb-5 space-y-2 text-sm">
        {points.map((point) => (
          <li key={point} className="flex gap-2"><CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{point}</li>
        ))}
      </ul>
      <div className="mt-auto">{children}</div>
    </li>
  );
}
