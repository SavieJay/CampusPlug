import { koboFromDb, type Kobo } from "@/lib/money";
import type { LedgerAccountType } from "@/generated/prisma/enums";
import type { DbLike } from "@/server/db";

/** Accounts whose normal balance is a credit (money the platform holds or owes). */
const CREDIT_NORMAL: ReadonlySet<LedgerAccountType> = new Set([
  "ESCROW",
  "SUPPLIER_BALANCE",
  "RESELLER_BALANCE",
  "PLATFORM_REVENUE",
  "REFUNDS",
  "PAYOUTS_IN_TRANSIT",
]);

/**
 * Balance of one ledger account in its natural sign: for credit-normal accounts (balances owed to
 * users, escrow, revenue) a positive number means money held/owed; for debit-normal accounts
 * (gateway clearing, fees) a positive number means money received/spent.
 */
export async function accountBalanceKobo(db: DbLike, type: LedgerAccountType, ownerKey: string): Promise<Kobo> {
  const agg = await db.ledgerEntry.aggregate({
    where: { account: { type, ownerKey } },
    _sum: { amountKobo: true },
  });
  const raw = koboFromDb(agg._sum.amountKobo);
  // `0 - 0` is -0 in JavaScript: normalise it so "nothing" is always plain 0.
  return CREDIT_NORMAL.has(type) && raw !== 0 ? -raw : raw;
}

/**
 * Available (withdrawable) balance for a user's supplier or reseller earnings. A supplier balance can be
 * negative after pay-on-delivery orders: the supplier collected the cash and owes the reseller's margin.
 */
export function userBalanceKobo(db: DbLike, userId: string, type: "SUPPLIER_BALANCE" | "RESELLER_BALANCE") {
  return accountBalanceKobo(db, type, userId);
}
