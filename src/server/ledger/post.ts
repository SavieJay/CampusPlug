import type { LedgerAccountType, LedgerTxnType } from "@/generated/prisma/enums";
import { assertKobo, MoneyError, type Kobo } from "@/lib/money";
import type { DbLike } from "@/server/db";

/** Owner key of the platform's own accounts (escrow, revenue, clearing, refunds owed, gateway fees). */
export const PLATFORM = "platform";

export type LedgerAccountRef = { type: LedgerAccountType; ownerKey: string; userId?: string | null };

export const platformAccount = (type: LedgerAccountType): LedgerAccountRef => ({ type, ownerKey: PLATFORM });
export const userAccount = (type: "SUPPLIER_BALANCE" | "RESELLER_BALANCE", userId: string): LedgerAccountRef => ({
  type,
  ownerKey: userId,
  userId,
});

/** A signed amount on one account: debit > 0, credit < 0 (as stored in `LedgerEntry`). */
export type LedgerLine = { account: LedgerAccountRef; amountKobo: Kobo };

export const debit = (account: LedgerAccountRef, amountKobo: Kobo): LedgerLine => ({ account, amountKobo });
export const credit = (account: LedgerAccountRef, amountKobo: Kobo): LedgerLine => ({ account, amountKobo: -amountKobo });

export type PostInput = {
  type: LedgerTxnType;
  /** Makes the posting idempotent: posting the same key twice records it once. */
  idempotencyKey: string;
  description: string;
  orderId?: string | null;
  paymentId?: string | null;
  boostId?: string | null;
  refundId?: string | null;
  lines: LedgerLine[];
};

/**
 * Records one balanced ledger transaction. Zero lines are dropped; the rest must sum to zero (the
 * database checks this again at commit). Lines on the same account are merged. Returns the transaction
 * id and whether it was new: a repeat of the same idempotency key is a no-op. Run it inside the same
 * database transaction as the state change it records.
 */
export async function postLedger(db: DbLike, input: PostInput): Promise<{ id: string; created: boolean }> {
  const merged = new Map<string, LedgerLine>();
  for (const line of input.lines) {
    assertKobo(line.amountKobo, "ledger amount");
    const key = `${line.account.type}:${line.account.ownerKey}`;
    const prev = merged.get(key);
    merged.set(key, { account: line.account, amountKobo: (prev?.amountKobo ?? 0) + line.amountKobo });
  }
  const lines = [...merged.values()].filter((l) => l.amountKobo !== 0);
  const sum = lines.reduce((s, l) => s + l.amountKobo, 0);
  if (sum !== 0) throw new MoneyError(`unbalanced ledger posting ${input.idempotencyKey}: sums to ${sum}`);
  if (lines.length < 2) throw new MoneyError(`ledger posting ${input.idempotencyKey} needs at least two accounts`);

  const existing = await db.ledgerTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true } });
  if (existing) return { id: existing.id, created: false };

  const accountIds = await Promise.all(lines.map((l) => ledgerAccountId(db, l.account)));
  // Callers hold a row lock on the payment or order being posted for, so two requests can't race past
  // the check above; if one did, the unique key would still reject the second insert.
  const txn = await db.ledgerTransaction.create({
    data: {
      type: input.type,
      idempotencyKey: input.idempotencyKey,
      description: input.description,
      orderId: input.orderId ?? null,
      paymentId: input.paymentId ?? null,
      boostId: input.boostId ?? null,
      refundId: input.refundId ?? null,
      entries: { create: lines.map((l, i) => ({ accountId: accountIds[i]!, amountKobo: l.amountKobo })) },
    },
    select: { id: true },
  });
  return { id: txn.id, created: true };
}

async function ledgerAccountId(db: DbLike, ref: LedgerAccountRef): Promise<string> {
  const account = await db.ledgerAccount.upsert({
    where: { type_ownerKey: { type: ref.type, ownerKey: ref.ownerKey } },
    create: { type: ref.type, ownerKey: ref.ownerKey, userId: ref.userId ?? null },
    update: {},
    select: { id: true },
  });
  return account.id;
}
