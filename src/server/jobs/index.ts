import { expireBoosts } from "@/server/boosts/purchase";
import { notifyPaymentOutcome, type NotifyDeps } from "@/server/orders/notify";
import { reconcilePayments, type PaymentDeps } from "@/server/payments/flow";

/**
 * Everything that runs on a schedule (every minute): ask the provider about open payments, close
 * expired payment windows (giving stock back), and end boosts whose time is up. Safe to run twice at
 * once: each payment is locked while it's applied and every ledger posting is keyed.
 */
export async function runScheduledJobs(deps: PaymentDeps & { notify: NotifyDeps }) {
  const now = deps.now?.() ?? new Date();
  const { summary, outcomes } = await reconcilePayments(deps);
  for (const outcome of outcomes) {
    await notifyPaymentOutcome(deps.notify, outcome).catch((err) => console.error("[jobs] notify failed:", (err as Error).message));
  }
  const boostsExpired = await expireBoosts(deps.db, now);
  return { ...summary, boostsExpired };
}
