"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { createKnowledgeBaseSchema } from "@/backend/src/schemas/knowledge-base.schemas.ts";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import { keys, useApiMutation } from "@/lib/queries";
import type { KnowledgeBase } from "@/lib/types";

type FormInput = z.input<typeof createKnowledgeBaseSchema>;
type FormOutput = z.output<typeof createKnowledgeBaseSchema>;

/** Creates a knowledge base, or edits the given one. */
export function KbFormDialog({ knowledgeBase, trigger }: { knowledgeBase?: KnowledgeBase; trigger: ReactElement }) {
  const [open, setOpen] = useState(false);
  const form = useForm<FormInput, unknown, FormOutput>({
    // The same rules the server uses.
    resolver: zodResolver(createKnowledgeBaseSchema),
    values: { name: knowledgeBase?.name ?? "", description: knowledgeBase?.description ?? "" },
  });
  const save = useApiMutation(
    (input: FormOutput) =>
      knowledgeBase
        ? api(`/knowledge-bases/${knowledgeBase.id}`, { method: "PATCH", body: input })
        : api("/knowledge-bases", { method: "POST", body: input }),
    [keys.knowledgeBases, keys.conversations],
  );

  const submit = form.handleSubmit(async (input) => {
    try {
      await save.mutateAsync(input);
      setOpen(false);
      form.reset();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{knowledgeBase ? "Edit knowledge base" : "New knowledge base"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <FormField label="Name" error={form.formState.errors.name?.message}>
            {(field) => <Input {...field} placeholder="Product manuals" {...form.register("name")} />}
          </FormField>
          <FormField label="Description (optional)" error={form.formState.errors.description?.message}>
            {(field) => <Textarea {...field} rows={3} {...form.register("description")} />}
          </FormField>
          <DialogFooter>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {knowledgeBase ? "Save changes" : "Create knowledge base"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
