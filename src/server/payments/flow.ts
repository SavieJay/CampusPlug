import { Prisma } from "@/generated/prisma/client";
import { randomShortCode } from "@/lib/crypto";
import { AppError } from "@/server/errors";
import type { Db } from "@/server/db";
import { gatewayFor, type PaymentGateway } from "@/server/providers/payments";
import { checkPayout, type PayoutOutcome } from "@/server/payouts/payouts";
import { checkRefund, type RefundOutcome } from "@/server/refunds/refunds";
import { applyVerifiedPayment, cancelOrder, EXPIRY_GRACE_MS, expireInTx, lockPayment, type SettleOutcome } from "./settle";

export type PaymentDeps = { db: Db; gateway: PaymentGateway; now?: () => Date };

/** Our payment reference: letters and digits only (every provider accepts that), e.g. CPO7K3X9A4HQ2. */
export function paymentReference(kind: "order" | "boost", orderCode?: string): string {
  return kind === "order" ? `CPO${orderCode}${randomShortCode(4)}` : `CPB${randomShortCode(10)}`;
}

/**
 * Asks the provider for the one-time bank account of a payment row we've just created. If that fails,
 * the payment is marked failed and its order or boost cancelled (stock goes back), and the buyer is told
 * to try again: nothing was charged.
 */
export async function startTransferPayment(deps: PaymentDeps, paymentId: string, payer: { name: string; phone: string }, description: string) {
  const { db, gateway } = deps;
  const payment = await db.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { reference: true, amountKobo: true, expiresAt: true } });
  try {
    const account = await gateway.createTransferAccount({
      reference: payment.reference,
      amountKobo: payment.amountKobo,
      expiresAt: payment.expiresAt!,
      payer,
      description,
    });
    // Never show a later expiry than ours: the order's stock is only held until then.
    const expiresAt = account.expiresAt < payment.expiresAt! ? account.expiresAt : payment.expiresAt!;
    await db.payment.update({
      where: { id: paymentId },
      data: {
        transferAccountNumber: account.accountNumber,
        transferBankName: account.bankName,
        transferAccountName: account.accountName,
        providerTransactionId: account.providerTransactionId,
        expiresAt,
      },
    });
  } catch (err) {
    console.error(`[payments] couldn't start ${payment.reference} with ${gateway.name}:`, (err as Error).message);
    const now = deps.now?.() ?? new Date();
    await db.$transaction(async (tx) => {
      await lockPayment(tx, paymentId);
      const p = await tx.payment.update({
        where: { id: paymentId },
        data: { status: "FAILED" },
        select: { orders: { select: { id: true, status: true } }, boosts: { select: { id: true } } },
      });
      for (const o of p.orders) if (o.status === "PENDING_PAYMENT") await cancelOrder(tx, o.id, "payment_not_started", now);
      for (const b of p.boosts) await tx.productBoost.update({ where: { id: b.id }, data: { status: "CANCELLED" } });
    });
    throw new AppError("payment_unavailable", "We couldn't set up the bank transfer just now. Nothing was charged. Please try again.", 502);
  }
}

/**
 * Asks the provider about one payment and applies the answer. `minIntervalMs` stops a buyer pressing
 * "I've paid" from hammering the provider: a payment checked that recently is left alone.
 */
export async function checkPayment(deps: PaymentDeps, paymentId: string, opts: { minIntervalMs?: number } = {}): Promise<SettleOutcome> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const payment = await db.payment.findUniqueOrThrow({
    where: { id: paymentId },
    select: { id: true, reference: true, provider: true, status: true, lastVerifiedAt: true, amountReceivedKobo: true },
  });
  // Settled payments are still checked (a webhook for more money on them), except ones that never took any.
  if (payment.status === "REVERSED" || (payment.status === "FAILED" && payment.amountReceivedKobo === null)) return { kind: "unchanged" };
  if (opts.minIntervalMs && payment.lastVerifiedAt && now.getTime() - payment.lastVerifiedAt.getTime() < opts.minIntervalMs) {
    return { kind: "pending" };
  }
  const gateway = gatewayFor(payment.provider, deps.gateway);
  const verified = await gateway.verify(payment.reference);
  return applyVerifiedPayment(db, payment.id, verified, now);
}

export type ReconcileSummary = { checked: number; paid: number; expired: number; refundsDue: number; errors: number };

/**
 * The safety net under webhooks (PLAN §4): asks the provider about every open payment that's a minute
 * old or more, applies what it says, and closes payment windows that ran out with nothing received.
 */
export async function reconcilePayments(deps: PaymentDeps, opts: { limit?: number } = {}): Promise<{ summary: ReconcileSummary; outcomes: SettleOutcome[] }> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const open = await db.payment.findMany({
    where: {
      status: "INITIALIZED",
      provider: deps.gateway.name,
      createdAt: { lte: new Date(now.getTime() - 60_000) },
      OR: [{ lastVerifiedAt: null }, { lastVerifiedAt: { lte: new Date(now.getTime() - 60_000) } }],
    },
    orderBy: { createdAt: "asc" },
    take: opts.limit ?? 50,
    select: { id: true },
  });
  const summary: ReconcileSummary = { checked: 0, paid: 0, expired: 0, refundsDue: 0, errors: 0 };
  const outcomes: SettleOutcome[] = [];
  for (const { id } of open) {
    summary.checked++;
    try {
      const outcome = await checkPayment(deps, id);
      outcomes.push(outcome);
      if (outcome.kind === "paid") summary.paid++;
      if (outcome.kind === "expired") summary.expired++;
      if (outcome.kind === "refund_due") summary.refundsDue++;
    } catch (err) {
      summary.errors++;
      console.error(`[payments] reconcile ${id} failed:`, (err as Error).message);
    }
  }
  // Payments the provider can't be asked about (another provider's, from before a switch) still close on time.
  const stale = await db.payment.findMany({
    where: { status: "INITIALIZED", provider: { not: deps.gateway.name }, expiresAt: { lte: new Date(now.getTime() - EXPIRY_GRACE_MS) } },
    take: opts.limit ?? 50,
    select: { id: true },
  });
  for (const { id } of stale) {
    await db.$transaction(async (tx) => {
      await lockPayment(tx, id);
      const p = await tx.payment.findUniqueOrThrow({ where: { id }, select: { status: true } });
      if (p.status === "INITIALIZED") await expireInTx(tx, id, now);
    });
    summary.expired++;
  }
  return { summary, outcomes };
}

export type WebhookResult = {
  status: number;
  body: Record<string, unknown>;
  outcome?: SettleOutcome;
  payout?: { payoutId: string; outcome: PayoutOutcome };
  refund?: { refundId: string; outcome: RefundOutcome };
};

/**
 * A provider's webhook (PLAN §4): check the signature, store the event once (a replay is a no-op), then
 * ask the provider about the payment (or, for transfer events, the payout or refund) before any money moves. Errors leave the event unprocessed and
 * return 500, so the provider retries and the retry is processed.
 */
export async function handlePaymentWebhook(deps: PaymentDeps, rawBody: string, headers: Headers): Promise<WebhookResult> {
  const { db, gateway } = deps;
  const parsed = gateway.parseWebhook(rawBody, headers);
  if (!parsed.valid) {
    console.warn(`[webhooks] rejected ${gateway.name} webhook: ${parsed.reason}`);
    return { status: 401, body: { ok: false } };
  }

  let event: { id: string; processedAt: Date | null };
  try {
    event = await db.webhookEvent.create({
      data: {
        provider: gateway.name,
        eventKey: parsed.eventKey.slice(0, 200),
        eventType: parsed.eventType.slice(0, 100),
        signatureValid: true,
        payload: parsed.payload as Prisma.InputJsonValue,
      },
      select: { id: true, processedAt: true },
    });
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
    event = await db.webhookEvent.findUniqueOrThrow({
      where: { provider_eventKey: { provider: gateway.name, eventKey: parsed.eventKey.slice(0, 200) } },
      select: { id: true, processedAt: true },
    });
    if (event.processedAt) return { status: 200, body: { ok: true, duplicate: true } };
  }

  try {
    const payment = parsed.reference ? await db.payment.findUnique({ where: { reference: parsed.reference }, select: { id: true } }) : null;
    const outcome = payment ? await checkPayment(deps, payment.id) : undefined;
    // Transfer events (payouts) carry our lowercase payout reference instead.
    const payoutRow = !payment && parsed.reference ? await db.payout.findUnique({ where: { reference: parsed.reference }, select: { id: true } }) : null;
    const payout = payoutRow ? { payoutId: payoutRow.id, outcome: await checkPayout(deps, payoutRow.id) } : undefined;
    // …or a refund's (D60).
    const refundRow = !payment && !payoutRow && parsed.reference ? await db.refund.findUnique({ where: { reference: parsed.reference }, select: { id: true } }) : null;
    const refund = refundRow ? { refundId: refundRow.id, outcome: await checkRefund(deps, refundRow.id) } : undefined;
    const matched = Boolean(payment || payoutRow || refundRow);
    await db.webhookEvent.update({ where: { id: event.id }, data: { processedAt: deps.now?.() ?? new Date(), error: matched ? null : "no matching payment, payout or refund" } });
    return { status: 200, body: { ok: true }, outcome, payout, refund };
  } catch (err) {
    await db.webhookEvent.update({ where: { id: event.id }, data: { error: (err as Error).message.slice(0, 500) } });
    console.error(`[webhooks] ${gateway.name} ${parsed.eventKey} failed:`, (err as Error).message);
    return { status: 500, body: { ok: false } };
  }
}
