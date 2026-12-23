import { z } from "zod";

const name = z.string().trim().min(1, "Enter a name").max(120);
const description = z
  .string()
  .trim()
  .max(1000)
  .nullable()
  .transform((v) => v || null);

export const createKnowledgeBaseSchema = z.object({ name, description: description.optional() });
export const updateKnowledgeBaseSchema = z
  .object({ name: name.optional(), description: description.optional() })
  .refine((v) => v.name !== undefined || v.description !== undefined, "Nothing to update");

export type CreateKnowledgeBaseInput = z.infer<typeof createKnowledgeBaseSchema>;
export type UpdateKnowledgeBaseInput = z.infer<typeof updateKnowledgeBaseSchema>;
