import { z } from "zod";

/** What Razorpay Checkout hands to the browser. Worth nothing until the signature is checked. */
export const verifyCheckoutSchema = z.object({
  paymentId: z.string().regex(/^pay_\w{1,36}$/),
  subscriptionId: z.string().regex(/^sub_\w{1,36}$/),
  signature: z.string().regex(/^[0-9a-f]{64}$/),
});
export type VerifyCheckoutInput = z.infer<typeof verifyCheckoutSchema>;
