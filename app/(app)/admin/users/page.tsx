import type { Metadata } from "next";
import { AdminUsersView } from "./view";

export const metadata: Metadata = { title: "Users" };
export default function AdminUsersPage() {
  return <AdminUsersView />;
}
