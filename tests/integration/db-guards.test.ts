import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbClient } from "@/server/db";
import { accountBalanceKobo } from "@/server/ledger/balances";

const db = createDbClient();
afterAll(() => db.$disconnect());

let escrowId: string;
let clearingId: string;
let revenueId: string;
const owner = `guards-${Date.now().toString(36)}`;

beforeAll(async () => {
  const mk = (type: "ESCROW" | "BUYER_PAYMENTS" | "PLATFORM_REVENUE") =>
    db.ledgerAccount.create({ data: { type, ownerKey: `${owner}-${type}` } });
  [escrowId, clearingId, revenueId] = (await Promise.all([mk("ESCROW"), mk("BUYER_PAYMENTS"), mk("PLATFORM_REVENUE")])).map((a) => a.id);
});

const key = () => `${owner}-${Math.random().toString(36).slice(2)}`;

describe("double-entry ledger", () => {
  it("accepts a balanced transaction", async () => {
    await db.ledgerTransaction.create({
      data: {
        type: "PAYMENT_CAPTURED",
        idempotencyKey: key(),
        entries: { create: [{ accountId: clearingId, amountKobo: 200_000 }, { accountId: escrowId, amountKobo: -200_000 }] },
      },
    });
    expect(await accountBalanceKobo(db, "ESCROW", `${owner}-ESCROW`)).toBe(200_000);
    expect(await accountBalanceKobo(db, "BUYER_PAYMENTS", `${owner}-BUYER_PAYMENTS`)).toBe(200_000);
  });

  it("rejects an unbalanced transaction at commit", async () => {
    const k = key();
    await expect(
      db.ledgerTransaction.create({
        data: {
          type: "PAYMENT_CAPTURED",
          idempotencyKey: k,
          entries: { create: [{ accountId: clearingId, amountKobo: 200_000 }, { accountId: escrowId, amountKobo: -199_999 }] },
        },
      }),
    ).rejects.toThrow(/unbalanced ledger transaction/);
    expect(await db.ledgerTransaction.count({ where: { idempotencyKey: k } })).toBe(0);
  });

  it("rejects a transaction with a single entry or none", async () => {
    await expect(
      db.ledgerTransaction.create({
        data: { type: "ADJUSTMENT", idempotencyKey: key(), entries: { create: [{ accountId: revenueId, amountKobo: 100 }] } },
      }),
    ).rejects.toThrow(/unbalanced/);
    await expect(db.ledgerTransaction.create({ data: { type: "ADJUSTMENT", idempotencyKey: key() } })).rejects.toThrow(/unbalanced/);
  });

  it("checks balance at commit, so entries can be written one by one inside a DB transaction", async () => {
    await db.$transaction(async (tx) => {
      const t = await tx.ledgerTransaction.create({ data: { type: "ESCROW_RELEASED", idempotencyKey: key() } });
      await tx.ledgerEntry.create({ data: { transactionId: t.id, accountId: escrowId, amountKobo: 3_000 } });
      await tx.ledgerEntry.create({ data: { transactionId: t.id, accountId: revenueId, amountKobo: -3_000 } });
    });
  });

  it("rejects zero-amount entries", async () => {
    await expect(
      db.ledgerTransaction.create({
        data: {
          type: "ADJUSTMENT",
          idempotencyKey: key(),
          entries: { create: [{ accountId: clearingId, amountKobo: 0 }, { accountId: escrowId, amountKobo: 0 }] },
        },
      }),
    ).rejects.toThrow(/LedgerEntry_amount_nonzero/);
  });

  it("makes ledger rows append-only", async () => {
    const entry = await db.ledgerEntry.findFirstOrThrow({ where: { accountId: escrowId } });
    await expect(db.ledgerEntry.update({ where: { id: entry.id }, data: { amountKobo: 1 } })).rejects.toThrow(/append-only/);
    await expect(db.ledgerEntry.delete({ where: { id: entry.id } })).rejects.toThrow(/append-only/);
    await expect(db.ledgerTransaction.deleteMany({ where: { id: entry.transactionId } })).rejects.toThrow(/append-only/);
    await expect(db.$executeRawUnsafe('TRUNCATE "LedgerEntry" CASCADE')).rejects.toThrow(/append-only/);
  });

  it("enforces idempotency keys", async () => {
    const k = key();
    const data = {
      type: "PAYMENT_CAPTURED" as const,
      idempotencyKey: k,
      entries: { create: [{ accountId: clearingId, amountKobo: 500 }, { accountId: escrowId, amountKobo: -500 }] },
    };
    await db.ledgerTransaction.create({ data });
    await expect(db.ledgerTransaction.create({ data })).rejects.toThrow();
  });
});

describe("money CHECK constraints", () => {
  it("rejects a product with a zero price or inverted margin limits, and negative stock", async () => {
    const [supplier, category, campus] = await Promise.all([
      db.supplierProfile.findFirst(),
      db.category.findFirstOrThrow(),
      db.campus.findFirstOrThrow(),
    ]);
    const supplierId =
      supplier?.id ??
      (
        await db.supplierProfile.create({
          data: {
            businessName: "Guard Test",
            slug: `guard-${Date.now()}`,
            user: { create: { phone: `+234809${String(Date.now()).slice(-7)}` } },
          },
        })
      ).id;
    const base = { supplierId, categoryId: category.id, campusId: campus.id, title: "X", description: "X" };
    await expect(db.product.create({ data: { ...base, slug: `p0-${Date.now()}`, basePriceKobo: 0 } })).rejects.toThrow(/Product_price_positive/);
    await expect(
      db.product.create({ data: { ...base, slug: `p1-${Date.now()}`, basePriceKobo: 100, marginMinKobo: 500, marginMaxKobo: 100 } }),
    ).rejects.toThrow(/Product_margin_limits/);
    const ok = await db.product.create({ data: { ...base, slug: `p2-${Date.now()}`, basePriceKobo: 100 } });
    await expect(db.productVariant.create({ data: { productId: ok.id, label: "Default", stock: -1 } })).rejects.toThrow(/stock_nonneg/);
  });

  it("allows only one PlatformConfig row and sane fee rates", async () => {
    await expect(db.platformConfig.create({ data: { id: 2 } })).rejects.toThrow(/PlatformConfig_singleton/);
    await expect(db.platformConfig.update({ where: { id: 1 }, data: { platformFeeBps: 10_001 } })).rejects.toThrow(/PlatformConfig_ranges/);
  });
});
