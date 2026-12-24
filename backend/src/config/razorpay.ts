import type { Env } from "./env.ts";

export interface RazorpayConfig {
  mode: "test" | "live";
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

/**
 * Payments are optional: without complete settings the rest of the site works and only buying is switched off.
 * Razorpay key ids say themselves which world they belong to.
 */
export function razorpayConfig(env: Env): RazorpayConfig | null {
  const { RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret, RAZORPAY_WEBHOOK_SECRET: webhookSecret } = env;
  const mode = /^rzp_(test|live)_/.exec(keyId ?? "")?.[1] as RazorpayConfig["mode"] | undefined;
  if (!keyId || !keySecret || !webhookSecret || !mode) return null;
  return { mode, keyId, keySecret, webhookSecret };
}
