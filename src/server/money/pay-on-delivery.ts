import { assertKobo, assertNonNegativeKobo, type Kobo } from "@/lib/money";
import type { OrderMoney } from "./pricing";

/**
 * Pay on delivery (DECISIONS D21). The buyer pays the supplier in cash at handover. The supplier keeps
 * the base price and delivery fee; the reseller's margin is then taken from the supplier's balance and
 * split between the reseller and the platform exactly as for an online payment.
 */

export type PodConfig = {
  podEnabled: boolean;
  podMaxOrderKobo: Kobo;
  podTrustedMinOrders: number;
  podMaxSupplierDebtKobo: Kobo;
};

export type PodCheck =
  | { ok: true }
  | { ok: false; reason: "pod_disabled" | "product_not_allowed" | "amount_over_limit" | "supplier_debt_limit" };

export function checkPayOnDelivery(input: {
  config: PodConfig;
  /** The supplier allows pay on delivery on every product in the order. */
  productsAllowPod: boolean;
  orderTotalKobo: Kobo;
  itemsMarginKobo: Kobo;
  /** Completed orders for the buyer's phone number. */
  buyerCompletedOrders: number;
  /** Supplier's available balance; negative when they owe margins from earlier pay-on-delivery orders. */
  supplierBalanceKobo: Kobo;
  /** Margin on the supplier's pay-on-delivery orders that are open but not yet settled. */
  supplierOpenPodMarginKobo: Kobo;
}): PodCheck {
  const { config } = input;
  assertNonNegativeKobo(input.orderTotalKobo, "order total");
  assertNonNegativeKobo(input.itemsMarginKobo, "items margin");
  assertKobo(input.supplierBalanceKobo, "supplier balance");
  assertNonNegativeKobo(input.supplierOpenPodMarginKobo, "open pay-on-delivery margin");

  if (!config.podEnabled) return { ok: false, reason: "pod_disabled" };
  if (!input.productsAllowPod) return { ok: false, reason: "product_not_allowed" };

  const lowValue = input.orderTotalKobo <= config.podMaxOrderKobo;
  const trustedBuyer = input.buyerCompletedOrders >= config.podTrustedMinOrders;
  if (!lowValue && !trustedBuyer) return { ok: false, reason: "amount_over_limit" };

  // Worst case once this and every open pay-on-delivery order settle.
  const projected = input.supplierBalanceKobo - input.supplierOpenPodMarginKobo - input.itemsMarginKobo;
  if (projected < -config.podMaxSupplierDebtKobo) return { ok: false, reason: "supplier_debt_limit" };

  return { ok: true };
}

/** Ledger amounts when a pay-on-delivery order completes. Debit the supplier, credit reseller and platform. */
export function podSettlement(money: Pick<OrderMoney, "itemsMarginKobo" | "platformFeeKobo" | "resellerEarningsKobo">) {
  return {
    supplierDebitKobo: money.itemsMarginKobo,
    resellerCreditKobo: money.resellerEarningsKobo,
    platformCreditKobo: money.platformFeeKobo,
  };
}
