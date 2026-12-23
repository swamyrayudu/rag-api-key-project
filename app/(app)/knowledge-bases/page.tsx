import type { Metadata } from "next";
import { KnowledgeBasesView } from "./view";

export const metadata: Metadata = { title: "Knowledge bases" };
export default function KnowledgeBasesPage() {
  return <KnowledgeBasesView />;
}
