import { z } from "zod";

export const requestUploadSchema = z.object({
  filename: z
    .string()
    .trim()
    .min(1)
    .max(255, "The file name is too long")
    .regex(/\.pdf$/i, "Only PDF files are supported")
    .refine((v) => !/[\u0000-\u001f\u007f/\\]/.test(v), "The file name contains characters that are not allowed"),
  fileSize: z.number().int().positive("The file is empty"),
});
export const completeUploadSchema = z.object({ ticket: z.string().min(1).max(4000) });
export const listDocumentsSchema = z.object({ knowledgeBaseId: z.uuid().optional() });

export type RequestUploadInput = z.infer<typeof requestUploadSchema>;
