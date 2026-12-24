import type { Checkout } from "./types";

const SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";

interface CheckoutResponse {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
}
type RazorpayConstructor = new (options: object) => { open(): void };

/** Loaded only when someone buys, so Razorpay sees nobody else. */
function loadScript(): Promise<RazorpayConstructor> {
  const loaded = () => (window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay;
  const existing = loaded();
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.onload = () => {
      const constructor = loaded();
      if (constructor) resolve(constructor);
      else reject(new Error("The payment window could not be loaded. Please try again."));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("The payment window could not be loaded. Check your connection or ad blocker and try again."));
    };
    document.head.append(script);
  });
}

/** Opens Razorpay's window. Resolves with what must be checked by our server, or null when it was closed. */
export async function openCheckout({ keyId, subscriptionId, planName, customer }: Checkout) {
  const Razorpay = await loadScript();
  return new Promise<{ paymentId: string; subscriptionId: string; signature: string } | null>((resolve) => {
    new Razorpay({
      key: keyId,
      subscription_id: subscriptionId,
      name: "RAGFlow",
      description: `${planName} plan, monthly`,
      prefill: customer,
      handler: (r: CheckoutResponse) =>
        resolve({ paymentId: r.razorpay_payment_id, subscriptionId: r.razorpay_subscription_id, signature: r.razorpay_signature }),
      modal: { ondismiss: () => resolve(null) },
    }).open();
  });
}
