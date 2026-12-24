"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { LoadError } from "@/components/page";
import { ApiError } from "@/lib/api";
import { useMe } from "@/lib/queries";

/**
 * Sends signed-out visitors to the login page. This is only for convenience:
 * the real protection is in the API, which checks every request.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const me = useMe();
  const signedOut = me.error instanceof ApiError && me.error.status === 401;
  const suspended = me.error instanceof ApiError && me.error.code === "ACCOUNT_SUSPENDED";

  useEffect(() => {
    if (suspended) router.replace("/login?error=suspended");
    if (!signedOut) return;
    const here = window.location.pathname + window.location.search;
    router.replace(`/login?next=${encodeURIComponent(here)}`);
  }, [signedOut, suspended, router]);

  if (me.data && !suspended) return children;
  if (me.error && !signedOut && !suspended) {
    return (
      <div className="mx-auto max-w-md px-4 pt-32">
        <LoadError error={me.error} retry={() => void me.refetch()} />
      </div>
    );
  }
  return <div className="grid h-dvh place-items-center text-muted-foreground" aria-busy>Loading…</div>;
}
