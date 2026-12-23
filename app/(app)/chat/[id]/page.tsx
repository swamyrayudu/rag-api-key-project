import type { Metadata } from "next";
import { Suspense } from "react";
import { ChatView } from "./view";

export const metadata: Metadata = { title: "Conversation" };
export default function ChatPage({ params }: PageProps<"/chat/[id]">) {
  return (
    <Suspense>
      <ChatRoute params={params} />
    </Suspense>
  );
}

/** The key gives each conversation its own fresh state when switching between them. */
async function ChatRoute({ params }: Pick<PageProps<"/chat/[id]">, "params">) {
  const { id } = await params;
  return <ChatView key={id} id={id} />;
}
