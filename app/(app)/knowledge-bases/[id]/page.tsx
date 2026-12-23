import type { Metadata } from "next";
import { Suspense } from "react";
import { KnowledgeBaseView } from "./view";

export const metadata: Metadata = { title: "Knowledge base" };
export default function KnowledgeBasePage({ params }: PageProps<"/knowledge-bases/[id]">) {
  return (
    <Suspense>
      <KnowledgeBaseView params={params} />
    </Suspense>
  );
}
