import { describe, expect, it } from "vitest";
import { checkPayOnDelivery, podSettlement, type PodConfig } from "@/server/money/pay-on-delivery";
import { splitOrderMoney } from "@/server/money/pricing";

const config: PodConfig = {
  podEnabled: true,
  podMaxOrderKobo: 1_000_000, // ₦10,000
  podTrustedMinOrders: 3,
  podMaxSupplierDebtKobo: 2_000_000, // ₦20,000
};

const base = {
  config,
  productsAllowPod: true,
  orderTotalKobo: 800_000,
  itemsMarginKobo: 50_000,
  buyerCompletedOrders: 0,
  buyerOpenPodOrders: 0,
  supplierVerified: true,
  supplierBalanceKobo: 0,
  supplierOpenPodMarginKobo: 0,
};

describe("pay on delivery rules", () => {
  it("allows orders of ₦10,000 or less", () => {
    expect(checkPayOnDelivery({ ...base, orderTotalKobo: 1_000_000 })).toEqual({ ok: true });
  });

  it("above ₦10,000 only for buyers with 3+ completed orders", () => {
    expect(checkPayOnDelivery({ ...base, orderTotalKobo: 1_000_001 })).toEqual({ ok: false, reason: "amount_over_limit" });
    expect(checkPayOnDelivery({ ...base, orderTotalKobo: 1_000_001, buyerCompletedOrders: 2 })).toEqual({ ok: false, reason: "amount_over_limit" });
    expect(checkPayOnDelivery({ ...base, orderTotalKobo: 4_000_000, buyerCompletedOrders: 3 })).toEqual({ ok: true });
  });

  it("the supplier decides per product", () => {
    expect(checkPayOnDelivery({ ...base, productsAllowPod: false })).toEqual({ ok: false, reason: "product_not_allowed" });
  });

  it("can be switched off platform-wide", () => {
    expect(checkPayOnDelivery({ ...base, config: { ...config, podEnabled: false } })).toEqual({ ok: false, reason: "pod_disabled" });
  });

  it("stops when the supplier would owe resellers more than the debt limit", () => {
    // Owes ₦19,000 already, ₦500 open, this order adds ₦500: exactly at the ₦20,000 limit.
    expect(
      checkPayOnDelivery({ ...base, supplierBalanceKobo: -1_900_000, supplierOpenPodMarginKobo: 50_000, itemsMarginKobo: 50_000 }),
    ).toEqual({ ok: true });
    expect(
      checkPayOnDelivery({ ...base, supplierBalanceKobo: -1_900_000, supplierOpenPodMarginKobo: 50_001, itemsMarginKobo: 50_000 }),
    ).toEqual({ ok: false, reason: "supplier_debt_limit" });
    // A positive balance covers the margin.
    expect(checkPayOnDelivery({ ...base, supplierBalanceKobo: 5_000_000, itemsMarginKobo: 4_000_000, orderTotalKobo: 900_000 })).toEqual({ ok: true });
  });

  it("an unverified supplier can't owe anything: their earnings must cover the margin (D71)", () => {
    expect(checkPayOnDelivery({ ...base, supplierVerified: false })).toEqual({ ok: false, reason: "supplier_debt_limit" });
    expect(checkPayOnDelivery({ ...base, supplierVerified: false, supplierBalanceKobo: 100_000, supplierOpenPodMarginKobo: 50_000 })).toEqual({ ok: true });
    expect(checkPayOnDelivery({ ...base, supplierVerified: false, supplierBalanceKobo: 100_000, supplierOpenPodMarginKobo: 50_001 })).toEqual({
      ok: false,
      reason: "supplier_debt_limit",
    });
  });

  it("a buyer can have at most 3 pay-on-delivery orders open", () => {
    expect(checkPayOnDelivery({ ...base, buyerOpenPodOrders: 2 })).toEqual({ ok: true });
    expect(checkPayOnDelivery({ ...base, buyerOpenPodOrders: 3 })).toEqual({ ok: false, reason: "buyer_open_orders" });
  });

  it("settlement moves the margin from the supplier to the reseller and platform", () => {
    const money = splitOrderMoney({ itemsBaseKobo: 150_000, itemsMarginKobo: 30_000, deliveryFeeKobo: 20_000, platformFeeBps: 1_000 });
    const s = podSettlement(money);
    expect(s).toEqual({ supplierDebitKobo: 30_000, resellerCreditKobo: 27_000, platformCreditKobo: 3_000 });
    expect(s.resellerCreditKobo + s.platformCreditKobo).toBe(s.supplierDebitKobo);
  });
});
