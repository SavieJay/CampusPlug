import "server-only";
import { env } from "@/lib/env";
import { db } from "./db";
import type { FulfilmentDeps } from "./orders/fulfilment";
import type { NotifyDeps } from "./orders/notify";
import type { PaymentDeps } from "./payments/flow";
import type { BankAccountDeps, PayoutDeps } from "./payouts/payouts";
import { paymentGateway } from "./providers/payments";
import { kycProvider } from "./providers/kyc";
import type { RefundDeps } from "./refunds/refunds";
import type { KycDeps } from "./trust/kyc";
import { smsProvider } from "./providers/sms";

/** The real dependencies for route handlers and jobs (tests build their own). */
export function paymentDeps(): PaymentDeps {
  return { db, gateway: paymentGateway() };
}

export function notifyDeps(): NotifyDeps {
  return { db, sms: smsProvider(), appUrl: env().APP_URL };
}

/** Delivery codes are derived with the app secret (D52). */
export function fulfilmentDeps(): FulfilmentDeps {
  return { db, secret: env().AUTH_SECRET };
}

export function payoutDeps(): PayoutDeps {
  return { db, gateway: paymentGateway() };
}

export function bankAccountDeps(): BankAccountDeps {
  return { db, gateway: paymentGateway(), secret: env().AUTH_SECRET };
}

export function kycDeps(): KycDeps {
  return { db, provider: kycProvider(), secret: env().AUTH_SECRET };
}

/** Refunds go out through the payment provider, like payouts (D60). */
export function refundDeps(): RefundDeps & { secret: string } {
  return { db, gateway: paymentGateway(), secret: env().AUTH_SECRET };
}
