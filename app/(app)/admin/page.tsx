import type { Metadata } from "next";
import { AdminOverviewView } from "./view";

export const metadata: Metadata = { title: "Administration" };
export default function AdminOverviewPage() {
  return <AdminOverviewView />;
}
