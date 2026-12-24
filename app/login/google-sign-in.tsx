"use client";

import { useSearchParams } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const ERRORS: Record<string, string> = {
  cancelled: "Sign-in was cancelled. You can try again whenever you are ready.",
  suspended: "This account is suspended. Please contact support.",
  failed: "Google sign-in did not work. Please try again.",
};

export function GoogleSignIn() {
  const params = useSearchParams();
  const error = params?.get("error");
  const next = params?.get("next");
  return (
    <div className="mt-8 space-y-4">
      {error && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
          {ERRORS[error] ?? ERRORS.failed}
        </p>
      )}
      {/* A normal link, because the whole browser has to leave for Google. */}
      <a
        href={`/api/v1/auth/google${next ? `?next=${encodeURIComponent(next)}` : ""}`}
        className={cn(buttonVariants({ variant: "outline" }), "h-11 w-full text-base")}
      >
        <GoogleIcon /> Continue with Google
      </a>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
      <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.1h6.5a5.700 5.700 0 0 1-2.400 3.700v3h3.900c2.200-2.100 3.500-5.100 3.500-8.600z" />
      <path fill="#34A853" d="M12 24c3.200 0 6-1.100 8-2.900l-3.900-3c-1.100.7-2.400 1.200-4.100 1.200-3.100 0-5.800-2.100-6.700-5H1.300v3.100A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.300 14.300a7.200 7.200 0 0 1 0-4.600V6.600H1.300a12 12 0 0 0 0 10.800z" />
      <path fill="#EA4335" d="M12 4.700c1.800 0 3 .8 3.700 1.400l3.400-3.300A12 12 0 0 0 1.300 6.600l4 3.100c.9-2.900 3.600-5 6.700-5z" />
    </svg>
  );
}
