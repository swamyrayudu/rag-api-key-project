import { z } from "zod";

const question = z.string().trim().min(1, "Type a question").max(2000, "The question is too long");

export const startConversationSchema = z.object({ knowledgeBaseId: z.uuid(), question });
export const askSchema = z.object({ question });
export const renameConversationSchema = z.object({ title: z.string().trim().min(1, "Enter a title").max(200) });
