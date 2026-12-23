import { Suspense, type ReactNode } from "react";
import { AuthGate } from "@/components/layout/auth-gate";
import { MobileNav, Sidebar } from "@/components/layout/sidebar";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <AuthGate>
        <div className="flex min-h-dvh flex-col md:flex-row">
          <Sidebar />
          <MobileNav />
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </AuthGate>
    </Suspense>
  );
}
