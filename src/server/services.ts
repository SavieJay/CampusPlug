import "server-only";
import { env } from "@/lib/env";
import { db } from "./db";
import type { NotifyDeps } from "./orders/notify";
import type { PaymentDeps } from "./payments/flow";
import { paymentGateway } from "./providers/payments";
import { smsProvider } from "./providers/sms";

/** The real dependencies for route handlers and jobs (tests build their own). */
export function paymentDeps(): PaymentDeps {
  return { db, gateway: paymentGateway() };
}

export function notifyDeps(): NotifyDeps {
  return { db, sms: smsProvider(), appUrl: env().APP_URL };
}
