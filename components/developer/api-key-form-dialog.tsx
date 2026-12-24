"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState, type ReactElement } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { createApiKeySchema } from "@/backend/src/schemas/api-key.schemas.ts";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, errorMessage } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { keys, useApiMutation } from "@/lib/queries";
import type { ApiKey } from "@/lib/types";

const DAY_MS = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();
const EXPIRY = [
  { value: "never", label: "Never" },
  { value: "30", label: "In 30 days" },
  { value: "90", label: "In 90 days" },
  { value: "365", label: "In 1 year" },
];

const formSchema = z.object({
  name: createApiKeySchema.shape.name, // the same rule the server uses
  expiry: z.string(),
});

/** Creates an API key, or edits the settings of the given one. */
export function ApiKeyFormDialog({ apiKey, trigger, onCreated }: {
  apiKey?: ApiKey;
  trigger: ReactElement;
  onCreated?: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const form = useForm<z.input<typeof formSchema>, unknown, z.output<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    values: {
      name: apiKey?.name ?? "",
      expiry: apiKey?.expiresAt ? "keep" : "never",
    },
  });
  const save = useApiMutation(
    (body: object) =>
      apiKey
        ? api<{ key?: string }>(`/api-keys/${apiKey.id}`, { method: "PATCH", body })
        : api<{ key?: string }>("/api-keys", { method: "POST", body }),
    [keys.apiKeys, keys.usage],
  );
  const { errors, isSubmitting } = form.formState;
  const expiryOptions = apiKey?.expiresAt ? [{ value: "keep", label: `Keep ${formatDate(apiKey.expiresAt)}` }, ...EXPIRY] : EXPIRY;

  const submit = form.handleSubmit(async ({ expiry, ...input }) => {
    const expiresAt = expiry === "never" ? null : inDays(Number(expiry));
    try {
      const { key } = await save.mutateAsync(expiry === "keep" ? input : { ...input, expiresAt });
      setOpen(false);
      form.reset();
      if (key) onCreated?.(key);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{apiKey ? "Edit API key" : "Create API key"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <FormField label="Name" error={errors.name?.message}>
            {(field) => <Input {...field} autoComplete="off" placeholder="My website" {...form.register("name")} />}
          </FormField>
          <FormField label="Expires">
            {(field) => (
              <Controller
                control={form.control}
                name="expiry"
                render={({ field: { value, onChange } }) => (
                  <Select items={expiryOptions} value={value} onValueChange={(v) => v && onChange(v)}>
                    <SelectTrigger id={field.id} className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {expiryOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </FormField>
          <DialogFooter>
            <Button type="submit" disabled={isSubmitting}>{apiKey ? "Save changes" : "Create key"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
