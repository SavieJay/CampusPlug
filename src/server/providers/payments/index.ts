import "server-only";
import { env, type Env } from "@/lib/env";
import { MockPaymentGateway } from "./mock";
import { OpayPaymentGateway } from "./opay";
import { PaystackPaymentGateway } from "./paystack";
import { PaymentGatewayError, type GatewayName, type PaymentGateway } from "./types";

export type { Bank, GatewayName, PaymentGateway, PayoutTransferResult, TransferAccount, VerifiedPayment, ParsedWebhook } from "./types";
export { PaymentGatewayError } from "./types";
export { MockPaymentGateway } from "./mock";

/** URL path segment of each provider's webhook: /api/webhooks/payments/<segment>. */
export const WEBHOOK_SEGMENT: Record<GatewayName, string> = { MOCK: "mock", OPAY: "opay", PAYSTACK: "paystack" };

export function createPaymentGateway(e: Env = env()): PaymentGateway {
  const appUrl = new URL(e.APP_URL);
  switch (e.PAYMENT_PROVIDER) {
    case "opay":
      return new OpayPaymentGateway({
        merchantId: e.OPAY_MERCHANT_ID!,
        secretKey: e.OPAY_SECRET_KEY!,
        baseUrl: e.OPAY_BASE_URL,
        callbackUrl: new URL("/api/webhooks/payments/opay", appUrl).toString(),
        publicKey: e.OPAY_PUBLIC_KEY ?? null,
        payoutBaseUrl: e.OPAY_PAYOUT_BASE_URL,
      });
    case "paystack":
      return new PaystackPaymentGateway({ secretKey: e.PAYSTACK_SECRET_KEY!, baseUrl: e.PAYSTACK_BASE_URL, emailDomain: `buyers.${appUrl.hostname}` });
    case "mock":
      return new MockPaymentGateway(e.AUTH_SECRET);
  }
}

let cached: PaymentGateway | undefined;
export function paymentGateway(): PaymentGateway {
  cached ??= createPaymentGateway();
  return cached;
}

/**
 * The gateway a stored payment went through. Payments are always checked with the provider that took
 * them; if the site has since switched providers, the old one can't be reached with this configuration.
 */
export function gatewayFor(provider: string, current: PaymentGateway = paymentGateway()): PaymentGateway {
  if (provider === current.name) return current;
  throw new PaymentGatewayError(`payment was taken by ${provider}, but this server is configured for ${current.name}`, current.name, false);
}
