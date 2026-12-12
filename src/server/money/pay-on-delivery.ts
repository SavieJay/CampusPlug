import { assertKobo, assertNonNegativeKobo, type Kobo } from "@/lib/money";
import type { OrderMoney } from "./pricing";

/**
 * Pay on delivery (DECISIONS D21). The buyer pays the supplier in cash at handover. The supplier keeps
 * the base price and delivery fee; the reseller's margin is then taken from the supplier's balance and
 * split between the reseller and the platform exactly as for an online payment.
 *
 * That margin is credited to the reseller before the supplier has earned it back, so the supplier's balance can go
 * negative. Only a supplier with verified identity may owe (up to the configured limit); an unverified one can only
 * offer pay on delivery against earnings they already have (D71). The checks run again inside the order transaction
 * under the supplier's funds lock, so parallel checkouts can't pass the limit together.
 */

/** Pay-on-delivery orders one phone number can have open at once. */
export const MAX_OPEN_POD_ORDERS_PER_BUYER = 3;

export type PodConfig = {
  podEnabled: boolean;
  podMaxOrderKobo: Kobo;
  podTrustedMinOrders: number;
  podMaxSupplierDebtKobo: Kobo;
};

export type PodCheck =
  | { ok: true }
  | { ok: false; reason: "pod_disabled" | "product_not_allowed" | "amount_over_limit" | "buyer_open_orders" | "supplier_debt_limit" };

export function checkPayOnDelivery(input: {
  config: PodConfig;
  /** The supplier allows pay on delivery on every product in the order. */
  productsAllowPod: boolean;
  orderTotalKobo: Kobo;
  itemsMarginKobo: Kobo;
  /** Completed orders for the buyer's phone number. */
  buyerCompletedOrders: number;
  /** The buyer's pay-on-delivery orders that are still open (not completed, cancelled or refunded). */
  buyerOpenPodOrders: number;
  /** The supplier's identity is verified (KYC). Unverified suppliers can't go into debt. */
  supplierVerified: boolean;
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
  if (input.buyerOpenPodOrders >= MAX_OPEN_POD_ORDERS_PER_BUYER) return { ok: false, reason: "buyer_open_orders" };

  // Worst case once this and every open pay-on-delivery order settle.
  const projected = input.supplierBalanceKobo - input.supplierOpenPodMarginKobo - input.itemsMarginKobo;
  const allowedDebt = input.supplierVerified ? config.podMaxSupplierDebtKobo : 0;
  if (projected < -allowedDebt) return { ok: false, reason: "supplier_debt_limit" };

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
