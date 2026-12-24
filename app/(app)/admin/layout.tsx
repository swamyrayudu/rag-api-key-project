"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/page";
import { useMe } from "@/lib/queries";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/subscriptions", label: "Subscriptions" },
  { href: "/admin/payments", label: "Payments" },
  { href: "/admin/webhooks", label: "Webhooks" },
  { href: "/admin/plans", label: "Plans" },
];

/** Hiding these pages is only for convenience: the API refuses every admin request from anyone else. */
export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  if (useMe().data?.role !== "admin") {
    return <div className="mx-auto max-w-xl px-4 pt-16"><EmptyState title="Only for administrators">Your account does not have access to this page.</EmptyState></div>;
  }
  return (
    <>
      <nav aria-label="Administration" className="mx-auto flex w-full max-w-5xl gap-1 overflow-x-auto px-4 pt-6 sm:px-8">
        {TABS.map(({ href, label }) => {
          const active = pathname === href || (href !== "/admin" && pathname.startsWith(`${href}/`));
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </Link>
          );
        })}
      </nav>
      {children}
    </>
  );
}
