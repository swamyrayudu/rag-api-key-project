import type { Metadata } from "next";
import { AdminPaymentsView } from "./view";

export const metadata: Metadata = { title: "Payments" };
export default function AdminPaymentsPage() {
  return <AdminPaymentsView />;
}
