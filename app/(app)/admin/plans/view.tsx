"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { FormField } from "@/components/form-field";
import { ListSkeleton, LoadError, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAdminPlans, type AdminPlan } from "@/lib/admin-queries";
import { api, errorMessage } from "@/lib/api";
import { keys, useApiMutation } from "@/lib/queries";

/** The same ranges as on the server. Inputs hold text, so it is turned into a number here. */
const wholeNumber = (min: number, max: number) =>
  z.string().trim().regex(/^\d+$/, "Enter a whole number").transform(Number).pipe(
    z.number().min(min, `At least ${min}`).max(max, `At most ${max.toLocaleString("en")}`),
  );
const formSchema = z.object({
  /** In rupees here, in paise on the server. */
  price: z.string().trim().regex(/^(\d{1,6}(\.\d{1,2})?)?$/, "Enter an amount like 499 or 499.50").transform((v) => (v ? Math.round(Number(v) * 100) : null)),
  requestsPerMinute: wholeNumber(1, 10_000_000),
  requestsPerWeek: wholeNumber(1, 10_000_000),
  requestsPerMonth: wholeNumber(1, 10_000_000),
  maxApiKeys: wholeNumber(1, 1000),
  historyDays: wholeNumber(1, 90),
  graceDays: wholeNumber(0, 30),
  prioritySupport: z.boolean(),
  isActive: z.boolean(),
});
const NUMBERS = [
  ["requestsPerMinute", "Requests per minute"],
  ["requestsPerWeek", "Requests per week"],
  ["requestsPerMonth", "Requests per month"],
  ["maxApiKeys", "API keys"],
  ["historyDays", "Days of logs and charts"],
] as const;

export function AdminPlansView() {
  const { data, error, refetch } = useAdminPlans();
  return (
    <Page title="Plans" description="New limits apply at once, also to existing customers. A new price applies only to new subscriptions.">
      {error ? <LoadError error={error} retry={() => void refetch()} /> : !data ? <ListSkeleton /> : (
        <div className="grid gap-6 lg:grid-cols-2">{data.map((p) => <PlanForm key={p.id} plan={p} />)}</div>
      )}
    </Page>
  );
}

function PlanForm({ plan }: { plan: AdminPlan }) {
  const isFree = plan.slug === "free";
  const form = useForm<z.input<typeof formSchema>, unknown, z.output<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    values: {
      price: plan.price === null ? "" : String(plan.price / 100),
      requestsPerMinute: String(plan.requestsPerMinute),
      requestsPerWeek: String(plan.requestsPerWeek),
      requestsPerMonth: String(plan.requestsPerMonth),
      maxApiKeys: String(plan.features.maxApiKeys),
      historyDays: String(plan.features.historyDays),
      graceDays: String(plan.features.graceDays),
      prioritySupport: plan.features.prioritySupport,
      isActive: plan.isActive,
    },
  });
  const { errors, isSubmitting, isDirty } = form.formState;
  const save = useApiMutation((body: object) => api(`/admin/plans/${plan.id}`, { method: "PATCH", body }), [keys.admin, keys.plans, keys.usage, keys.billing]);

  const submit = form.handleSubmit(async ({ maxApiKeys, historyDays, graceDays, prioritySupport, price, isActive, ...limits }) => {
    const features = { maxApiKeys, historyDays, graceDays, prioritySupport };
    try {
      await save.mutateAsync(isFree ? { ...limits, features } : { ...limits, features, price, isActive });
      toast.success(`${plan.name} saved`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4 rounded-xl border bg-card p-5" aria-label={plan.name}>
      <h2 className="text-lg font-medium">{plan.name}</h2>
      <div className="grid items-end gap-4 sm:grid-cols-2">
        {!isFree && (
          <FormField label={`Price a month (${plan.currency})`} error={errors.price?.message}>
            {(field) => <Input {...field} inputMode="decimal" placeholder="Not for sale" {...form.register("price")} />}
          </FormField>
        )}
        {NUMBERS.map(([name, label]) => (
          <FormField key={name} label={label} error={errors[name]?.message}>
            {(field) => <Input {...field} inputMode="numeric" {...form.register(name)} />}
          </FormField>
        ))}
        {!isFree && (
          <FormField label="Extra days after a failed payment" error={errors.graceDays?.message}>
            {(field) => <Input {...field} inputMode="numeric" {...form.register("graceDays")} />}
          </FormField>
        )}
      </div>
      {!isFree && (
        <div className="space-y-2 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-primary" {...form.register("prioritySupport")} /> Priority support</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-primary" {...form.register("isActive")} /> Can be bought</label>
        </div>
      )}
      <Button type="submit" disabled={isSubmitting || !isDirty}>Save {plan.name}</Button>
    </form>
  );
}
