import type { Metadata } from "next";
import { AdminPlansView } from "./view";

export const metadata: Metadata = { title: "Plans" };
export default function AdminPlansPage() {
  return <AdminPlansView />;
}
