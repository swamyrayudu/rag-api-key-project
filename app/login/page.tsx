import type { Metadata } from "next";
import { Suspense } from "react";
import { Logo } from "@/components/logo";
import { GoogleSignIn } from "./google-sign-in";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      <section className="flex flex-col justify-center px-6 py-16 sm:px-16">
        <div className="mx-auto w-full max-w-sm">
          <Logo className="text-lg" />
          <h1 className="mt-12 text-3xl font-semibold tracking-tight text-balance">
            Ask your PDFs. See the page.
          </h1>
          <p className="mt-3 text-muted-foreground">
            Upload documents, ask questions in plain words, and check every answer against the page it came from.
          </p>
          <Suspense fallback={<div className="mt-8 h-11" />}>
            <GoogleSignIn />
          </Suspense>
          <p className="mt-4 text-sm text-muted-foreground">
            New here? The same button creates your account. We only receive your name and email address.
          </p>
        </div>
      </section>
      <section aria-hidden className="hidden items-center justify-center bg-primary p-16 lg:flex">
        <div className="w-full max-w-md rounded-lg bg-card p-8 text-card-foreground shadow-2xl">
          <p className="font-mono text-xs text-muted-foreground">laptop-manual.pdf, page 12</p>
          <p className="mt-4 leading-7">
            Register the device within thirty days of purchase.{" "}
            <mark className="bg-highlight box-decoration-clone px-1 text-highlight-foreground">
              The warranty covers parts and labour for 24 months.
            </mark>{" "}
            Damage caused by liquids is not covered.
          </p>
          <div className="mt-6 border-t pt-6">
            <p className="text-sm text-muted-foreground">How long is the warranty?</p>
            <p className="mt-1">
              24 months, for parts and labour.{" "}
              <span className="rounded bg-highlight px-1.5 py-0.5 text-xs font-medium text-highlight-foreground">1</span>
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
