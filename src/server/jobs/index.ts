import { expireBoosts } from "@/server/boosts/purchase";
import { processAcceptTimeouts, processAutoComplete, type FulfilmentDeps } from "@/server/orders/fulfilment";
import { notifyPaymentOutcome, notifyPayout, notifyTransition, type NotifyDeps } from "@/server/orders/notify";
import { reconcilePayments, type PaymentDeps } from "@/server/payments/flow";
import { reconcilePayouts } from "@/server/payouts/payouts";

export type JobDeps = PaymentDeps & { notify: NotifyDeps; secret: FulfilmentDeps["secret"] };

function logNotifyError(err: unknown) {
  console.error("[jobs] notify failed:", (err as Error).message);
}

/**
 * Everything that runs on a schedule (every minute): ask the provider about open payments and payouts,
 * close expired payment windows (giving stock back), refund orders the supplier didn't accept in time,
 * complete delivered orders nobody disputed, and end boosts whose time is up. Safe to run twice at once:
 * each payment, payout and order is locked while it's changed and every ledger posting is keyed.
 */
export async function runScheduledJobs(deps: JobDeps) {
  const now = deps.now?.() ?? new Date();
  const { summary, outcomes } = await reconcilePayments(deps);
  for (const outcome of outcomes) await notifyPaymentOutcome(deps.notify, outcome).catch(logNotifyError);

  const fulfilment: FulfilmentDeps = { db: deps.db, secret: deps.secret, now: deps.now };
  const timedOut = await processAcceptTimeouts(fulfilment);
  const autoCompleted = await processAutoComplete(fulfilment);
  for (const t of [...timedOut, ...autoCompleted]) await notifyTransition(deps.notify, t).catch(logNotifyError);

  const payouts = await reconcilePayouts(deps);
  for (const p of payouts) await notifyPayout(deps.notify, p.payoutId).catch(logNotifyError);

  const boostsExpired = await expireBoosts(deps.db, now);
  return { ...summary, acceptTimeouts: timedOut.length, autoCompleted: autoCompleted.length, payoutsSettled: payouts.length, boostsExpired };
}
