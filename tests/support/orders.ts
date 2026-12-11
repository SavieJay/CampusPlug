import { expect } from "vitest";
import type { Db } from "../../src/server/db";
import { placeOrder, type PlaceOrderInput } from "../../src/server/orders/checkout";
import { transitionOrder, type Actor, type FulfilmentDeps } from "../../src/server/orders/fulfilment";
import { handlePaymentWebhook, startTransferPayment, type PaymentDeps } from "../../src/server/payments/flow";
import type { MockPaymentGateway } from "../../src/server/providers/payments/mock";
import { addStoreItem } from "../../src/server/storefront/store";
import { createProduct, createReseller, createSupplier, randomPhone, uniqueSuffix } from "./factories";

/**
 * Orders for tests from milestone 6 on: a reseller selling a supplier's ₦2,500 product with a ₦2,000
 * margin (10% platform fee: ₦200), free pickup on UNILAG, so an order is ₦4,500 = 2,500 + 1,800 + 200.
 */
export function orderKit(db: Db, gateway: MockPaymentGateway, secret: string) {
  const pay: PaymentDeps = { db, gateway };
  const flow: FulfilmentDeps = { db, secret };

  async function shop(opts: { pod?: boolean; margin?: string } = {}) {
    const reseller = await createReseller(db);
    const { supplier, user: supplierUser, campus } = await createSupplier(db);
    await db.user.update({ where: { id: supplierUser.id }, data: { roles: ["SUPPLIER"] } });
    // Only verified suppliers may owe resellers for pay-on-delivery orders (D71).
    if (opts.pod) await db.supplierProfile.update({ where: { id: supplier.id }, data: { kycStatus: "VERIFIED" } });
    const product = await createProduct(db, supplier, {
      title: `Plantain chips ${uniqueSuffix()}`,
      basePriceKobo: 250_000,
      allowPayOnDelivery: opts.pod ?? false,
      variants: [["Default", 20]],
    });
    const item = await addStoreItem(db, reseller.store.id, { productId: product.id, marginType: "FIXED", margin: opts.margin ?? "2000" });
    const pickup = await db.pickupPoint.findFirstOrThrow({ where: { campusId: campus.id, isActive: true } });
    const supplierActor: Actor = { kind: "supplier", supplierId: supplier.id, userId: supplierUser.id };
    return { ...reseller, supplier, supplierUser, supplierActor, campus, product, variant: product.variants[0]!, code: item.code, pickup };
  }
  type Shop = Awaited<ReturnType<typeof shop>>;

  function input(s: Shop, phone: string, overrides: Partial<PlaceOrderInput> = {}): PlaceOrderInput {
    return {
      storeSlug: s.store.slug,
      itemCode: s.code,
      variantId: s.variant.id,
      quantity: 1,
      campusId: s.campus.id,
      deliveryMethod: "PICKUP_POINT",
      pickupPointId: s.pickup.id,
      buyerName: "Chidi Buyer",
      buyerPhone: phone,
      paymentMethod: "BANK_TRANSFER",
      ...overrides,
    };
  }

  /** Placed and paid by transfer (PAID_ESCROW), or placed as pay on delivery (PLACED). */
  async function placed(s: Shop, method: "transfer" | "pod" = "transfer") {
    const phone = randomPhone();
    const p = await placeOrder({ db, secret, gatewayName: "MOCK" }, input(s, phone, method === "pod" ? { paymentMethod: "PAY_ON_DELIVERY" } : {}), { signedInPhone: phone });
    if (method === "transfer") {
      await startTransferPayment(pay, p.paymentId!, p.buyer, "test");
      const payment = await db.payment.findUniqueOrThrow({ where: { id: p.paymentId! } });
      const webhook = gateway.simulateTransfer(payment.reference);
      await handlePaymentWebhook(pay, webhook.body, webhook.headers);
    }
    const order = await db.order.findUniqueOrThrow({ where: { id: p.orderId } });
    expect(order.status).toBe(method === "transfer" ? "PAID_ESCROW" : "PLACED");
    return { phone, order };
  }

  /** Handed over, marked delivered by the supplier without the buyer's code: DELIVERED, disputable. */
  async function delivered(s: Shop, method: "transfer" | "pod" = "transfer") {
    const { phone, order } = await placed(s, method);
    await transitionOrder(flow, order.id, "accept", s.supplierActor);
    await transitionOrder(flow, order.id, "dispatch", s.supplierActor);
    await transitionOrder(flow, order.id, "mark_delivered", s.supplierActor);
    return { phone, order: await db.order.findUniqueOrThrow({ where: { id: order.id } }) };
  }

  /** Completed with the buyer's code. */
  async function completed(s: Shop, method: "transfer" | "pod" = "transfer") {
    const { phone, order } = await placed(s, method);
    const { deliveryCode } = await transitionOrder(flow, order.id, "accept", s.supplierActor);
    await transitionOrder(flow, order.id, "dispatch", s.supplierActor);
    await transitionOrder(flow, order.id, "deliver_with_code", s.supplierActor, { code: deliveryCode! });
    return { phone, order: await db.order.findUniqueOrThrow({ where: { id: order.id } }) };
  }

  /** Net ledger amount per account type over one order's postings (debits positive, credits negative). */
  async function orderPostings(orderId: string) {
    const entries = await db.ledgerEntry.findMany({ where: { transaction: { orderId } }, select: { amountKobo: true, account: { select: { type: true } } } });
    const by: Record<string, number> = {};
    for (const e of entries) by[e.account.type] = (by[e.account.type] ?? 0) + e.amountKobo;
    return Object.fromEntries(Object.entries(by).filter(([, v]) => v !== 0));
  }

  return { pay, flow, shop, input, placed, delivered, completed, orderPostings };
}
