"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTheme } from "next-themes";
import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { updateProfileSchema } from "@/backend/src/schemas/auth.schemas.ts";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormField } from "@/components/form-field";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, errorMessage, goToLogin } from "@/lib/api";
import { keys, useApiMutation, useMe } from "@/lib/queries";

const THEMES = [
  { value: "system", label: "Same as device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function SettingsView() {
  const me = useMe().data;
  const { theme, setTheme } = useTheme();
  const [confirmEmail, setConfirmEmail] = useState("");
  const form = useForm({ resolver: zodResolver(updateProfileSchema), values: { name: me?.name ?? "" } });
  const save = useApiMutation((body: { name: string }) => api("/me", { method: "PATCH", body }), [keys.me]);

  const submit = form.handleSubmit(async (input) => {
    try {
      await save.mutateAsync(input);
      toast.success("Name saved");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  });

  async function signOutEverywhere() {
    try {
      await api("/auth/logout-everywhere", { method: "POST" });
      goToLogin();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <Page title="Settings">
      <div className="divide-y [&>section]:py-8 [&>section:first-child]:pt-0">
        <Section title="Profile" description="You sign in with Google, so your email address is managed there.">
          <form onSubmit={submit} className="space-y-4" noValidate>
            <FormField label="Name" error={form.formState.errors.name?.message}>
              {(field) => <Input {...field} autoComplete="name" {...form.register("name")} />}
            </FormField>
            <FormField label="Email">{(field) => <Input {...field} value={me?.email ?? ""} readOnly disabled />}</FormField>
            <Button type="submit" disabled={form.formState.isSubmitting || !form.formState.isDirty}>Save name</Button>
          </form>
        </Section>
        <Section title="Appearance">
          <Select items={THEMES} value={theme ?? "system"} onValueChange={(v) => v && setTheme(v)}>
            <SelectTrigger aria-label="Theme" className="w-full sm:w-64"><SelectValue /></SelectTrigger>
            <SelectContent>
              {THEMES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </Section>
        <Section title="Sessions" description="Use this if you forgot to sign out on another computer.">
          <Button variant="outline" onClick={signOutEverywhere}>Sign out everywhere</Button>
        </Section>
        <Section title="Delete account" description="Removes your knowledge bases, PDFs, conversations and API keys for good. A subscription is cancelled at once.">
          <ConfirmDialog
            trigger={<Button variant="destructive">Delete account</Button>}
            title="Delete your account?"
            confirmLabel="Delete account"
            onConfirm={async () => {
              await api("/me", { method: "DELETE", body: { confirmEmail } });
              goToLogin();
            }}
          >
            <span className="mb-3 block">This cannot be undone. Type {me?.email} to confirm.</span>
            <Input aria-label="Your email address" autoComplete="off" value={confirmEmail} onChange={(e) => setConfirmEmail(e.target.value)} />
          </ConfirmDialog>
        </Section>
      </div>
    </Page>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="grid gap-6 md:grid-cols-[1fr_1.5fr]">
      <div>
        <h2 className="font-medium">{title}</h2>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      <div>{children}</div>
    </section>
  );
}
