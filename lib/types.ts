export interface User {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface KnowledgeBase {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  documentCount: number;
}

export type DocumentStatus = "uploaded" | "processing" | "completed" | "failed";

export interface PdfDocument {
  id: string;
  knowledgeBaseId: string;
  filename: string;
  fileSize: number;
  status: DocumentStatus;
  errorMessage: string | null;
  createdAt: string;
}

export interface Source {
  citation: number;
  documentId: string;
  filename: string;
  pageNumber: number;
  excerpt: string;
  similarity: number;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources: Source[];
  createdAt: string;
}

export interface Conversation {
  id: string;
  knowledgeBaseId: string;
  title: string;
  createdAt: string;
}

export interface ConversationSummary extends Conversation {
  knowledgeBaseName: string;
}

export interface ConversationDetail {
  conversation: Conversation;
  messages: Message[];
}
