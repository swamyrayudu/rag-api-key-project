import type { Metadata } from "next";
import { AdminSubscriptionsView } from "./view";

export const metadata: Metadata = { title: "Subscriptions" };
export default function AdminSubscriptionsPage() {
  return <AdminSubscriptionsView />;
}
