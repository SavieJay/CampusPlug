import { z } from "zod";
import { randomShortCode } from "@/lib/crypto";
import { verifyOtp } from "@/server/auth/otp";
import type { Db, DbLike, DbTx } from "@/server/db";
import { AppError } from "@/server/errors";
import { audit } from "@/server/admin/audit";
import { credit, debit, platformAccount, postLedger } from "@/server/ledger/post";
import { resolveBankAccount, type PayoutDeps } from "@/server/payouts/payouts";
import { gatewayFor, PaymentGatewayError, type PayoutTransferResult } from "@/server/providers/payments";

/**
 * Refunds (PLAN §3, DECISIONS D60). Money owed back to a buyer is recorded the moment it's owed (into
 * the ledger's REFUNDS account, and as a `Refund` row). It's sent once someone says where to: the buyer
 * on their tracking page (with an SMS code to the phone that ordered), or an admin. When the bank has it,
 * REFUNDS → BUYER_PAYMENTS. A failed transfer leaves it owed, to be sent again to the same or another
 * account; nothing moves in the ledger until money has actually left.
 */

export type RefundReason = "order_not_filled" | "dispute" | "overpaid" | "underpaid" | "late";
export type RefundOutcome = "sent" | "failed" | "reversed" | "pending" | "unchanged";
export type RefundDeps = PayoutDeps;

export const REFUND_REASON_TEXT: Record<string, string> = {
  order_not_filled: "The order couldn't be filled",
  dispute: "Refund after a reported problem",
  overpaid: "Paid more than the order total",
  underpaid: "Paid less than the order total (order cancelled)",
  late: "Paid after the order had closed",
};

/**
 * Records a refund owed, in the same transaction as the ledger posting into REFUNDS. When the refund is
 * for a payment, the payment's `refundDueKobo` goes up too, unless the caller has set it already.
 */
export async function recordRefundOwed(
  tx: DbTx,
  input: { orderId?: string | null; paymentId?: string | null; buyerPhone: string; amountKobo: number; reason: RefundReason; bumpPayment?: boolean },
) {
  if (input.amountKobo <= 0) return null;
  const refund = await tx.refund.create({
    data: { orderId: input.orderId ?? null, paymentId: input.paymentId ?? null, buyerPhone: input.buyerPhone, amountKobo: input.amountKobo, reason: input.reason },
    select: { id: true },
  });
  if (input.paymentId && input.bumpPayment !== false) {
    await tx.payment.update({ where: { id: input.paymentId }, data: { refundDueKobo: { increment: input.amountKobo } } });
  }
  return refund.id;
}

// ───────────────────────────── Where it goes ─────────────────────────────

export const refundAccountInput = z
  .object({
    bankCode: z.string().trim().min(1, "Choose your bank").max(20),
    accountNumber: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s/g, ""))
      .pipe(z.string().regex(/^\d{10}$/, "Enter your 10-digit account number")),
    otpCode: z.string().trim().max(10).optional(),
  })
  .strict();

/** What the tracking page shows: refunds on this order and where each stands. */
export async function refundsForOrder(db: DbLike, orderId: string) {
  return db.refund.findMany({
    where: { orderId },
    orderBy: { createdAt: "asc" },
    select: { id: true, amountKobo: true, reason: true, status: true, bankName: true, accountNumber: true, accountName: true, failureReason: true, sentAt: true },
  });
}

/** Refunds on an order still waiting for an account (or for a new one after a failed attempt). */
async function owedForOrder(db: DbLike, orderId: string) {
  return db.refund.findMany({ where: { orderId, status: "OWED" }, select: { id: true } });
}

/**
 * The buyer says where their refund goes (tracking page). Proven with a fresh code texted to the phone
 * that placed the order: the tracking link alone may have been forwarded (D44), and this moves money.
 */
export async function setRefundAccountByBuyer(deps: RefundDeps & { secret: string }, token: string, raw: z.input<typeof refundAccountInput>) {
  const input = refundAccountInput.parse(raw);
  const order = await deps.db.order.findUnique({ where: { trackingToken: token }, select: { id: true, buyerPhone: true } });
  if (!order) throw new AppError("not_found", "Order not found", 404);
  const owed = await owedForOrder(deps.db, order.id);
  if (owed.length === 0) throw new AppError("nothing_owed", "There's no refund waiting on this order.", 409);
  if (!input.otpCode) throw fieldError("otpCode", "Enter the 6-digit code we sent to your phone");
  const resolved = await resolveBankAccount(deps, input);
  const check = await verifyOtp({ db: deps.db, secret: deps.secret, now: deps.now }, { phone: order.buyerPhone, purpose: "REFUND_ACCOUNT", code: input.otpCode });
  if (!check.ok) {
    const message = check.reason === "wrong_code" ? `That code is not correct. ${check.attemptsLeft} left.` : check.reason === "invalid_format" ? "Enter the 6-digit code" : "That code has expired. Send a new one.";
    throw fieldError("otpCode", message);
  }
  const destination = { bankCode: resolved.bank.code, bankName: resolved.bank.name, accountNumber: resolved.accountNumber, accountName: resolved.accountName };
  const results: { refundId: string; outcome: RefundOutcome }[] = [];
  for (const { id } of owed) {
    await deps.db.refund.updateMany({ where: { id, status: "OWED" }, data: { ...destination, provider: deps.gateway.name } });
    results.push({ refundId: id, outcome: await sendRefund(deps, id) });
  }
  return { accountName: resolved.accountName, results };
}

/** An admin sends a refund to an account the buyer gave them (support chat, phone call). */
export async function setRefundAccountByAdmin(deps: RefundDeps, adminId: string, refundId: string, raw: z.input<typeof refundAccountInput>) {
  const input = refundAccountInput.parse(raw);
  const refund = await deps.db.refund.findUnique({ where: { id: refundId }, select: { id: true, status: true } });
  if (!refund) throw new AppError("not_found", "Refund not found", 404);
  if (refund.status !== "OWED") throw new AppError("conflict", "This refund is already on its way or sent.", 409);
  const resolved = await resolveBankAccount(deps, input);
  const { count } = await deps.db.refund.updateMany({
    where: { id: refundId, status: "OWED" },
    data: { bankCode: resolved.bank.code, bankName: resolved.bank.name, accountNumber: resolved.accountNumber, accountName: resolved.accountName, provider: deps.gateway.name },
  });
  if (count !== 1) throw new AppError("conflict", "This refund just changed. Refresh and try again.", 409);
  await audit(deps.db, adminId, "refund.send", { type: "Refund", id: refundId }, { bankName: resolved.bank.name, last4: resolved.accountNumber.slice(-4), accountName: resolved.accountName });
  return { accountName: resolved.accountName, outcome: await sendRefund(deps, refundId) };
}

/** An admin records a refund paid outside the app (e.g. from the provider's dashboard or a bank app). */
export async function markRefundSentManually(db: Db, adminId: string, refundId: string, note: string, now = new Date()) {
  const clean = note.trim().slice(0, 200);
  if (clean.length < 3) throw fieldError("note", "Say how it was sent, e.g. the transfer reference");
  await db.$transaction(async (tx) => {
    await lockRefund(tx, refundId);
    const r = await tx.refund.findUnique({ where: { id: refundId }, select: { id: true, status: true, amountKobo: true, attempts: true, orderId: true, paymentId: true } });
    if (!r) throw new AppError("not_found", "Refund not found", 404);
    if (r.status !== "OWED") throw new AppError("conflict", "This refund is already on its way or sent.", 409);
    await tx.refund.update({ where: { id: r.id }, data: { status: "SENT", sentAt: now, manualNote: clean, sentById: adminId, failureReason: null } });
    await postSent(tx, r, `manual`);
    await audit(tx, adminId, "refund.mark_sent", { type: "Refund", id: r.id }, { note: clean, amountKobo: r.amountKobo });
  });
}

// ───────────────────────────── Sending ─────────────────────────────

async function lockRefund(tx: DbTx, refundId: string) {
  await tx.$queryRaw`SELECT 1 FROM "Refund" WHERE "id" = ${refundId} FOR UPDATE`;
}

async function postSent(tx: DbTx, r: { id: string; amountKobo: number; attempts: number; orderId: string | null; paymentId: string | null }, attempt: string | number) {
  await postLedger(tx, {
    type: "REFUND_SENT",
    idempotencyKey: `refund:${r.id}:sent:${attempt}`,
    description: `Refund ${r.id} sent to the buyer`,
    orderId: r.orderId,
    paymentId: r.paymentId,
    refundId: r.id,
    lines: [debit(platformAccount("REFUNDS"), r.amountKobo), credit(platformAccount("BUYER_PAYMENTS"), r.amountKobo)],
  });
}

/**
 * Starts a new attempt for an owed refund that has an account, then asks the provider to send it. Each
 * attempt has its own reference, kept while it's in flight, so a timeout is retried with the same one.
 */
export async function sendRefund(deps: RefundDeps, refundId: string): Promise<RefundOutcome> {
  const started = await deps.db.$transaction(async (tx) => {
    await lockRefund(tx, refundId);
    const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId }, select: { status: true, accountNumber: true, attempts: true } });
    if (r.status !== "OWED" || !r.accountNumber) return false;
    await tx.refund.update({
      where: { id: refundId },
      data: { status: "SENDING", attempts: r.attempts + 1, reference: `cpr${randomShortCode(16).toLowerCase()}`, provider: deps.gateway.name, providerTransferCode: null, failureReason: null, lastCheckedAt: null },
    });
    return true;
  });
  if (!started) return "unchanged";
  return transmit(deps, refundId);
}

/** Sends (or re-sends, same reference) the refund's current attempt. Network errors leave it SENDING for reconciliation. */
async function transmit(deps: RefundDeps, refundId: string): Promise<RefundOutcome> {
  const r = await deps.db.refund.findUniqueOrThrow({
    where: { id: refundId },
    select: { id: true, status: true, reference: true, amountKobo: true, bankCode: true, accountNumber: true, accountName: true, provider: true },
  });
  if (r.status !== "SENDING" || !r.reference || !r.bankCode || !r.accountNumber || !r.accountName) return "unchanged";
  const gateway = gatewayFor(r.provider ?? deps.gateway.name, deps.gateway);
  let result: PayoutTransferResult;
  try {
    result = await gateway.sendTransfer({
      reference: r.reference,
      amountKobo: r.amountKobo,
      bankCode: r.bankCode,
      accountNumber: r.accountNumber,
      accountName: r.accountName,
      narration: "CampusPlug refund",
      recipientCode: null,
    });
  } catch (err) {
    console.error(`[refunds] sending ${r.reference} failed:`, (err as Error).message);
    if (err instanceof PaymentGatewayError && !err.retryable) {
      const check = await gateway.verifyTransfer(r.reference).catch(() => null);
      if (check?.status === "not_found") return applyRefundTransferResult(deps, r.id, { status: "failed", providerTransferCode: null, failureReason: err.message.slice(0, 200) });
      if (check) return applyRefundTransferResult(deps, r.id, check);
    }
    return "pending";
  }
  return applyRefundTransferResult(deps, r.id, result);
}

/** Applies what the provider says about a refund's transfer. Safe to repeat. */
export async function applyRefundTransferResult(deps: RefundDeps, refundId: string, result: PayoutTransferResult): Promise<RefundOutcome> {
  const now = deps.now?.() ?? new Date();
  return deps.db.$transaction(async (tx) => {
    await lockRefund(tx, refundId);
    const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId }, select: { id: true, status: true, amountKobo: true, attempts: true, orderId: true, paymentId: true } });
    const sending = r.status === "SENDING";
    switch (result.status) {
      case "pending":
        if (!sending) return "unchanged";
        await tx.refund.update({ where: { id: r.id }, data: { providerTransferCode: result.providerTransferCode ?? undefined, lastCheckedAt: now } });
        return "pending";
      case "succeeded":
        if (!sending) return "unchanged";
        await tx.refund.update({ where: { id: r.id }, data: { status: "SENT", sentAt: now, lastCheckedAt: now, providerTransferCode: result.providerTransferCode ?? undefined } });
        await postSent(tx, r, r.attempts);
        return "sent";
      case "failed":
        if (!sending) return "unchanged";
        await tx.refund.update({ where: { id: r.id }, data: { status: "OWED", lastCheckedAt: now, failureReason: result.failureReason?.slice(0, 200) ?? "The transfer failed" } });
        return "failed";
      case "reversed":
        if (sending) {
          await tx.refund.update({ where: { id: r.id }, data: { status: "OWED", lastCheckedAt: now, failureReason: result.failureReason?.slice(0, 200) ?? "Reversed by the bank" } });
          return "failed";
        }
        if (r.status !== "SENT") return "unchanged";
        // The bank sent it back after it was paid: owed again.
        await tx.refund.update({ where: { id: r.id }, data: { status: "OWED", sentAt: null, lastCheckedAt: now, failureReason: result.failureReason?.slice(0, 200) ?? "Reversed by the bank" } });
        await postLedger(tx, {
          type: "REFUND",
          idempotencyKey: `refund:${r.id}:reversed:${r.attempts}`,
          description: `Refund ${r.id} reversed by the bank: owed again`,
          orderId: r.orderId,
          paymentId: r.paymentId,
          refundId: r.id,
          lines: [debit(platformAccount("BUYER_PAYMENTS"), r.amountKobo), credit(platformAccount("REFUNDS"), r.amountKobo)],
        });
        return "reversed";
    }
    return "unchanged";
  });
}

/** Asks the provider about a refund in flight (webhook or reconciliation). */
export async function checkRefund(deps: RefundDeps, refundId: string): Promise<RefundOutcome> {
  const r = await deps.db.refund.findUniqueOrThrow({ where: { id: refundId }, select: { id: true, status: true, reference: true, provider: true } });
  if (!r.reference || r.status === "OWED") return "unchanged";
  const gateway = gatewayFor(r.provider ?? deps.gateway.name, deps.gateway);
  const result = await gateway.verifyTransfer(r.reference);
  if (result.status === "not_found") return r.status === "SENDING" ? transmit(deps, r.id) : "unchanged";
  return applyRefundTransferResult(deps, r.id, result);
}

/** The safety net under transfer webhooks, as for payouts. */
export async function reconcileRefunds(deps: RefundDeps, limit = 50) {
  const now = deps.now?.() ?? new Date();
  const minuteAgo = new Date(now.getTime() - 60_000);
  const open = await deps.db.refund.findMany({
    where: { status: "SENDING", provider: deps.gateway.name, updatedAt: { lte: minuteAgo }, OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lte: minuteAgo } }] },
    orderBy: { updatedAt: "asc" },
    take: limit,
    select: { id: true },
  });
  const changed: { refundId: string; outcome: RefundOutcome }[] = [];
  for (const { id } of open) {
    try {
      const outcome = await checkRefund(deps, id);
      if (outcome === "sent" || outcome === "failed" || outcome === "reversed") changed.push({ refundId: id, outcome });
      else await deps.db.refund.update({ where: { id }, data: { lastCheckedAt: now } });
    } catch (err) {
      console.error(`[refunds] reconcile ${id} failed:`, (err as Error).message);
    }
  }
  return changed;
}

function fieldError(field: string, message: string) {
  return new AppError("validation_failed", message, 422, { fields: { [field]: message } });
}
