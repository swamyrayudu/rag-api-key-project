import type { Metadata } from "next";
import { Suspense } from "react";
import { NewChatView } from "./view";

export const metadata: Metadata = { title: "New question" };
export default function NewChatPage() {
  return (
    <Suspense>
      <NewChatView />
    </Suspense>
  );
}
