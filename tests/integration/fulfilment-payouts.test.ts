import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { requestOtp } from "@/server/auth/otp";
import { boostPlans, buyBoostFromBalance } from "@/server/boosts/purchase";
import { createDbClient } from "@/server/db";
import { userBalanceKobo } from "@/server/ledger/balances";
import { placeOrder, type PlaceOrderInput } from "@/server/orders/checkout";
import {
  assignRunner,
  currentDeliveryCode,
  deliveryCodeFor,
  processAcceptTimeouts,
  processAutoComplete,
  transitionOrder,
  type Actor,
  type FulfilmentDeps,
} from "@/server/orders/fulfilment";
import { notifyTransition } from "@/server/orders/notify";
import { orderForTracking } from "@/server/orders/tracking";
import { resellerOrders, runnerOrders, supplierOrderCounts, supplierOrderDetail, supplierOrders } from "@/server/orders/views";
import { handlePaymentWebhook, startTransferPayment, type PaymentDeps } from "@/server/payments/flow";
import { payoutOverview, reconcilePayouts, requestPayout, resolveBankAccount, saveBankAccount, type BankAccountDeps } from "@/server/payouts/payouts";
import { MOCK_BANKS, MockPaymentGateway } from "@/server/providers/payments/mock";
import { clearMockOutbox, latestMockMessageTo, MockSmsProvider } from "@/server/providers/sms/mock";
import { addStoreItem } from "@/server/storefront/store";
import { createProduct, createReseller, createSupplier, createUser, randomPhone, uniqueSuffix } from "../support/factories";

const db = createDbClient();
const secret = process.env.AUTH_SECRET!;
const appUrl = "https://app.test";
const sms = new MockSmsProvider(false);
const notify = { db, sms, appUrl };
afterAll(() => db.$disconnect());
beforeEach(() => clearMockOutbox());

const gateway = new MockPaymentGateway(secret);
const pay: PaymentDeps = { db, gateway };
const flow: FulfilmentDeps = { db, secret };
const bankDeps: BankAccountDeps = { db, gateway, secret };
const BANK = MOCK_BANKS[0]!;
const HOUR = 3_600_000;

/** A reseller selling a supplier's product at ₦2,500 + ₦2,000 profit, free pickup on UNILAG. */
async function shop(opts: { pod?: boolean; stock?: number; basePriceKobo?: number; margin?: string } = {}) {
  const reseller = await createReseller(db);
  const { supplier, user: supplierUser, campus } = await createSupplier(db);
  await db.user.update({ where: { id: supplierUser.id }, data: { roles: ["SUPPLIER"] } });
  // Only verified suppliers may owe resellers for pay-on-delivery orders (D71).
  if (opts.pod) await db.supplierProfile.update({ where: { id: supplier.id }, data: { kycStatus: "VERIFIED" } });
  const product = await createProduct(db, supplier, {
    title: `Plantain chips ${uniqueSuffix()}`,
    basePriceKobo: opts.basePriceKobo ?? 250_000,
    allowPayOnDelivery: opts.pod ?? false,
    variants: [["Default", opts.stock ?? 10]],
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

/** A transfer order that's been paid (PAID_ESCROW). */
async function paidOrder(s: Shop, overrides: Partial<PlaceOrderInput> = {}) {
  const phone = randomPhone();
  const placed = await placeOrder({ db, secret, gatewayName: "MOCK" }, input(s, phone, overrides), { signedInPhone: phone });
  await startTransferPayment(pay, placed.paymentId!, placed.buyer, "test");
  const payment = await db.payment.findUniqueOrThrow({ where: { id: placed.paymentId! } });
  const webhook = gateway.simulateTransfer(payment.reference);
  await handlePaymentWebhook(pay, webhook.body, webhook.headers);
  const order = await db.order.findUniqueOrThrow({ where: { id: placed.orderId } });
  expect(order.status).toBe("PAID_ESCROW");
  return { phone, placed, order, payment };
}

async function podOrder(s: Shop) {
  const phone = randomPhone();
  const placed = await placeOrder({ db, secret, gatewayName: "MOCK" }, input(s, phone, { paymentMethod: "PAY_ON_DELIVERY" }), { signedInPhone: phone });
  return { phone, placed, order: await db.order.findUniqueOrThrow({ where: { id: placed.orderId } }) };
}

const statusOf = async (orderId: string) => (await db.order.findUniqueOrThrow({ where: { id: orderId } })).status;
const stockOf = async (variantId: string) => (await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock;

/** Net ledger amount per account type for one order's postings (debits positive, credits negative). */
async function orderPostings(orderId: string) {
  const entries = await db.ledgerEntry.findMany({ where: { transaction: { orderId } }, select: { amountKobo: true, account: { select: { type: true } } } });
  const by: Record<string, number> = {};
  for (const e of entries) by[e.account.type] = (by[e.account.type] ?? 0) + e.amountKobo;
  return Object.fromEntries(Object.entries(by).filter(([, v]) => v !== 0));
}

/** Runs a paid order through to completion with the buyer's code: the supplier and reseller get paid. */
async function completedOrder(s: Shop, quantity = 1) {
  const { order, phone } = await paidOrder(s, { quantity });
  const accepted = await transitionOrder(flow, order.id, "accept", s.supplierActor);
  await transitionOrder(flow, order.id, "dispatch", s.supplierActor);
  await transitionOrder(flow, order.id, "deliver_with_code", s.supplierActor, { code: accepted.deliveryCode! });
  return { order: await db.order.findUniqueOrThrow({ where: { id: order.id } }), phone };
}

async function approvedRunner(campusId: string, opts: { approved?: boolean } = {}) {
  const user = await createUser(db, { name: "Rita Runner" });
  await db.user.update({ where: { id: user.id }, data: { roles: ["RUNNER"] } });
  const runner = await db.runnerProfile.create({ data: { userId: user.id, campusId, isApproved: opts.approved ?? true } });
  return { user, runner, actor: { kind: "runner", runnerId: runner.id, userId: user.id } as Actor };
}

describe("a paid order, from paid to completed", () => {
  it("accept issues a delivery code (texted, shown on the tracking page, only its hash stored)", async () => {
    const s = await shop();
    const { order, phone } = await paidOrder(s);
    const t = await transitionOrder(flow, order.id, "accept", s.supplierActor);
    expect(t).toMatchObject({ from: "PAID_ESCROW", to: "SUPPLIER_ACCEPTED", deliveryCode: deliveryCodeFor(secret, order.id) });
    expect(t.deliveryCode).toMatch(/^\d{6}$/);

    const row = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.acceptedAt).not.toBeNull();
    expect(row.deliveryCodeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.deliveryCodeHash).not.toContain(t.deliveryCode);
    expect(currentDeliveryCode(secret, row)).toBe(t.deliveryCode);
    expect(currentDeliveryCode("another-secret-another-secret-another", row)).toBeNull();

    await notifyTransition(notify, t);
    const text = latestMockMessageTo(phone)!;
    expect(text.body).toMatch(new RegExp(`^CampusPlug: your delivery code is ${t.deliveryCode}\\.`));
    expect(text.otpCode).toBe(t.deliveryCode);

    const tracked = await orderForTracking(db, order.trackingToken, secret);
    expect(tracked).toMatchObject({ status: "SUPPLIER_ACCEPTED", deliveryCode: t.deliveryCode, canConfirm: false });
  });

  it("pack and dispatch, then the right code completes it and splits the escrow", async () => {
    const s = await shop();
    const { order, phone } = await paidOrder(s, { quantity: 2 });
    const { deliveryCode } = await transitionOrder(flow, order.id, "accept", s.supplierActor);
    expect((await transitionOrder(flow, order.id, "pack", s.supplierActor)).to).toBe("PACKED");
    const sent = await transitionOrder(flow, order.id, "dispatch", s.supplierActor);
    expect(sent.to).toBe("READY_FOR_PICKUP");
    await notifyTransition(notify, sent);
    expect(latestMockMessageTo(phone)?.body).toMatch(/is ready for you at/);
    expect(await orderForTracking(db, order.trackingToken, secret)).toMatchObject({ deliveryCode, canConfirm: true });

    const done = await transitionOrder(flow, order.id, "deliver_with_code", s.supplierActor, { code: ` ${deliveryCode!.slice(0, 3)} ${deliveryCode!.slice(3)} ` });
    expect(done).toMatchObject({ from: "READY_FOR_PICKUP", to: "COMPLETED" });
    const row = await db.order.findUniqueOrThrow({ where: { id: order.id }, include: { events: { orderBy: { createdAt: "asc" } } } });
    expect(row).toMatchObject({ status: "COMPLETED", deliveredAt: expect.any(Date), buyerConfirmedAt: expect.any(Date), completedAt: expect.any(Date) });
    expect(row.events.map((e) => e.toStatus)).toEqual(["PENDING_PAYMENT", "PAID_ESCROW", "SUPPLIER_ACCEPTED", "PACKED", "READY_FOR_PICKUP", "DELIVERED", "COMPLETED"]);

    // 2 × ₦2,500 to the supplier; ₦4,000 margin: 10% platform, the rest to the reseller.
    expect(row).toMatchObject({ supplierEarningsKobo: 500_000, resellerEarningsKobo: 360_000, platformFeeKobo: 40_000 });
    expect(await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE")).toBe(500_000);
    expect(await userBalanceKobo(db, s.user.id, "RESELLER_BALANCE")).toBe(360_000);
    // Captured into escrow, then all of it released: escrow ends at zero for this order.
    expect(await orderPostings(order.id)).toEqual({ BUYER_PAYMENTS: 900_000, SUPPLIER_BALANCE: -500_000, RESELLER_BALANCE: -360_000, PLATFORM_REVENUE: -40_000 });

    await notifyTransition(notify, done);
    expect(latestMockMessageTo(s.supplierUser.phone)?.body).toMatch(/₦5,000 was added to your balance/);
    expect(latestMockMessageTo(s.user.phone)?.body).toMatch(/You earned ₦3,600/);
    expect(await orderForTracking(db, order.trackingToken, secret)).toMatchObject({ deliveryCode: null, canConfirm: false });

    // It can't complete (or be paid) twice.
    await expect(transitionOrder(flow, order.id, "deliver_with_code", s.supplierActor, { code: deliveryCode })).rejects.toMatchObject({ status: 409 });
    expect(await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE")).toBe(500_000);
  });

  it("counts wrong codes and locks the code after 5; the supplier can still mark it delivered", async () => {
    const s = await shop();
    const { order } = await paidOrder(s);
    const { deliveryCode } = await transitionOrder(flow, order.id, "accept", s.supplierActor);
    await transitionOrder(flow, order.id, "dispatch", s.supplierActor);
    const wrong = deliveryCode === "000000" ? "111111" : "000000";
    for (let left = 4; left >= 1; left--) {
      await expect(transitionOrder(flow, order.id, "deliver_with_code", s.supplierActor, { code: wrong })).rejects.toMatchObject({
        status: 422,
        code: "wrong_code",
        message: `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.`,
      });
    }
    await expect(transitionOrder(flow, order.id, "deliver_with_code", s.supplierActor, { code: wrong })).rejects.toMatchObject({ code: "wrong_code", message: /Too many wrong codes/ });
    // Even the right code is refused now.
    await expect(transitionOrder(flow, order.id, "deliver_with_code", s.supplierActor, { code: deliveryCode })).rejects.toMatchObject({ status: 409, code: "code_locked" });
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "READY_FOR_PICKUP", deliveryCodeAttempts: 5 });

    expect((await transitionOrder(flow, order.id, "mark_delivered", s.supplierActor)).to).toBe("DELIVERED");
  });

  it("marked delivered: the buyer confirms from the tracking link, or it completes by itself after 48 hours", async () => {
    const s = await shop();
    const a = await paidOrder(s);
    const b = await paidOrder(s);
    for (const o of [a.order, b.order]) {
      await transitionOrder(flow, o.id, "accept", s.supplierActor);
      await transitionOrder(flow, o.id, "dispatch", s.supplierActor);
      const t = await transitionOrder(flow, o.id, "mark_delivered", s.supplierActor);
      expect(t.to).toBe("DELIVERED");
    }
    const row = await db.order.findUniqueOrThrow({ where: { id: a.order.id } });
    expect(row.autoCompleteAt!.getTime() - row.deliveredAt!.getTime()).toBe(48 * HOUR);
    expect(await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE")).toBe(0);

    // The buyer, with the token; a wrong token is a 404.
    await expect(transitionOrder(flow, a.order.id, "buyer_confirm", { kind: "buyer", token: b.order.trackingToken })).rejects.toMatchObject({ status: 404 });
    const confirmed = await transitionOrder(flow, a.order.id, "buyer_confirm", { kind: "buyer", token: a.order.trackingToken });
    expect(confirmed).toMatchObject({ from: "DELIVERED", to: "COMPLETED" });
    expect((await db.order.findUniqueOrThrow({ where: { id: a.order.id } })).buyerConfirmedAt).not.toBeNull();

    // Not due yet: nothing happens. Then it's due.
    await processAutoComplete(flow);
    expect(await statusOf(b.order.id)).toBe("DELIVERED");
    await db.order.update({ where: { id: b.order.id }, data: { autoCompleteAt: new Date(Date.now() - 1000) } });
    await processAutoComplete(flow);
    expect(await statusOf(b.order.id)).toBe("COMPLETED");
    const auto = await db.order.findUniqueOrThrow({ where: { id: b.order.id } });
    expect(auto.buyerConfirmedAt).toBeNull();
    expect(await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE")).toBe(500_000);
  });
});

describe("orders that aren't filled", () => {
  it("decline refunds a paid order: stock back, escrow owed to the buyer, everyone told", async () => {
    const s = await shop();
    const { order, phone, payment } = await paidOrder(s, { quantity: 3 });
    expect(await stockOf(s.variant.id)).toBe(7);
    const t = await transitionOrder(flow, order.id, "decline", s.supplierActor, { reason: "Out of plantain" });
    expect(t).toMatchObject({ to: "REFUNDED", refundedKobo: order.totalKobo });
    expect(await stockOf(s.variant.id)).toBe(10);
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "REFUNDED", cancelReason: "supplier_declined", refundedKobo: order.totalKobo });
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ refundDueKobo: order.totalKobo });
    expect(await orderPostings(order.id)).toEqual({ BUYER_PAYMENTS: order.totalKobo, REFUNDS: -order.totalKobo });
    const event = await db.orderEvent.findFirstOrThrow({ where: { orderId: order.id, toStatus: "REFUNDED" } });
    expect(event.note).toBe("The seller couldn't take this order: Out of plantain");

    await notifyTransition(notify, t);
    expect(latestMockMessageTo(phone)?.body).toMatch(/couldn't fill it\. We'll send your ₦13,500 back/);
    expect(latestMockMessageTo(s.user.phone)?.body).toMatch(/was cancelled/);
    expect(await orderForTracking(db, order.trackingToken, secret)).toMatchObject({ status: "REFUNDED", cancelReason: "The seller couldn't take this order", refundedKobo: order.totalKobo });
  });

  it("a supplier can cancel after accepting, but not once it's on its way", async () => {
    const s = await shop();
    const a = await paidOrder(s);
    await transitionOrder(flow, a.order.id, "accept", s.supplierActor);
    expect((await transitionOrder(flow, a.order.id, "cancel", s.supplierActor)).to).toBe("REFUNDED");
    const b = await paidOrder(s);
    await transitionOrder(flow, b.order.id, "accept", s.supplierActor);
    await transitionOrder(flow, b.order.id, "dispatch", s.supplierActor);
    await expect(transitionOrder(flow, b.order.id, "cancel", s.supplierActor)).rejects.toMatchObject({ status: 409 });
  });

  it("orders not accepted within 24 hours are refunded (paid) or cancelled (pay on delivery)", async () => {
    const s = await shop({ pod: true });
    const paid = await paidOrder(s);
    const pod = await podOrder(s);
    const fresh = await paidOrder(s);
    await db.order.update({ where: { id: paid.order.id }, data: { paidAt: new Date(Date.now() - 25 * HOUR) } });
    await db.order.update({ where: { id: pod.order.id }, data: { createdAt: new Date(Date.now() - 25 * HOUR) } });

    const done = await processAcceptTimeouts(flow);
    expect(await statusOf(paid.order.id)).toBe("REFUNDED");
    expect(await statusOf(pod.order.id)).toBe("CANCELLED");
    expect(await statusOf(fresh.order.id)).toBe("PAID_ESCROW");
    expect(await stockOf(s.variant.id)).toBe(9);
    const mine = done.find((t) => t.orderId === pod.order.id);
    if (mine) {
      await notifyTransition(notify, mine);
      expect(latestMockMessageTo(s.supplierUser.phone)?.body).toMatch(/wasn't accepted in time/);
    }
    expect((await db.order.findUniqueOrThrow({ where: { id: pod.order.id } })).cancelReason).toBe("accept_timeout");
    expect(await orderPostings(pod.order.id)).toEqual({});
  });
});

describe("pay on delivery", () => {
  it("completes with the code; the reseller's profit comes out of the supplier's balance", async () => {
    const s = await shop({ pod: true });
    const { order } = await podOrder(s);
    expect(order.status).toBe("PLACED");
    const { deliveryCode } = await transitionOrder(flow, order.id, "accept", s.supplierActor);
    await transitionOrder(flow, order.id, "dispatch", s.supplierActor);
    await transitionOrder(flow, order.id, "deliver_with_code", s.supplierActor, { code: deliveryCode });
    expect(await statusOf(order.id)).toBe("COMPLETED");
    // ₦2,000 margin: ₦200 platform, ₦1,800 reseller, all from the supplier who collected ₦4,500 cash.
    expect(await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE")).toBe(-200_000);
    expect(await userBalanceKobo(db, s.user.id, "RESELLER_BALANCE")).toBe(180_000);
    expect(await orderPostings(order.id)).toEqual({ SUPPLIER_BALANCE: 200_000, RESELLER_BALANCE: -180_000, PLATFORM_REVENUE: -20_000 });
  });

  it("with no margin, completing posts nothing", async () => {
    const s = await shop({ pod: true, margin: "0" });
    const { order } = await podOrder(s);
    const { deliveryCode } = await transitionOrder(flow, order.id, "accept", s.supplierActor);
    await transitionOrder(flow, order.id, "dispatch", s.supplierActor);
    await transitionOrder(flow, order.id, "deliver_with_code", s.supplierActor, { code: deliveryCode });
    expect(await statusOf(order.id)).toBe("COMPLETED");
    expect(await orderPostings(order.id)).toEqual({});
  });
});

describe("who can do what", () => {
  it("another supplier, a stranger's token or an unassigned runner gets a 404; illegal moves a 409", async () => {
    const s = await shop();
    const other = await shop();
    const { order } = await paidOrder(s);
    await expect(transitionOrder(flow, order.id, "accept", other.supplierActor)).rejects.toMatchObject({ status: 404 });
    await expect(transitionOrder(flow, "nope", "accept", s.supplierActor)).rejects.toMatchObject({ status: 404 });
    await expect(transitionOrder(flow, order.id, "buyer_confirm", { kind: "buyer", token: "x".repeat(32) })).rejects.toMatchObject({ status: 404 });
    const { actor } = await approvedRunner(s.campus.id);
    await expect(transitionOrder(flow, order.id, "deliver_with_code", actor, { code: "123456" })).rejects.toMatchObject({ status: 404 });

    await expect(transitionOrder(flow, order.id, "dispatch", s.supplierActor)).rejects.toMatchObject({ status: 409, message: /now "Paid"/ });
    await expect(transitionOrder(flow, order.id, "buyer_confirm", { kind: "buyer", token: order.trackingToken })).rejects.toMatchObject({ status: 409 });
    await expect(transitionOrder(flow, order.id, "auto_complete", s.supplierActor)).rejects.toMatchObject({ status: 409 });
    expect(await statusOf(order.id)).toBe("PAID_ESCROW");
  });

  it("two suppliers' taps at once: only one accept wins", async () => {
    const s = await shop();
    const { order } = await paidOrder(s);
    const results = await Promise.allSettled([transitionOrder(flow, order.id, "accept", s.supplierActor), transitionOrder(flow, order.id, "decline", s.supplierActor)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(await db.orderEvent.count({ where: { orderId: order.id, fromStatus: "PAID_ESCROW" } })).toBe(1);
  });

  it("the supplier assigns an approved runner on the campus, who sees the delivery and can only enter the code", async () => {
    const s = await shop();
    const { order } = await paidOrder(s);
    const { runner, actor } = await approvedRunner(s.campus.id);
    const pending = await approvedRunner(s.campus.id, { approved: false });
    const elsewhere = await db.campus.findFirstOrThrow({ where: { id: { not: s.campus.id } } });
    const far = await approvedRunner(elsewhere.id);

    await expect(assignRunner(db, { supplierId: s.supplier.id, userId: s.supplierUser.id }, order.id, runner.id)).rejects.toMatchObject({ status: 409 });
    const { deliveryCode } = await transitionOrder(flow, order.id, "accept", s.supplierActor);
    await expect(assignRunner(db, { supplierId: s.supplier.id, userId: s.supplierUser.id }, order.id, pending.runner.id)).rejects.toMatchObject({ status: 422 });
    await expect(assignRunner(db, { supplierId: s.supplier.id, userId: s.supplierUser.id }, order.id, far.runner.id)).rejects.toMatchObject({ status: 422 });
    const other = await shop();
    await expect(assignRunner(db, { supplierId: other.supplier.id, userId: other.supplierUser.id }, order.id, runner.id)).rejects.toMatchObject({ status: 404 });

    expect(await assignRunner(db, { supplierId: s.supplier.id, userId: s.supplierUser.id }, order.id, runner.id)).toEqual({ changed: true, runnerId: runner.id });
    expect(await assignRunner(db, { supplierId: s.supplier.id, userId: s.supplierUser.id }, order.id, runner.id)).toEqual({ changed: false, runnerId: runner.id });

    const detail = await supplierOrderDetail(db, s.supplier.id, order.id);
    expect(detail?.runners.map((r) => r.id)).toContain(runner.id);
    expect(detail?.runners.map((r) => r.id)).not.toContain(pending.runner.id);
    expect(detail?.events.at(-1)?.note).toBe("Runner assigned: Rita Runner");

    let list = await runnerOrders(db, runner.id);
    expect(list.open).toEqual([expect.objectContaining({ id: order.id, buyerPhone: order.buyerPhone, canEnterCode: false })]);
    // A runner can't move the order on except with the code.
    await expect(transitionOrder(flow, order.id, "dispatch", actor)).rejects.toMatchObject({ status: 409 });
    await transitionOrder(flow, order.id, "dispatch", s.supplierActor);
    list = await runnerOrders(db, runner.id);
    expect(list.open[0]?.canEnterCode).toBe(true);
    await expect(transitionOrder(flow, order.id, "mark_delivered", actor)).rejects.toMatchObject({ status: 409 });
    expect((await transitionOrder(flow, order.id, "deliver_with_code", actor, { code: deliveryCode })).to).toBe("COMPLETED");
    list = await runnerOrders(db, runner.id);
    expect(list).toMatchObject({ open: [], done: [expect.objectContaining({ id: order.id })] });
    const lastEvent = await db.orderEvent.findFirstOrThrow({ where: { orderId: order.id, toStatus: "COMPLETED" } });
    expect(lastEvent.actorUserId).toBe(runner.userId);
  });

  it("lists: the supplier's tabs and the reseller's sales (no buyer phone); unpaid cancelled orders hidden", async () => {
    const s = await shop();
    const { order } = await paidOrder(s);
    const buyer = randomPhone();
    const unpaid = await placeOrder({ db, secret, gatewayName: "MOCK" }, input(s, buyer), { signedInPhone: buyer });
    await db.order.update({ where: { id: unpaid.orderId }, data: { status: "CANCELLED" } });
    expect(await supplierOrderCounts(db, s.supplier.id)).toEqual({ todo: 1, delivery: 0, done: 0 });
    expect((await supplierOrders(db, s.supplier.id, "todo")).map((o) => o.id)).toEqual([order.id]);
    expect(await supplierOrderDetail(db, s.supplier.id, unpaid.orderId)).toBeNull();
    const sales = await resellerOrders(db, s.reseller.id);
    expect(sales.map((o) => o.id)).toEqual([order.id]);
    expect(sales[0]).not.toHaveProperty("buyerPhone");
    expect(await supplierOrderDetail(db, (await shop()).supplier.id, order.id)).toBeNull();
  });
});

describe("payouts", () => {
  async function bankAccount(user: { id: string; phone: string }, accountNumber: string) {
    let code = "";
    await db.otpChallenge.deleteMany({ where: { phone: user.phone, purpose: "BANK_ACCOUNT" } }); // skip the resend wait
    await requestOtp({ db, sms, secret, generateCode: () => (code = "246810") }, { phone: user.phone, purpose: "BANK_ACCOUNT" });
    return saveBankAccount(bankDeps, user, { bankCode: BANK.code, accountNumber, otpCode: code });
  }

  async function reseller(accountNumber = "0123456789") {
    const s = await shop();
    await completedOrder(s, 1); // ₦1,800 profit
    const user = { id: s.user.id, phone: s.user.phone, roles: ["RESELLER" as const] };
    if (accountNumber) await bankAccount(user, accountNumber);
    return { s, user };
  }

  it("saving a bank account needs name enquiry and a fresh SMS code to the user's phone", async () => {
    const s = await shop();
    const user = { id: s.user.id, phone: s.user.phone };
    expect(await resolveBankAccount(bankDeps, { bankCode: BANK.code, accountNumber: "0123 456 789" })).toMatchObject({
      bank: BANK,
      accountName: "CAMPUSPLUG TEST ACCOUNT 6789",
    });
    await expect(resolveBankAccount(bankDeps, { bankCode: BANK.code, accountNumber: "0001234567" })).rejects.toMatchObject({ details: { fields: { accountNumber: /couldn't find/ } } });
    await expect(resolveBankAccount(bankDeps, { bankCode: "999999", accountNumber: "0123456789" })).rejects.toMatchObject({ details: { fields: { bankCode: "Choose your bank" } } });
    await expect(resolveBankAccount(bankDeps, { bankCode: BANK.code, accountNumber: "12345" })).rejects.toThrow();

    await expect(saveBankAccount(bankDeps, user, { bankCode: BANK.code, accountNumber: "0123456789" })).rejects.toMatchObject({ details: { fields: { otpCode: expect.any(String) } } });
    await requestOtp({ db, sms, secret }, { phone: user.phone, purpose: "BANK_ACCOUNT" });
    expect(latestMockMessageTo(user.phone)?.body).toMatch(/to change where your CampusPlug earnings are paid/);
    const sent = latestMockMessageTo(user.phone)!.otpCode!;
    await expect(saveBankAccount(bankDeps, user, { bankCode: BANK.code, accountNumber: "0123456789", otpCode: sent === "000000" ? "111111" : "000000" })).rejects.toMatchObject({
      details: { fields: { otpCode: /not correct/ } },
    });
    const saved = await saveBankAccount(bankDeps, user, { bankCode: BANK.code, accountNumber: "0123456789", otpCode: sent });
    expect(saved).toMatchObject({ bankName: BANK.name, accountNumber: "0123456789", accountName: "CAMPUSPLUG TEST ACCOUNT 6789" });
    // The code is single-use.
    await expect(saveBankAccount(bankDeps, user, { bankCode: BANK.code, accountNumber: "0123456780", otpCode: sent })).rejects.toMatchObject({ details: { fields: { otpCode: expect.any(String) } } });

    await bankAccount(user, "0123456780");
    const accounts = await db.bankAccount.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" } });
    expect(accounts.map((a) => [a.accountNumber, a.isDefault])).toEqual([
      ["0123456789", false],
      ["0123456780", true],
    ]);
  });

  it("a withdrawal leaves the balance at once and is paid (ledger: balance → in transit → out)", async () => {
    const { user } = await reseller();
    expect(await userBalanceKobo(db, user.id, "RESELLER_BALANCE")).toBe(180_000);
    await expect(requestPayout(pay, user, { source: "RESELLER", amount: "2000" })).rejects.toMatchObject({ details: { fields: { amount: "You can withdraw up to ₦1,800" } } });
    await expect(requestPayout(pay, user, { source: "RESELLER", amount: "500" })).rejects.toMatchObject({ details: { fields: { amount: "The smallest withdrawal is ₦1,000" } } });
    await expect(requestPayout(pay, user, { source: "RESELLER", amount: "abc" })).rejects.toMatchObject({ status: 422 });
    await expect(requestPayout(pay, user, { source: "SUPPLIER", amount: "1000" })).rejects.toMatchObject({ status: 403 });

    const payout = await requestPayout(pay, user, { source: "RESELLER", amount: "1,500" });
    expect(payout).toMatchObject({ status: "PAID", amountKobo: 150_000 });
    expect(await userBalanceKobo(db, user.id, "RESELLER_BALANCE")).toBe(30_000);
    const row = await db.payout.findUniqueOrThrow({ where: { id: payout.id } });
    expect(row.reference).toMatch(/^cpp[a-z0-9]{16}$/);
    expect(row).toMatchObject({ provider: "MOCK", paidAt: expect.any(Date), providerTransferCode: expect.stringMatching(/^TRF_/) });
    const txns = await db.ledgerTransaction.findMany({ where: { idempotencyKey: { startsWith: `payout:${payout.id}` } }, orderBy: { createdAt: "asc" } });
    expect(txns.map((t) => t.type)).toEqual(["PAYOUT_INITIATED", "PAYOUT_SETTLED"]);

    const overview = await payoutOverview(db, user);
    expect(overview.balances).toEqual([expect.objectContaining({ source: "RESELLER", available: 30_000, blocked: "too_low" })]);
    expect(overview.history[0]).toMatchObject({ id: payout.id, status: "PAID" });
  });

  it("needs a bank account; supplier earnings need verified identity and an account in that name", async () => {
    const noBank = await reseller("");
    await expect(requestPayout(pay, noBank.user, { source: "RESELLER", amount: "1000" })).rejects.toMatchObject({ status: 409, code: "no_bank_account" });
    expect((await payoutOverview(db, noBank.user)).balances[0]?.blocked).toBe("no_bank");

    const s = await shop();
    await completedOrder(s);
    const supplier = { id: s.supplierUser.id, phone: s.supplierUser.phone, roles: ["SUPPLIER" as const] };
    await bankAccount(supplier, "0123456789");
    await expect(requestPayout(pay, supplier, { source: "SUPPLIER", amount: "1000" })).rejects.toMatchObject({ status: 403, code: "kyc_required" });
    expect((await payoutOverview(db, supplier)).balances).toEqual([expect.objectContaining({ source: "SUPPLIER", available: 250_000, blocked: "kyc" })]);
    await db.supplierProfile.update({ where: { id: s.supplier.id }, data: { kycStatus: "VERIFIED" } });
    // Verified with no name on record, and the mock bank's account name is "CAMPUSPLUG TEST ACCOUNT …": held until an
    // admin approves the account (D72; the rules are tested in account-names.test.ts).
    await expect(requestPayout(pay, supplier, { source: "SUPPLIER", amount: "2500" })).rejects.toMatchObject({ status: 409, code: "account_name_mismatch" });
    await db.bankAccount.updateMany({ where: { userId: supplier.id }, data: { nameReviewStatus: "APPROVED" } });
    expect((await requestPayout(pay, supplier, { source: "SUPPLIER", amount: "2500" })).status).toBe("PAID");
    expect(await userBalanceKobo(db, supplier.id, "SUPPLIER_BALANCE")).toBe(0);
  });

  it("pending: one withdrawal at a time; the provider's webhook settles it", async () => {
    const { user } = await reseller("0123458888");
    const payout = await requestPayout(pay, user, { source: "RESELLER", amount: "1000" });
    expect(payout.status).toBe("PROCESSING");
    expect(await userBalanceKobo(db, user.id, "RESELLER_BALANCE")).toBe(80_000);
    await expect(requestPayout(pay, user, { source: "RESELLER", amount: "800" })).rejects.toMatchObject({ code: "payout_in_flight" });
    expect((await payoutOverview(db, user)).balances[0]).toMatchObject({ blocked: "in_flight", open: { id: payout.id } });

    const { reference } = await db.payout.findUniqueOrThrow({ where: { id: payout.id } });
    const webhook = gateway.settleMockPayout(reference, "succeeded");
    expect(await handlePaymentWebhook(pay, webhook.body, webhook.headers)).toMatchObject({ status: 200, payout: { payoutId: payout.id, outcome: "paid" } });
    expect((await db.payout.findUniqueOrThrow({ where: { id: payout.id } })).status).toBe("PAID");
    // A replay changes nothing.
    expect(await handlePaymentWebhook(pay, webhook.body, webhook.headers)).toMatchObject({ status: 200, body: { duplicate: true } });
    expect(await db.ledgerTransaction.count({ where: { idempotencyKey: { startsWith: `payout:${payout.id}` } } })).toBe(2);
  });

  it("failed: the money goes back to the balance; reversed after paying: back too", async () => {
    const failing = await reseller("0123459999");
    const p = await requestPayout(pay, failing.user, { source: "RESELLER", amount: "1800" });
    expect(p).toMatchObject({ status: "FAILED", failureReason: "Account closed (test account)" });
    expect(await userBalanceKobo(db, failing.user.id, "RESELLER_BALANCE")).toBe(180_000);

    const ok = await reseller();
    const paid = await requestPayout(pay, ok.user, { source: "RESELLER", amount: "1800" });
    expect(await userBalanceKobo(db, ok.user.id, "RESELLER_BALANCE")).toBe(0);
    const { reference } = await db.payout.findUniqueOrThrow({ where: { id: paid.id } });
    const webhook = gateway.settleMockPayout(reference, "reversed");
    expect(await handlePaymentWebhook(pay, webhook.body, webhook.headers)).toMatchObject({ payout: { outcome: "reversed" } });
    expect(await db.payout.findUniqueOrThrow({ where: { id: paid.id } })).toMatchObject({ status: "REVERSED", failureReason: "Reversed by the test bank" });
    expect(await userBalanceKobo(db, ok.user.id, "RESELLER_BALANCE")).toBe(180_000);
  });

  it("reconciliation asks the provider about open payouts a minute old", async () => {
    const { user } = await reseller("0123458888");
    const payout = await requestPayout(pay, user, { source: "RESELLER", amount: "1000" });
    const { reference } = await db.payout.findUniqueOrThrow({ where: { id: payout.id } });
    gateway.settleMockPayout(reference, "failed"); // the provider knows; no webhook reached us
    expect(await reconcilePayouts(pay)).not.toContainEqual(expect.objectContaining({ payoutId: payout.id }));
    const later = () => new Date(Date.now() + 2 * 60_000);
    expect(await reconcilePayouts({ ...pay, now: later })).toContainEqual({ payoutId: payout.id, outcome: "failed" });
    expect(await userBalanceKobo(db, user.id, "RESELLER_BALANCE")).toBe(180_000);
  });

  it("two withdrawals at once can't spend the same balance", async () => {
    const { user } = await reseller();
    const results = await Promise.allSettled([
      requestPayout(pay, user, { source: "RESELLER", amount: "1800" }),
      requestPayout(pay, user, { source: "RESELLER", amount: "1800" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await userBalanceKobo(db, user.id, "RESELLER_BALANCE")).toBe(0);
    expect(await db.payout.count({ where: { userId: user.id } })).toBe(1);
  });
});

describe("boost from balance", () => {
  it("is refused without enough earnings, and otherwise starts at once and is paid from the balance", async () => {
    const s = await shop();
    const plan = (await boostPlans(db))[0]!;
    const supplier = { id: s.supplier.id, userId: s.supplierUser.id };
    await expect(buyBoostFromBalance(db, supplier, s.product.id, { planId: plan.id, payFrom: "balance" })).rejects.toMatchObject({ status: 409, code: "insufficient_balance" });

    const units = Math.ceil(plan.priceKobo / 250_000) + 1;
    await completedOrder(s, units);
    const before = await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE");
    const boost = await buyBoostFromBalance(db, supplier, s.product.id, { planId: plan.id, payFrom: "balance" });
    expect(await db.productBoost.findUniqueOrThrow({ where: { id: boost.id } })).toMatchObject({ status: "ACTIVE", paidFromBalance: true, paymentId: null });
    expect(boost.endsAt!.getTime() - boost.startsAt!.getTime()).toBe(plan.durationHours * HOUR);
    expect(await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE")).toBe(before - plan.priceKobo);
    const txn = await db.ledgerTransaction.findUniqueOrThrow({ where: { idempotencyKey: `boost:${boost.id}` }, include: { entries: true } });
    expect(txn.type).toBe("BOOST_PURCHASED");
    expect(txn.entries.reduce((n, e) => n + e.amountKobo, 0)).toBe(0);

    // A second one queues behind the first, if the balance allows.
    if (before - plan.priceKobo >= plan.priceKobo) {
      const next = await buyBoostFromBalance(db, supplier, s.product.id, { planId: plan.id, payFrom: "balance" });
      expect(next.startsAt).toEqual(boost.endsAt);
    }
    // Someone else's product is a 404.
    const other = await shop();
    await expect(buyBoostFromBalance(db, supplier, other.product.id, { planId: plan.id })).rejects.toMatchObject({ status: 404 });
  });
});

describe("the ledger", () => {
  it("still sums to zero across every account", async () => {
    const rows = await db.ledgerEntry.aggregate({ _sum: { amountKobo: true } });
    expect(rows._sum.amountKobo ?? 0).toBe(0);
  });
});
