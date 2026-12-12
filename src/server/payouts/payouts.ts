import { z } from "zod";
import { randomShortCode } from "@/lib/crypto";
import { formatNaira, parseNairaInput, type Kobo } from "@/lib/money";
import type { SessionUser } from "@/server/auth/sessions";
import { verifyOtp } from "@/server/auth/otp";
import type { Db, DbLike, DbTx } from "@/server/db";
import { AppError } from "@/server/errors";
import { userBalanceKobo } from "@/server/ledger/balances";
import { credit, debit, platformAccount, postLedger, userAccount } from "@/server/ledger/post";
import { ACCOUNT_NAME_FIELDS, checkAccountName, verifiedSupplierName, type AccountNameCheck } from "./account-names";
import { gatewayFor, PaymentGatewayError, type Bank, type PaymentGateway, type PayoutTransferResult } from "@/server/providers/payments";

/**
 * Payouts (PLAN §3–4, DECISIONS D55–D57): suppliers and resellers withdraw their available balance to a
 * bank account checked by name enquiry. The money leaves their balance the moment they ask (into
 * PAYOUTS_IN_TRANSIT), and either reaches the bank or comes back; it's never in two places.
 */

export type PayoutDeps = { db: Db; gateway: PaymentGateway; now?: () => Date };
/** Saving a bank account also checks an SMS code, which needs the OTP secret. */
export type BankAccountDeps = PayoutDeps & { secret: string };
export type PayoutSource = "SUPPLIER" | "RESELLER";
/** Why a balance can't be withdrawn right now. */
export type PayoutBlock = "kyc" | "account_name" | "in_flight" | "too_low" | "no_bank";
export type PayoutOutcome = "paid" | "failed" | "reversed" | "pending" | "unchanged";

export const BALANCE_TYPE = { SUPPLIER: "SUPPLIER_BALANCE", RESELLER: "RESELLER_BALANCE" } as const;

/** Takes a per-user lock for the rest of the transaction, so two withdrawals (or a boost) can't spend the same naira. */
export async function lockUserFunds(tx: DbTx, userId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`funds:${userId}`}, 0))`;
}

// ───────────────────────────── Banks and accounts ─────────────────────────────

let bankCache: { provider: string; at: number; banks: Bank[] } | null = null;

/** The provider's bank list, cached for a day per process. */
export async function payoutBanks(gateway: PaymentGateway): Promise<Bank[]> {
  if (bankCache && bankCache.provider === gateway.name && Date.now() - bankCache.at < 86_400_000) return bankCache.banks;
  const banks = [...(await gateway.listBanks())].sort((a, b) => a.name.localeCompare(b.name));
  bankCache = { provider: gateway.name, at: Date.now(), banks };
  return banks;
}

export const bankAccountInput = z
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

/** Name enquiry, so the user sees whose account it is before saving it. */
export async function resolveBankAccount(deps: PayoutDeps, raw: z.input<typeof bankAccountInput>) {
  const input = bankAccountInput.parse(raw);
  const bank = (await payoutBanks(deps.gateway)).find((b) => b.code === input.bankCode);
  if (!bank) throw fieldError("bankCode", "Choose your bank");
  const resolved = await deps.gateway.resolveAccount(bank.code, input.accountNumber).catch((err: unknown) => {
    if (err instanceof PaymentGatewayError) throw new AppError("provider_unavailable", "We couldn't check that account just now. Please try again.", 502);
    throw err;
  });
  if (!resolved) throw fieldError("accountNumber", `We couldn't find that account at ${bank.name}. Check the number.`);
  return { bank, accountNumber: input.accountNumber, accountName: resolved.accountName };
}

/**
 * Saves the account payouts go to, after name enquiry and a fresh SMS code to the user's phone (D55):
 * someone who got hold of a signed-in phone still can't send earnings to their own account.
 */
export async function saveBankAccount(deps: BankAccountDeps, user: Pick<SessionUser, "id" | "phone">, raw: z.input<typeof bankAccountInput>) {
  const { db } = deps;
  const input = bankAccountInput.parse(raw);
  if (!input.otpCode) throw fieldError("otpCode", "Enter the 6-digit code we sent to your phone");
  const resolved = await resolveBankAccount(deps, input);
  const check = await verifyOtp({ db, secret: deps.secret, now: deps.now }, { phone: user.phone, purpose: "BANK_ACCOUNT", code: input.otpCode });
  if (!check.ok) {
    const message = check.reason === "wrong_code" ? `That code is not correct. ${check.attemptsLeft} left.` : check.reason === "invalid_format" ? "Enter the 6-digit code" : "That code has expired. Send a new one.";
    throw fieldError("otpCode", message);
  }
  const now = deps.now?.() ?? new Date();
  return db.$transaction(async (tx) => {
    await lockUserFunds(tx, user.id);
    await tx.bankAccount.updateMany({ where: { userId: user.id }, data: { isDefault: false } });
    // An admin's approval is for the name they saw: if the bank now gives another name, it's checked again (D72).
    const existing = await tx.bankAccount.findUnique({
      where: { userId_bankCode_accountNumber: { userId: user.id, bankCode: resolved.bank.code, accountNumber: resolved.accountNumber } },
      select: { accountName: true },
    });
    const nameChanged = existing !== null && existing.accountName !== resolved.accountName;
    const clearReview = { nameReviewStatus: null, nameReviewRequest: null, nameReviewRequestedAt: null, nameReviewReason: null, nameReviewedAt: null, nameReviewedById: null };
    return tx.bankAccount.upsert({
      where: { userId_bankCode_accountNumber: { userId: user.id, bankCode: resolved.bank.code, accountNumber: resolved.accountNumber } },
      create: {
        userId: user.id,
        bankCode: resolved.bank.code,
        bankName: resolved.bank.name,
        accountNumber: resolved.accountNumber,
        accountName: resolved.accountName,
        provider: deps.gateway.name,
        isDefault: true,
        verifiedAt: now,
      },
      // A provider's saved recipient belongs to that provider: drop it if the provider changed.
      update: {
        accountName: resolved.accountName,
        bankName: resolved.bank.name,
        isDefault: true,
        verifiedAt: now,
        provider: deps.gateway.name,
        recipientCode: null,
        ...(nameChanged ? clearReview : {}),
      },
      select: { id: true, bankName: true, accountNumber: true, accountName: true },
    });
  });
}

// ───────────────────────────── Summary for the payouts page ─────────────────────────────

export async function payoutOverview(db: DbLike, user: Pick<SessionUser, "id" | "roles">) {
  const [config, bankAccount, supplier, history] = await Promise.all([
    db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { minPayoutKobo: true } }),
    db.bankAccount.findFirst({
      where: { userId: user.id, isDefault: true },
      select: { id: true, bankName: true, accountNumber: true, verifiedAt: true, ...ACCOUNT_NAME_FIELDS },
    }),
    db.supplierProfile.findUnique({ where: { userId: user.id }, select: { kycStatus: true } }),
    db.payout.findMany({
      where: { userId: user.id },
      orderBy: { requestedAt: "desc" },
      take: 20,
      select: { id: true, source: true, amountKobo: true, status: true, requestedAt: true, paidAt: true, failureReason: true, bankAccount: { select: { bankName: true, accountNumber: true } } },
    }),
  ]);
  // Supplier earnings need the account in the verified name, or approved by an admin (D72).
  const accountName: AccountNameCheck | null =
    supplier?.kycStatus === "VERIFIED" && bankAccount ? checkAccountName(await verifiedSupplierName(db, user.id), bankAccount) : null;
  const sources: PayoutSource[] = [];
  if (user.roles.includes("SUPPLIER") && supplier) sources.push("SUPPLIER");
  if (user.roles.includes("RESELLER")) sources.push("RESELLER");
  const balances = await Promise.all(
    sources.map(async (source) => {
      const available = await userBalanceKobo(db, user.id, BALANCE_TYPE[source]);
      const open = history.find((p) => p.source === source && (p.status === "REQUESTED" || p.status === "PROCESSING")) ?? null;
      const blocked: PayoutBlock | null =
        source === "SUPPLIER" && supplier?.kycStatus !== "VERIFIED"
          ? "kyc"
          : source === "SUPPLIER" && accountName && !accountName.ok
            ? "account_name"
            : open
              ? "in_flight"
              : available < config.minPayoutKobo
                ? "too_low"
                : !bankAccount
                  ? "no_bank"
                  : null;
      return { source, available, open, blocked };
    }),
  );
  return {
    minPayoutKobo: config.minPayoutKobo,
    bankAccount: bankAccount && { id: bankAccount.id, bankName: bankAccount.bankName, accountNumber: bankAccount.accountNumber, accountName: bankAccount.accountName, verifiedAt: bankAccount.verifiedAt },
    accountName: accountName && !accountName.ok ? accountName : null,
    balances,
    history,
    kycStatus: supplier?.kycStatus ?? null,
  };
}

// ───────────────────────────── Requesting a payout ─────────────────────────────

export const payoutInput = z
  .object({
    source: z.enum(["SUPPLIER", "RESELLER"]),
    amount: z.string().trim().max(20),
  })
  .strict();

/** A new lowercase reference (Paystack requires lowercase transfer references). */
function payoutReference() {
  return `cpp${randomShortCode(16).toLowerCase()}`;
}

/** Records the payout and takes the money out of the balance, then asks the provider to send it. */
export async function requestPayout(deps: PayoutDeps, user: Pick<SessionUser, "id" | "roles">, raw: z.input<typeof payoutInput>) {
  const { db } = deps;
  const input = payoutInput.parse(raw);
  const amount = parseNairaInput(input.amount);
  if (amount === null || amount <= 0) throw fieldError("amount", "Enter an amount in naira, e.g. 5000");

  const [config, bankAccount, supplier] = await Promise.all([
    db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { minPayoutKobo: true } }),
    db.bankAccount.findFirst({ where: { userId: user.id, isDefault: true, verifiedAt: { not: null } } }),
    db.supplierProfile.findUnique({ where: { userId: user.id }, select: { kycStatus: true } }),
  ]);
  if (input.source === "SUPPLIER" && (!user.roles.includes("SUPPLIER") || !supplier)) throw new AppError("forbidden", "You don't sell as a supplier", 403);
  if (input.source === "RESELLER" && !user.roles.includes("RESELLER")) throw new AppError("forbidden", "You don't sell as a reseller", 403);
  if (input.source === "SUPPLIER" && supplier?.kycStatus !== "VERIFIED") {
    throw new AppError("kyc_required", "Verify your identity before withdrawing supplier earnings.", 403);
  }
  if (!bankAccount) throw new AppError("no_bank_account", "Add the bank account to pay into first.", 409);
  if (input.source === "SUPPLIER" && !checkAccountName(await verifiedSupplierName(db, user.id), bankAccount).ok) {
    throw new AppError(
      "account_name_mismatch",
      "Supplier earnings go only to an account in the name you verified with, or one CampusPlug has approved.",
      409,
    );
  }
  if (await db.payout.count({ where: { userId: user.id, source: input.source, status: { in: ["REQUESTED", "PROCESSING"] } } })) throw inFlight();
  if (amount < config.minPayoutKobo) throw fieldError("amount", `The smallest withdrawal is ${formatNaira(config.minPayoutKobo)}`);

  const payout = await db.$transaction(async (tx) => {
    await lockUserFunds(tx, user.id);
    const open = await tx.payout.count({ where: { userId: user.id, source: input.source, status: { in: ["REQUESTED", "PROCESSING"] } } });
    if (open > 0) throw inFlight();
    const available = await userBalanceKobo(tx, user.id, BALANCE_TYPE[input.source]);
    if (amount > available) throw fieldError("amount", `You can withdraw up to ${formatNaira(Math.max(0, available))}`);
    const created = await tx.payout.create({
      data: { userId: user.id, bankAccountId: bankAccount.id, source: input.source, amountKobo: amount, provider: deps.gateway.name, reference: payoutReference() },
      select: { id: true, reference: true },
    });
    await postLedger(tx, {
      type: "PAYOUT_INITIATED",
      idempotencyKey: `payout:${created.id}:initiated`,
      description: `Withdrawal ${created.reference}`,
      lines: [debit(userAccount(BALANCE_TYPE[input.source], user.id), amount), credit(platformAccount("PAYOUTS_IN_TRANSIT"), amount)],
    });
    return created;
  });

  await sendPayout(deps, payout.id);
  return db.payout.findUniqueOrThrow({ where: { id: payout.id }, select: { id: true, status: true, amountKobo: true, failureReason: true } });
}

/**
 * Asks the provider to send a recorded payout and applies its answer. A network error leaves it
 * REQUESTED; reconciliation asks again with the same reference, which can't pay twice.
 */
export async function sendPayout(deps: PayoutDeps, payoutId: string): Promise<PayoutTransferResult | null> {
  const { db } = deps;
  const p = await db.payout.findUniqueOrThrow({
    where: { id: payoutId },
    select: { id: true, reference: true, amountKobo: true, status: true, provider: true, bankAccount: { select: { id: true, bankCode: true, accountNumber: true, accountName: true, recipientCode: true, provider: true } } },
  });
  if (p.status !== "REQUESTED") return null;
  const gateway = gatewayFor(p.provider, deps.gateway);
  let result: PayoutTransferResult;
  try {
    result = await gateway.sendTransfer({
      reference: p.reference,
      amountKobo: p.amountKobo,
      bankCode: p.bankAccount.bankCode,
      accountNumber: p.bankAccount.accountNumber,
      accountName: p.bankAccount.accountName,
      narration: "CampusPlug earnings",
      recipientCode: p.bankAccount.provider === gateway.name ? p.bankAccount.recipientCode : null,
    });
  } catch (err) {
    console.error(`[payouts] sending ${p.reference} failed:`, (err as Error).message);
    if (err instanceof PaymentGatewayError && !err.retryable) {
      // The provider refused it outright: make sure nothing went out before giving the money back.
      const check = await gateway.verifyTransfer(p.reference).catch(() => null);
      if (check?.status === "not_found") {
        const failed: PayoutTransferResult = { status: "failed", providerTransferCode: null, failureReason: err.message.slice(0, 200) };
        await applyTransferResult(deps, p.id, failed);
        return failed;
      }
      // It did get through after all (e.g. a repeated request): apply what the provider says.
      if (check) {
        await applyTransferResult(deps, p.id, check);
        return check;
      }
    }
    return null;
  }
  if (result.recipientCode && result.recipientCode !== p.bankAccount.recipientCode) {
    await db.bankAccount.update({ where: { id: p.bankAccount.id }, data: { recipientCode: result.recipientCode } });
  }
  await applyTransferResult(deps, p.id, result);
  return result;
}

/** Applies what the provider says about a transfer. Safe to repeat: keyed postings under a row lock. */
export async function applyTransferResult(deps: PayoutDeps, payoutId: string, result: PayoutTransferResult): Promise<"paid" | "failed" | "reversed" | "pending" | "unchanged"> {
  const now = deps.now?.() ?? new Date();
  return deps.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Payout" WHERE "id" = ${payoutId} FOR UPDATE`;
    const p = await tx.payout.findUniqueOrThrow({ where: { id: payoutId }, select: { id: true, reference: true, status: true, amountKobo: true, source: true, userId: true } });
    const balance = userAccount(BALANCE_TYPE[p.source], p.userId);
    const open = p.status === "REQUESTED" || p.status === "PROCESSING";

    if (result.status === "pending") {
      if (!open) return "unchanged";
      await tx.payout.update({ where: { id: p.id }, data: { status: "PROCESSING", providerTransferCode: result.providerTransferCode ?? undefined, processedAt: now, lastCheckedAt: now } });
      return "pending";
    }
    if (result.status === "succeeded") {
      if (!open) return "unchanged";
      await tx.payout.update({ where: { id: p.id }, data: { status: "PAID", paidAt: now, processedAt: now, lastCheckedAt: now, providerTransferCode: result.providerTransferCode ?? undefined, failureReason: null } });
      await postLedger(tx, {
        type: "PAYOUT_SETTLED",
        idempotencyKey: `payout:${p.id}:settled`,
        description: `Withdrawal ${p.reference} reached the bank`,
        lines: [debit(platformAccount("PAYOUTS_IN_TRANSIT"), p.amountKobo), credit(platformAccount("BUYER_PAYMENTS"), p.amountKobo)],
      });
      return "paid";
    }
    if (result.status === "failed" && open) {
      await tx.payout.update({ where: { id: p.id }, data: { status: "FAILED", processedAt: now, lastCheckedAt: now, failureReason: result.failureReason?.slice(0, 200) ?? "Failed" } });
      await postLedger(tx, {
        type: "PAYOUT_FAILED",
        idempotencyKey: `payout:${p.id}:failed`,
        description: `Withdrawal ${p.reference} failed: back to the balance`,
        lines: [debit(platformAccount("PAYOUTS_IN_TRANSIT"), p.amountKobo), credit(balance, p.amountKobo)],
      });
      return "failed";
    }
    if (result.status === "reversed" && p.status === "PAID") {
      // The bank sent it back after it was paid.
      await tx.payout.update({ where: { id: p.id }, data: { status: "REVERSED", lastCheckedAt: now, failureReason: result.failureReason?.slice(0, 200) ?? "Reversed by the bank" } });
      await postLedger(tx, {
        type: "PAYOUT_FAILED",
        idempotencyKey: `payout:${p.id}:reversed`,
        description: `Withdrawal ${p.reference} reversed by the bank: back to the balance`,
        lines: [debit(platformAccount("BUYER_PAYMENTS"), p.amountKobo), credit(balance, p.amountKobo)],
      });
      return "reversed";
    }
    if (result.status === "reversed" && open) return applyAsFailed();
    await tx.payout.update({ where: { id: p.id }, data: { lastCheckedAt: now } });
    return "unchanged";

    async function applyAsFailed() {
      await tx.payout.update({ where: { id: p.id }, data: { status: "FAILED", processedAt: now, lastCheckedAt: now, failureReason: result.failureReason?.slice(0, 200) ?? "Reversed" } });
      await postLedger(tx, {
        type: "PAYOUT_FAILED",
        idempotencyKey: `payout:${p.id}:failed`,
        description: `Withdrawal ${p.reference} reversed before it settled: back to the balance`,
        lines: [debit(platformAccount("PAYOUTS_IN_TRANSIT"), p.amountKobo), credit(balance, p.amountKobo)],
      });
      return "failed" as const;
    }
  });
}

/** Asks the provider about one payout (webhook, or reconciliation) and applies the answer. */
export async function checkPayout(deps: PayoutDeps, payoutId: string) {
  const p = await deps.db.payout.findUniqueOrThrow({ where: { id: payoutId }, select: { id: true, reference: true, status: true, provider: true } });
  if (p.status === "FAILED" || p.status === "REVERSED") return "unchanged" as const;
  const gateway = gatewayFor(p.provider, deps.gateway);
  const result = await gateway.verifyTransfer(p.reference);
  if (result.status === "not_found") {
    // Never reached the provider (e.g. a timeout before it got there): send it now, same reference.
    if (p.status === "REQUESTED") {
      const sent = await sendPayout(deps, p.id);
      return sent?.status === "succeeded" ? "paid" : sent?.status === "failed" ? "failed" : "pending";
    }
    return "unchanged" as const;
  }
  return applyTransferResult(deps, p.id, result);
}

/** The safety net under transfer webhooks: open payouts a minute old or more, oldest first. */
export async function reconcilePayouts(deps: PayoutDeps, limit = 50) {
  const now = deps.now?.() ?? new Date();
  const minuteAgo = new Date(now.getTime() - 60_000);
  const open = await deps.db.payout.findMany({
    where: {
      status: { in: ["REQUESTED", "PROCESSING"] },
      provider: deps.gateway.name,
      requestedAt: { lte: minuteAgo },
      OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lte: minuteAgo } }],
    },
    orderBy: { requestedAt: "asc" },
    take: limit,
    select: { id: true },
  });
  const changed: { payoutId: string; outcome: string }[] = [];
  for (const { id } of open) {
    try {
      const outcome = await checkPayout(deps, id);
      if (outcome === "paid" || outcome === "failed" || outcome === "reversed") changed.push({ payoutId: id, outcome });
      else await deps.db.payout.update({ where: { id }, data: { lastCheckedAt: now } });
    } catch (err) {
      console.error(`[payouts] reconcile ${id} failed:`, (err as Error).message);
    }
  }
  return changed;
}

function inFlight() {
  return new AppError("payout_in_flight", "Your last withdrawal is still on its way. Try again when it's done.", 409);
}

function fieldError(field: string, message: string) {
  return new AppError("validation_failed", message, 422, { fields: { [field]: message } });
}

export type { Kobo };
