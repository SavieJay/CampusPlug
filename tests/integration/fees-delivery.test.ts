import { afterAll, describe, expect, it } from "vitest";
import { completeOnboarding, deleteAccount } from "@/server/auth/accounts";
import { deliveryOptionsFor, saveDeliveryRates } from "@/server/catalogue/delivery-rates";
import { createDbClient } from "@/server/db";
import { splitOrderMoney } from "@/server/money/pricing";
import { anyCampus, createCatalogueFixture, createUser } from "../support/factories";

const db = createDbClient();
afterAll(() => db.$disconnect());

async function newSupplier() {
  const campus = await anyCampus(db);
  const user = await createUser(db, { onboarded: false });
  await completeOnboarding(
    db,
    user.id,
    { name: "Rate Tester", homeCampusId: campus.id, consent: true, becomeSupplier: true, businessName: `Rates ${user.id.slice(-6)}` },
    { consentVersion: "test" },
  );
  const profile = await db.supplierProfile.findUniqueOrThrow({ where: { userId: user.id } });
  return { user, profile, campus };
}

describe("platform config after the fee decision", () => {
  it("charges 10% of the reseller margin and has no per-order supplier fee", async () => {
    const config = await db.platformConfig.findUniqueOrThrow({ where: { id: 1 } });
    expect(config.platformFeeBps).toBe(1_000);
    expect(config).not.toHaveProperty("supplierFlatFeeKobo");
    expect(config.podMaxOrderKobo).toBe(1_000_000);
    expect(config.podTrustedMinOrders).toBe(3);
  });

  it("seeds boost plans", async () => {
    const plans = await db.boostPlan.findMany({ orderBy: { sortOrder: "asc" } });
    expect(plans.map((p) => p.durationHours)).toEqual([24, 72, 168]);
  });
});

describe("order money guards", () => {
  it("accepts an order whose supplier earnings are base + delivery, and rejects the old split", async () => {
    const { storefront: store, supplier } = await createCatalogueFixture(db);
    const money = splitOrderMoney({ itemsBaseKobo: 150_000, itemsMarginKobo: 30_000, deliveryFeeKobo: 20_000, platformFeeBps: 1_000 });
    const base = {
      storefrontId: store.id,
      resellerId: store.resellerId,
      supplierId: supplier.id,
      buyerPhone: "+2348091112222",
      buyerName: "Guard Buyer",
      campusId: supplier.campusId!,
      deliveryMethod: "CAMPUS_DELIVERY" as const,
      paymentMethod: "BANK_TRANSFER" as const,
      feeSnapshot: { platformFeeBps: 1_000 },
      ...money,
    };
    const ok = await db.order.create({ data: { ...base, code: `CP-G${Date.now()}`, trackingToken: `t-${Date.now()}` } });
    expect(ok.supplierEarningsKobo).toBe(170_000);

    await expect(
      db.order.create({
        data: { ...base, supplierEarningsKobo: 150_000, code: `CP-H${Date.now()}`, trackingToken: `u-${Date.now()}` },
      }),
    ).rejects.toThrow(/Order_amounts/);
    await db.order.delete({ where: { id: ok.id } });
  });

  it("rejects negative delivery rates and active boosts without dates", async () => {
    const { profile, campus } = await newSupplier();
    await expect(
      db.supplierDeliveryRate.create({ data: { supplierId: profile.id, campusId: campus.id, method: "SUPPLIER_ARRANGED", feeKobo: -1 } }),
    ).rejects.toThrow(/SupplierDeliveryRate_fee_nonneg/);

    const { product } = await createCatalogueFixture(db);
    const plan = await db.boostPlan.findFirstOrThrow();
    const boost = { productId: product.id, supplierId: product.supplierId, planId: plan.id, priceKobo: plan.priceKobo, durationHours: plan.durationHours };
    await expect(db.productBoost.create({ data: { ...boost, status: "ACTIVE" } })).rejects.toThrow(/ProductBoost_values/);
    const now = new Date();
    await expect(
      db.productBoost.create({ data: { ...boost, status: "ACTIVE", startsAt: now, endsAt: new Date(now.getTime() - 1) } }),
    ).rejects.toThrow(/ProductBoost_values/);
    const created = await db.productBoost.create({
      data: { ...boost, status: "ACTIVE", startsAt: now, endsAt: new Date(now.getTime() + 3_600_000) },
    });
    await db.productBoost.delete({ where: { id: created.id } });
  });
});

describe("supplier delivery rates", () => {
  it("a new supplier starts with pickup and campus delivery on their campus, at the suggested fees", async () => {
    const { profile, campus } = await newSupplier();
    const options = await deliveryOptionsFor(db, profile.id, campus.id);
    expect(options).toEqual([
      { method: "PICKUP_POINT", feeKobo: campus.defaultPickupFeeKobo, note: null },
      { method: "CAMPUS_DELIVERY", feeKobo: campus.defaultDeliveryFeeKobo, note: null },
    ]);
  });

  it("suppliers set their own fees, add other campuses and switch methods off", async () => {
    const { profile, campus } = await newSupplier();
    const lasu = await db.campus.findUniqueOrThrow({ where: { slug: "lasu" } });
    await saveDeliveryRates(db, profile.id, {
      rates: [
        { campusId: campus.id, method: "PICKUP_POINT", fee: "0", isActive: true },
        { campusId: campus.id, method: "CAMPUS_DELIVERY", fee: "350", isActive: false },
        { campusId: lasu.id, method: "SUPPLIER_ARRANGED", fee: "1,500", isActive: true, note: "Dispatch rider" },
      ],
    });
    expect(await deliveryOptionsFor(db, profile.id, campus.id)).toEqual([{ method: "PICKUP_POINT", feeKobo: 0, note: null }]);
    expect(await deliveryOptionsFor(db, profile.id, lasu.id)).toEqual([{ method: "SUPPLIER_ARRANGED", feeKobo: 150_000, note: "Dispatch rider" }]);

    // Rates left out of the list are removed.
    await saveDeliveryRates(db, profile.id, { rates: [{ campusId: campus.id, method: "PICKUP_POINT", fee: "100", isActive: true }] });
    expect(await db.supplierDeliveryRate.count({ where: { supplierId: profile.id } })).toBe(1);
  });

  it("refuses bad fees, duplicates and turning everything off", async () => {
    const { profile, campus } = await newSupplier();
    await expect(
      saveDeliveryRates(db, profile.id, { rates: [{ campusId: campus.id, method: "PICKUP_POINT", fee: "abc", isActive: true }] }),
    ).rejects.toThrow(/amount in naira/);
    await expect(
      saveDeliveryRates(db, profile.id, { rates: [{ campusId: campus.id, method: "PICKUP_POINT", fee: "25000", isActive: true }] }),
    ).rejects.toThrow(/20,000/);
    await expect(
      saveDeliveryRates(db, profile.id, {
        rates: [
          { campusId: campus.id, method: "PICKUP_POINT", fee: "0", isActive: true },
          { campusId: campus.id, method: "PICKUP_POINT", fee: "10", isActive: true },
        ],
      }),
    ).rejects.toThrow(/Listed twice/);
    await expect(
      saveDeliveryRates(db, profile.id, { rates: [{ campusId: campus.id, method: "PICKUP_POINT", fee: "0", isActive: false }] }),
    ).rejects.toMatchObject({ code: "no_delivery_option" });
  });
});

describe("account deletion with pay-on-delivery debt", () => {
  async function balances(userId: string) {
    const [supplierBal, resellerBal, platform] = await Promise.all([
      db.ledgerAccount.create({ data: { type: "SUPPLIER_BALANCE", ownerKey: userId, userId } }),
      db.ledgerAccount.create({ data: { type: "RESELLER_BALANCE", ownerKey: userId, userId } }),
      db.ledgerAccount.upsert({
        where: { type_ownerKey: { type: "PLATFORM_REVENUE", ownerKey: "platform-test" } },
        update: {},
        create: { type: "PLATFORM_REVENUE", ownerKey: "platform-test" },
      }),
    ]);
    return { supplierBal, resellerBal, platform };
  }

  it("is refused while the supplier owes money from pay-on-delivery orders", async () => {
    const { user } = await newSupplier();
    const { supplierBal, platform } = await balances(user.id);
    // Debit the supplier balance by ₦300: the supplier owes it.
    await db.ledgerTransaction.create({
      data: {
        type: "POD_SETTLED",
        idempotencyKey: `debt-${user.id}`,
        entries: { create: [{ accountId: supplierBal.id, amountKobo: 30_000 }, { accountId: platform.id, amountKobo: -30_000 }] },
      },
    });
    await expect(deleteAccount(db, user.id)).rejects.toMatchObject({ code: "debt_not_settled", details: { owesKobo: 30_000 } });
  });

  it("checks each balance separately, so a reseller balance can't hide supplier debt", async () => {
    const { user } = await newSupplier();
    const { supplierBal, resellerBal } = await balances(user.id);
    await db.ledgerTransaction.create({
      data: {
        type: "ADJUSTMENT",
        idempotencyKey: `net-${user.id}`,
        entries: { create: [{ accountId: supplierBal.id, amountKobo: 30_000 }, { accountId: resellerBal.id, amountKobo: -30_000 }] },
      },
    });
    await expect(deleteAccount(db, user.id)).rejects.toMatchObject({ code: expect.stringMatching(/^(debt|balance)_not_settled$/) });
  });
});
