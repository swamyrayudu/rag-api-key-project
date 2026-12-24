import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminUserView } from "./view";

export const metadata: Metadata = { title: "User" };
export default function AdminUserPage({ params }: PageProps<"/admin/users/[id]">) {
  return (
    <Suspense>
      <AdminUserView params={params} />
    </Suspense>
  );
}
