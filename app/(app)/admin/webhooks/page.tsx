import type { Metadata } from "next";
import { AdminWebhooksView } from "./view";

export const metadata: Metadata = { title: "Webhook events" };
export default function AdminWebhooksPage() {
  return <AdminWebhooksView />;
}
