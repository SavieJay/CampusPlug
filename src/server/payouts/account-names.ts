import { z } from "zod";
import { namesMatch } from "@/lib/names";
import { audit } from "@/server/admin/audit";
import type { Db, DbLike } from "@/server/db";
import { AppError } from "@/server/errors";

/**
 * Supplier earnings go only to an account in the name the supplier verified with (KYC, D65), or to one an admin
 * approved, such as a business account (D72). Without this, someone verified with another person's BVN could send
 * the earnings to any account. Reseller profit isn't affected: resellers don't verify (D65).
 */

export type AccountForNameCheck = {
  accountName: string;
  nameReviewStatus: "PENDING" | "APPROVED" | "REJECTED" | null;
  nameReviewReason: string | null;
};

export type AccountNameCheck =
  | { ok: true; reason: "match" | "approved" }
  | { ok: false; reason: "mismatch" | "pending" | "rejected"; verifiedName: string | null; accountName: string; rejectReason: string | null };

export const ACCOUNT_NAME_FIELDS = { accountName: true, nameReviewStatus: true, nameReviewReason: true } as const;

/** The name on the supplier's verified identity record; null when none was kept (an admin then checks the account). */
export async function verifiedSupplierName(db: DbLike, userId: string): Promise<string | null> {
  const check = await db.kycCheck.findFirst({
    where: { userId, status: "VERIFIED", matchedName: { not: null } },
    orderBy: { verifiedAt: "desc" },
    select: { matchedName: true },
  });
  return check?.matchedName ?? null;
}

export function checkAccountName(verifiedName: string | null, account: AccountForNameCheck): AccountNameCheck {
  if (account.nameReviewStatus === "APPROVED") return { ok: true, reason: "approved" };
  if (verifiedName && namesMatch(verifiedName, account.accountName)) return { ok: true, reason: "match" };
  const reason = account.nameReviewStatus === "PENDING" ? "pending" : account.nameReviewStatus === "REJECTED" ? "rejected" : "mismatch";
  return { ok: false, reason, verifiedName, accountName: account.accountName, rejectReason: account.nameReviewStatus === "REJECTED" ? account.nameReviewReason : null };
}

// ───────────────────────────── Supplier: ask for approval ─────────────────────────────

export const accountReviewRequestInput = z
  .object({
    note: z
      .string()
      .trim()
      .min(3, "Say whose account it is, e.g. your business name and CAC number")
      .max(300, "Keep it under 300 characters"),
  })
  .strict();

/** A supplier asks an admin to approve their saved account for supplier earnings (a business account, say). */
export async function requestAccountReview(db: Db, userId: string, raw: z.input<typeof accountReviewRequestInput>, now = new Date()) {
  const input = accountReviewRequestInput.parse(raw);
  const supplier = await db.supplierProfile.findUnique({ where: { userId }, select: { kycStatus: true } });
  if (!supplier) throw new AppError("forbidden", "You don't sell as a supplier", 403);
  if (supplier.kycStatus !== "VERIFIED") throw new AppError("kyc_required", "Verify your identity first. Then we can check your account against it.", 409);
  const account = await db.bankAccount.findFirst({ where: { userId, isDefault: true, verifiedAt: { not: null } }, select: { id: true, ...ACCOUNT_NAME_FIELDS } });
  if (!account) throw new AppError("no_bank_account", "Add the bank account to pay into first.", 409);
  const check = checkAccountName(await verifiedSupplierName(db, userId), account);
  if (check.ok) throw new AppError("conflict", "This account can already receive your supplier earnings.", 409);
  if (check.reason === "pending") throw new AppError("conflict", "We're already checking this account.", 409);
  // Only an account still waiting for a decision (or turned down) changes; a decision made meanwhile isn't undone.
  const { count } = await db.bankAccount.updateMany({
    where: { id: account.id, OR: [{ nameReviewStatus: null }, { nameReviewStatus: "REJECTED" }] },
    data: { nameReviewStatus: "PENDING", nameReviewRequest: input.note, nameReviewRequestedAt: now, nameReviewReason: null, nameReviewedAt: null, nameReviewedById: null },
  });
  if (count === 0) throw new AppError("conflict", "This account was just checked. Refresh the page.", 409);
  return { status: "PENDING" as const };
}

// ───────────────────────────── Admin ─────────────────────────────

/** Accounts waiting for an admin, oldest first, with the name each supplier verified with. */
export async function pendingAccountReviews(db: DbLike) {
  const accounts = await db.bankAccount.findMany({
    where: { nameReviewStatus: "PENDING" },
    orderBy: { nameReviewRequestedAt: "asc" },
    take: 100,
    select: {
      id: true,
      bankName: true,
      accountNumber: true,
      accountName: true,
      nameReviewRequest: true,
      nameReviewRequestedAt: true,
      user: { select: { id: true, name: true, phone: true, supplierProfile: { select: { businessName: true } } } },
    },
  });
  return Promise.all(accounts.map(async (a) => ({ ...a, verifiedName: await verifiedSupplierName(db, a.user.id) })));
}

export const accountReviewDecisionInput = z
  .object({ decision: z.enum(["approve", "reject"]), reason: z.string().trim().max(200).optional() })
  .strict();

export async function decideAccountReview(db: Db, adminId: string, accountId: string, raw: z.input<typeof accountReviewDecisionInput>, now = new Date()) {
  const input = accountReviewDecisionInput.parse(raw);
  if (input.decision === "reject" && (!input.reason || input.reason.length < 3)) {
    throw new AppError("validation_failed", "Say why, for the supplier", 422, { fields: { reason: "Say why, for the supplier" } });
  }
  const status = input.decision === "approve" ? ("APPROVED" as const) : ("REJECTED" as const);
  return db.$transaction(async (tx) => {
    const account = await tx.bankAccount.findUnique({ where: { id: accountId }, select: { id: true, userId: true, accountName: true, nameReviewStatus: true } });
    if (!account) throw new AppError("not_found", "Account not found", 404);
    const { count } = await tx.bankAccount.updateMany({
      where: { id: account.id, nameReviewStatus: "PENDING" },
      data: { nameReviewStatus: status, nameReviewReason: status === "REJECTED" ? input.reason : null, nameReviewedAt: now, nameReviewedById: adminId },
    });
    if (count === 0) throw new AppError("conflict", "This account has already been decided.", 409);
    await audit(tx, adminId, `bank_account.${input.decision}`, { type: "BankAccount", id: account.id }, {
      accountName: account.accountName,
      ...(input.reason ? { reason: input.reason } : {}),
    });
    return { status, userId: account.userId };
  });
}
