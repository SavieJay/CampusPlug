import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { hmac } from "@/lib/crypto";
import { requestOtp } from "@/server/auth/otp";
import { boostPlans, createBoostPurchase, expireBoosts } from "@/server/boosts/purchase";
import { createDbClient } from "@/server/db";
import { runScheduledJobs } from "@/server/jobs";
import { checkoutContext, MAX_OPEN_UNPAID_ORDERS, placeOrder, type PlaceOrderInput } from "@/server/orders/checkout";
import { notifyOrderPlaced, notifyPaymentOutcome } from "@/server/orders/notify";
import { orderForTracking } from "@/server/orders/tracking";
import { checkPayment, handlePaymentWebhook, reconcilePayments, startTransferPayment, type PaymentDeps } from "@/server/payments/flow";
import { EXPIRY_GRACE_MS } from "@/server/payments/settle";
import { MockPaymentGateway, resetMockBank } from "@/server/providers/payments/mock";
import type { PaymentGateway } from "@/server/providers/payments/types";
import { clearMockOutbox, latestMockMessageTo, MockSmsProvider } from "@/server/providers/sms/mock";
import { addStoreItem } from "@/server/storefront/store";
import { createProduct, createReseller, createSupplier, randomPhone, uniqueSuffix } from "../support/factories";

const db = createDbClient();
const secret = process.env.AUTH_SECRET!;
afterAll(() => db.$disconnect());
beforeEach(() => clearMockOutbox());

/** A clock that starts now (so DB `createdAt` defaults line up) and can be moved forward. */
function clock() {
  let t = Date.now();
  return { now: () => new Date(t), advance: (ms: number) => (t += ms) };
}

type Shop = Awaited<ReturnType<typeof shop>>;

/** A reseller selling one supplier product (₦2,500 base + ₦300 profit) with a free pickup point on UNILAG. */
async function shop(opts: { stock?: number; pod?: boolean; basePriceKobo?: number; margin?: string; verified?: boolean } = {}) {
  const reseller = await createReseller(db);
  const { supplier, user: supplierUser, campus } = await createSupplier(db);
  // Only verified suppliers may owe resellers for pay-on-delivery orders (D71).
  if (opts.pod && opts.verified !== false) await db.supplierProfile.update({ where: { id: supplier.id }, data: { kycStatus: "VERIFIED" } });
  const product = await createProduct(db, supplier, {
    title: `Chips ${uniqueSuffix()}`,
    basePriceKobo: opts.basePriceKobo ?? 250_000,
    allowPayOnDelivery: opts.pod ?? false,
    variants: [["Default", opts.stock ?? 10]],
  });
  const item = await addStoreItem(db, reseller.store.id, { productId: product.id, marginType: "FIXED", margin: opts.margin ?? "300" });
  const pickup = await db.pickupPoint.findFirstOrThrow({ where: { campusId: campus.id, isActive: true } });
  return { ...reseller, supplier, supplierUser, campus, product, variant: product.variants[0]!, code: item.code, pickup };
}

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

function setup(gateway?: PaymentGateway) {
  const c = clock();
  const mock = new MockPaymentGateway(secret, c.now);
  const pay: PaymentDeps = { db, gateway: gateway ?? mock, now: c.now };
  const order = { db, secret, gatewayName: pay.gateway.name, now: c.now };
  return { c, mock, pay, order };
}

/** Places a transfer order as a signed-in buyer and opens its virtual account. */
async function transferOrder(s: Shop, d: ReturnType<typeof setup>, overrides: Partial<PlaceOrderInput> = {}) {
  const phone = randomPhone();
  const placed = await placeOrder(d.order, input(s, phone, overrides), { signedInPhone: phone });
  await startTransferPayment(d.pay, placed.paymentId!, placed.buyer, `CampusPlug order ${placed.code}`);
  const payment = await db.payment.findUniqueOrThrow({ where: { id: placed.paymentId! } });
  return { phone, placed, payment };
}

async function deliver(d: ReturnType<typeof setup>, reference: string, amountKobo?: number) {
  const webhook = d.mock.simulateTransfer(reference, amountKobo);
  return { webhook, result: await handlePaymentWebhook(d.pay, webhook.body, webhook.headers) };
}

const stockOf = async (variantId: string) => (await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock;

/** Net ledger amount per account type for one payment's postings (debits positive, credits negative). */
async function postings(paymentId: string) {
  const entries = await db.ledgerEntry.findMany({ where: { transaction: { paymentId } }, select: { amountKobo: true, account: { select: { type: true } } } });
  const by: Record<string, number> = {};
  for (const e of entries) by[e.account.type] = (by[e.account.type] ?? 0) + e.amountKobo;
  return Object.fromEntries(Object.entries(by).filter(([, v]) => v !== 0));
}

describe("placing an order", () => {
  it("prices it on the server, takes the stock and opens a 30-minute payment", async () => {
    const s = await shop();
    const d = setup();
    const { placed, payment } = await transferOrder(s, d, { quantity: 3 });

    // 3 × (₦2,500 + ₦300), free pickup. Platform: 10% of ₦900 margin.
    expect(placed.quote).toMatchObject({ totalKobo: 840_000, itemsMarginKobo: 90_000, platformFeeKobo: 9_000, resellerEarningsKobo: 81_000, supplierEarningsKobo: 750_000 });
    const order = await db.order.findUniqueOrThrow({ where: { id: placed.orderId }, include: { items: true, events: true } });
    expect(order).toMatchObject({ status: "PENDING_PAYMENT", totalKobo: 840_000, platformFeeKobo: 9_000, paymentId: payment.id, buyerPhone: placed.buyer.phone });
    expect(order.code).toMatch(/^CP-[A-Z0-9]{6}$/);
    expect(order.items).toHaveLength(1);
    expect(order.events.map((e) => e.toStatus)).toEqual(["PENDING_PAYMENT"]);
    expect(await stockOf(s.variant.id)).toBe(7);

    expect(payment).toMatchObject({ status: "INITIALIZED", amountKobo: 840_000, provider: "MOCK", purpose: "ORDER", transferBankName: "CampusPlug Test Bank" });
    expect(payment.transferAccountNumber).toMatch(/^99\d{8}$/);
    expect(payment.expiresAt!.getTime() - d.c.now().getTime()).toBe(30 * 60_000);
  });

  it("shows the checkout the supplier's delivery options at selling prices", async () => {
    const s = await shop({ pod: true });
    const ctx = await checkoutContext(db, s.store.slug, s.code);
    expect(ctx).toMatchObject({ options: [{ id: s.variant.id, priceKobo: 280_000, maxQuantity: 10 }], payOnDelivery: { offered: true } });
    expect(ctx!.campuses).toEqual([expect.objectContaining({ id: s.campus.id, methods: [{ method: "PICKUP_POINT", feeKobo: 0, note: null }] })]);
    expect(await checkoutContext(db, s.store.slug, "NOPE99")).toBeNull();
  });

  it("refuses bad input with messages on the right fields, and takes no stock", async () => {
    const s = await shop({ stock: 2 });
    const d = setup();
    const phone = randomPhone();
    const place = (o: Partial<PlaceOrderInput>) => placeOrder(d.order, input(s, phone, o), { signedInPhone: phone });

    await expect(place({ quantity: 3 })).rejects.toMatchObject({ status: 409, code: "out_of_stock", details: { fields: { quantity: "Only 2 left. Choose 2 or fewer." } } });
    await expect(place({ pickupPointId: undefined })).rejects.toMatchObject({ status: 422, details: { fields: { pickupPointId: expect.any(String) } } });
    await expect(place({ deliveryMethod: "CAMPUS_DELIVERY" })).rejects.toMatchObject({ details: { fields: { deliveryMethod: expect.any(String) } } });
    const other = await db.campus.findFirstOrThrow({ where: { slug: { not: "unilag" } } });
    await expect(place({ campusId: other.id })).rejects.toMatchObject({ status: 422 });
    await expect(place({ buyerPhone: "12345" })).rejects.toMatchObject({ details: { fields: { buyerPhone: expect.any(String) } } });
    await expect(place({ itemCode: "NOPE99" })).rejects.toMatchObject({ status: 404 });
    await db.storefront.update({ where: { id: s.store.id }, data: { isPaused: true } });
    await expect(place({})).rejects.toMatchObject({ status: 409, code: "store_paused" });

    expect(await stockOf(s.variant.id)).toBe(2);
    expect(await db.order.count({ where: { buyerPhone: phone } })).toBe(0);
  });

  it("asks a buyer who isn't signed in with that number for a code, and accepts only the right one", async () => {
    const s = await shop();
    const d = setup();
    const phone = randomPhone();
    await expect(placeOrder(d.order, input(s, phone), {})).rejects.toMatchObject({ details: { fields: { otpCode: "Enter the 6-digit code we sent to your phone" } } });
    // Signed in with another number: still needs the code.
    await expect(placeOrder(d.order, input(s, phone), { signedInPhone: randomPhone() })).rejects.toMatchObject({ details: { fields: { otpCode: expect.any(String) } } });

    expect((await requestOtp({ db, sms: new MockSmsProvider(false), secret, now: d.c.now }, { phone, purpose: "CHECKOUT" })).ok).toBe(true);
    const code = latestMockMessageTo(phone)!.otpCode!;
    const wrong = code === "000000" ? "111111" : "000000";
    await expect(placeOrder(d.order, input(s, phone, { otpCode: wrong }), {})).rejects.toMatchObject({ details: { fields: { otpCode: expect.stringMatching(/not correct/) } } });
    expect(await stockOf(s.variant.id)).toBe(10);

    const placed = await placeOrder(d.order, input(s, phone, { otpCode: code }), {});
    expect(placed.buyer.phone).toBe(phone);
    // A login code can't be reused for checkout, and a checkout code only works once.
    await expect(placeOrder(d.order, input(s, phone, { otpCode: code }), {})).rejects.toMatchObject({ details: { fields: { otpCode: expect.any(String) } } });
  });

  it(`allows at most ${MAX_OPEN_UNPAID_ORDERS} unpaid transfer orders per phone`, async () => {
    const s = await shop();
    const d = setup();
    const phone = randomPhone();
    for (let i = 0; i < MAX_OPEN_UNPAID_ORDERS; i++) await placeOrder(d.order, input(s, phone), { signedInPhone: phone });
    await expect(placeOrder(d.order, input(s, phone), { signedInPhone: phone })).rejects.toMatchObject({ status: 429, code: "too_many_unpaid" });
  });

  it("gives the stock back and cancels the order when the transfer can't be started", async () => {
    const s = await shop();
    const failing = new MockPaymentGateway(secret);
    failing.createTransferAccount = async () => {
      throw new Error("provider down");
    };
    const d = setup(failing);
    const phone = randomPhone();
    const placed = await placeOrder(d.order, input(s, phone, { quantity: 2 }), { signedInPhone: phone });
    await expect(startTransferPayment(d.pay, placed.paymentId!, placed.buyer, "x")).rejects.toMatchObject({ status: 502, code: "payment_unavailable" });
    expect(await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).toMatchObject({ status: "CANCELLED", cancelReason: "payment_not_started" });
    expect(await db.payment.findUniqueOrThrow({ where: { id: placed.paymentId! } })).toMatchObject({ status: "FAILED" });
    expect(await stockOf(s.variant.id)).toBe(10);
  });
});

describe("pay on delivery", () => {
  it("places the order for the supplier with no payment, and texts everyone", async () => {
    const s = await shop({ pod: true });
    const d = setup();
    const phone = randomPhone();
    const placed = await placeOrder(d.order, input(s, phone, { paymentMethod: "PAY_ON_DELIVERY" }), { signedInPhone: phone });
    expect(placed.paymentId).toBeNull();
    expect(await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).toMatchObject({ status: "PLACED", paymentMethod: "PAY_ON_DELIVERY", paymentId: null });
    expect(await stockOf(s.variant.id)).toBe(9);

    await notifyOrderPlaced({ db, sms: new MockSmsProvider(false), appUrl: "https://app.test" }, placed.orderId);
    expect(latestMockMessageTo(phone)?.body).toContain(`https://app.test/o/${placed.trackingToken}`);
    expect(latestMockMessageTo(s.supplierUser.phone)?.body).toMatch(/new order/);
    expect(latestMockMessageTo(s.user.phone)?.body).toMatch(/you made a sale/);
  });

  it("is refused when the supplier doesn't allow it or the order is over the limit for a new buyer", async () => {
    const d = setup();
    const phone = randomPhone();
    const noPod = await shop({ pod: false });
    await expect(placeOrder(d.order, input(noPod, phone, { paymentMethod: "PAY_ON_DELIVERY" }), { signedInPhone: phone })).rejects.toMatchObject({
      details: { fields: { paymentMethod: expect.stringMatching(/doesn't take pay on delivery/) } },
    });
    const big = await shop({ pod: true, basePriceKobo: 1_200_000 }); // ₦12,300 > ₦10,000
    await expect(placeOrder(d.order, input(big, phone, { paymentMethod: "PAY_ON_DELIVERY" }), { signedInPhone: phone })).rejects.toMatchObject({
      details: { fields: { paymentMethod: expect.stringMatching(/up to ₦10,000/) } },
    });
  });

  it("an unverified supplier can't go into debt: their earnings must cover the reseller's profit (D71)", async () => {
    const s = await shop({ pod: true, verified: false });
    const phone = randomPhone();
    await expect(placeOrder(setup().order, input(s, phone, { paymentMethod: "PAY_ON_DELIVERY" }), { signedInPhone: phone })).rejects.toMatchObject({
      details: { fields: { paymentMethod: expect.stringMatching(/isn't available from this seller/) } },
    });
  });

  it("parallel checkouts can't take a supplier past the debt limit together (D71)", async () => {
    // ₦50 item with ₦9,900 profit: ₦9,950, just under the ₦10,000 limit. Two fit under the ₦20,000 debt limit.
    const s = await shop({ pod: true, basePriceKobo: 5_000, margin: "9900", stock: 20 });
    const d = setup();
    const phones = Array.from({ length: 6 }, () => randomPhone());
    const results = await Promise.allSettled(
      phones.map((phone) => placeOrder(d.order, input(s, phone, { paymentMethod: "PAY_ON_DELIVERY" }), { signedInPhone: phone })),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    for (const r of results.filter((r) => r.status === "rejected")) {
      expect((r as PromiseRejectedResult).reason).toMatchObject({ details: { fields: { paymentMethod: expect.stringMatching(/isn't available from this seller/) } } });
    }
    expect(await stockOf(s.variant.id)).toBe(18);
  });

  it("a buyer can have at most 3 pay-on-delivery orders open", async () => {
    const s = await shop({ pod: true });
    const d = setup();
    const phone = randomPhone();
    for (let i = 0; i < 3; i++) await placeOrder(d.order, input(s, phone, { paymentMethod: "PAY_ON_DELIVERY" }), { signedInPhone: phone });
    await expect(placeOrder(d.order, input(s, phone, { paymentMethod: "PAY_ON_DELIVERY" }), { signedInPhone: phone })).rejects.toMatchObject({
      details: { fields: { paymentMethod: expect.stringMatching(/already have pay-on-delivery orders/) } },
    });
  });
});

describe("payments", () => {
  it("an exact transfer moves the order to escrow and posts a balanced ledger entry", async () => {
    const s = await shop();
    const d = setup();
    const { placed, payment } = await transferOrder(s, d, { quantity: 2 });
    const { result } = await deliver(d, payment.reference);
    expect(result).toMatchObject({ status: 200, outcome: { kind: "paid", orderId: placed.orderId, refundDueKobo: 0, late: false } });

    const order = await db.order.findUniqueOrThrow({ where: { id: placed.orderId }, include: { events: { orderBy: { createdAt: "asc" } } } });
    expect(order.status).toBe("PAID_ESCROW");
    expect(order.paidAt).not.toBeNull();
    expect(order.events.map((e) => e.toStatus)).toEqual(["PENDING_PAYMENT", "PAID_ESCROW"]);
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: "SUCCEEDED", amountReceivedKobo: 560_000, refundDueKobo: 0, issue: null });
    expect(await postings(payment.id)).toEqual({ BUYER_PAYMENTS: 560_000, ESCROW: -560_000 });

    const tracked = await orderForTracking(db, placed.trackingToken, secret);
    expect(tracked).toMatchObject({ status: "PAID_ESCROW", statusLabel: "Paid", totalKobo: 560_000 });
    expect(JSON.stringify(tracked)).not.toContain(s.supplier.businessName);
  });

  it("a replayed webhook changes nothing: one event, one ledger posting", async () => {
    const s = await shop();
    const d = setup();
    const { payment } = await transferOrder(s, d);
    const { webhook } = await deliver(d, payment.reference);
    const again = await handlePaymentWebhook(d.pay, webhook.body, webhook.headers);
    expect(again).toMatchObject({ status: 200, body: { duplicate: true } });
    // A different event for the same, already-paid payment is processed but moves no money.
    await checkPayment(d.pay, payment.id);

    expect(await db.ledgerTransaction.count({ where: { paymentId: payment.id } })).toBe(1);
    expect(await db.webhookEvent.count({ where: { payload: { path: ["data", "reference"], equals: payment.reference } } })).toBe(1);
    expect(await postings(payment.id)).toEqual({ BUYER_PAYMENTS: 280_000, ESCROW: -280_000 });
  });

  it("rejects a webhook with a bad signature without storing or applying it", async () => {
    const s = await shop();
    const d = setup();
    const { placed, payment } = await transferOrder(s, d);
    const webhook = d.mock.simulateTransfer(payment.reference);
    const tampered = webhook.body.replace('"amountKobo":280000', '"amountKobo":2800000');
    expect(tampered).not.toBe(webhook.body);
    const res = await handlePaymentWebhook(d.pay, tampered, webhook.headers);
    expect(res.status).toBe(401);
    const noSig = await handlePaymentWebhook(d.pay, webhook.body, new Headers());
    expect(noSig.status).toBe(401);
    expect(await db.webhookEvent.count({ where: { payload: { path: ["data", "reference"], equals: payment.reference } } })).toBe(0);
    expect((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).status).toBe("PENDING_PAYMENT");
  });

  it("never trusts the webhook's amount: the provider is asked", async () => {
    const s = await shop();
    const d = setup();
    const { placed, payment } = await transferOrder(s, d);
    // A correctly signed webhook claiming money, for an account that received none.
    const body = JSON.stringify({ event: "transfer.received", id: `evt_${uniqueSuffix()}`, data: { reference: payment.reference, amountKobo: 280_000 } });
    const headers = new Headers({ "x-mock-signature": hmac(secret, "mock-webhook", body) });
    const res = await handlePaymentWebhook(d.pay, body, headers);
    expect(res).toMatchObject({ status: 200, outcome: { kind: "pending" } });
    expect((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).status).toBe("PENDING_PAYMENT");
  });

  it("an underpayment cancels the order, returns the stock and owes everything back; a top-up is owed back too", async () => {
    const s = await shop();
    const d = setup();
    const { phone, placed, payment } = await transferOrder(s, d, { quantity: 2 });
    expect(await stockOf(s.variant.id)).toBe(8);
    const { result } = await deliver(d, payment.reference, 500_000);
    expect(result.outcome).toMatchObject({ kind: "refund_due", reason: "UNDERPAID", receivedKobo: 500_000, expectedKobo: 560_000 });

    expect(await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).toMatchObject({ status: "CANCELLED", cancelReason: "underpaid" });
    expect(await stockOf(s.variant.id)).toBe(10);
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: "FAILED", issue: "UNDERPAID", amountReceivedKobo: 500_000, refundDueKobo: 500_000 });
    expect(await postings(payment.id)).toEqual({ BUYER_PAYMENTS: 500_000, REFUNDS: -500_000 });

    await notifyPaymentOutcome({ db, sms: new MockSmsProvider(false), appUrl: "https://app.test" }, result.outcome!);
    expect(latestMockMessageTo(phone)?.body).toMatch(/less than ₦5,600.*cancelled/);

    // The buyer sends the missing ₦600 afterwards: it can't revive the order; it's owed back as well.
    const topUp = await deliver(d, payment.reference, 60_000);
    expect(topUp.result.outcome).toMatchObject({ kind: "refund_due", reason: "EXTRA", receivedKobo: 60_000 });
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ amountReceivedKobo: 560_000, refundDueKobo: 560_000 });
    expect(await postings(payment.id)).toEqual({ BUYER_PAYMENTS: 560_000, REFUNDS: -560_000 });
    expect((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).status).toBe("CANCELLED");
  });

  it("an overpayment pays the order; escrow holds the price and the excess is owed back", async () => {
    const s = await shop();
    const d = setup();
    const { placed, payment } = await transferOrder(s, d);
    const { result } = await deliver(d, payment.reference, 300_001);
    expect(result.outcome).toMatchObject({ kind: "paid", refundDueKobo: 20_001 });
    expect((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).status).toBe("PAID_ESCROW");
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: "SUCCEEDED", issue: "OVERPAID", amountReceivedKobo: 300_001, refundDueKobo: 20_001 });
    expect(await postings(payment.id)).toEqual({ BUYER_PAYMENTS: 300_001, ESCROW: -280_000, REFUNDS: -20_001 });
    expect(await orderForTracking(db, placed.trackingToken, secret)).toMatchObject({ payment: { issue: "OVERPAID", refundDueKobo: 20_001 } });
  });

  it("reconciliation finds a payment whose webhook never came", async () => {
    const s = await shop();
    const d = setup();
    const { placed, payment } = await transferOrder(s, d);
    d.mock.simulateTransfer(payment.reference); // money arrives; the webhook is lost
    d.c.advance(61_000);
    const { summary } = await reconcilePayments(d.pay);
    expect(summary.paid).toBeGreaterThanOrEqual(1);
    expect((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).status).toBe("PAID_ESCROW");
    expect(await db.ledgerTransaction.count({ where: { paymentId: payment.id } })).toBe(1);
  });

  it("an unpaid order expires after the window: cancelled, stock back, buyer told", async () => {
    const s = await shop();
    const d = setup();
    const { phone, placed, payment } = await transferOrder(s, d, { quantity: 4 });
    expect(await stockOf(s.variant.id)).toBe(6);

    d.c.advance(10 * 60_000);
    await reconcilePayments(d.pay);
    expect((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).status).toBe("PENDING_PAYMENT");

    d.c.advance(20 * 60_000 + EXPIRY_GRACE_MS);
    const sms = new MockSmsProvider(false);
    await runScheduledJobs({ ...d.pay, secret, notify: { db, sms, appUrl: "https://app.test" } });
    expect(await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).toMatchObject({ status: "CANCELLED", cancelReason: "payment_expired" });
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("ABANDONED");
    expect(await stockOf(s.variant.id)).toBe(10);
    expect(latestMockMessageTo(phone)?.body).toMatch(/cancelled because no payment arrived in time/);
    expect(await db.ledgerTransaction.count({ where: { paymentId: payment.id } })).toBe(0);
  });

  it("a late payment brings the order back while the stock is still there", async () => {
    const s = await shop({ stock: 3 });
    const d = setup();
    const { placed, payment } = await transferOrder(s, d, { quantity: 2 });
    d.c.advance(31 * 60_000 + EXPIRY_GRACE_MS);
    await reconcilePayments(d.pay);
    expect(await stockOf(s.variant.id)).toBe(3);

    const { result } = await deliver(d, payment.reference);
    expect(result.outcome).toMatchObject({ kind: "paid", late: true });
    expect(await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).toMatchObject({ status: "PAID_ESCROW", cancelReason: null, cancelledAt: null });
    expect(await stockOf(s.variant.id)).toBe(1);
    expect(await postings(payment.id)).toEqual({ BUYER_PAYMENTS: 560_000, ESCROW: -560_000 });
  });

  it("a late payment is owed back when the stock has gone", async () => {
    const s = await shop({ stock: 2 });
    const d = setup();
    const { placed, payment } = await transferOrder(s, d, { quantity: 2 });
    d.c.advance(31 * 60_000 + EXPIRY_GRACE_MS);
    await reconcilePayments(d.pay);
    // Someone else buys the stock that came back.
    await transferOrder(s, d, { quantity: 2 });

    const { result } = await deliver(d, payment.reference);
    expect(result.outcome).toMatchObject({ kind: "refund_due", reason: "LATE", receivedKobo: 560_000 });
    expect((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).status).toBe("CANCELLED");
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: "FAILED", issue: "LATE", refundDueKobo: 560_000 });
    expect(await postings(payment.id)).toEqual({ BUYER_PAYMENTS: 560_000, REFUNDS: -560_000 });
    expect(await stockOf(s.variant.id)).toBe(0);
  });
});

describe("boosts", () => {
  it("a paid boost starts now; a second one starts when the first ends; both are platform revenue", async () => {
    const s = await shop();
    const d = setup();
    const supplier = { id: s.supplier.id, phone: s.supplierUser.phone };
    const [plan] = await boostPlans(db);
    const buy = async () => {
      const created = await createBoostPurchase(db, { gatewayName: "MOCK", now: d.c.now }, supplier, s.product.id, { planId: plan!.id });
      await startTransferPayment(d.pay, created.paymentId, { name: "Supplier", phone: supplier.phone }, created.description);
      const payment = await db.payment.findUniqueOrThrow({ where: { id: created.paymentId } });
      expect(payment).toMatchObject({ purpose: "BOOST", amountKobo: plan!.priceKobo, status: "INITIALIZED" });
      return { ...created, payment };
    };

    const first = await buy();
    expect((await db.productBoost.findUniqueOrThrow({ where: { id: first.boostId } })).status).toBe("PENDING_PAYMENT");
    expect((await deliver(d, first.payment.reference)).result.outcome).toMatchObject({ kind: "paid", boostId: first.boostId });
    const b1 = await db.productBoost.findUniqueOrThrow({ where: { id: first.boostId } });
    expect(b1).toMatchObject({ status: "ACTIVE", startsAt: d.c.now() });
    expect(b1.endsAt!.getTime() - b1.startsAt!.getTime()).toBe(plan!.durationHours * 3_600_000);
    expect(await postings(first.payment.id)).toEqual({ BUYER_PAYMENTS: plan!.priceKobo, PLATFORM_REVENUE: -plan!.priceKobo });

    d.c.advance(60_000);
    const second = await buy();
    await deliver(d, second.payment.reference);
    const b2 = await db.productBoost.findUniqueOrThrow({ where: { id: second.boostId } });
    expect(b2).toMatchObject({ status: "ACTIVE", startsAt: b1.endsAt });

    expect(await expireBoosts(db, new Date(b1.endsAt!.getTime() + 1))).toBeGreaterThanOrEqual(1);
    expect((await db.productBoost.findUniqueOrThrow({ where: { id: first.boostId } })).status).toBe("EXPIRED");
    expect((await db.productBoost.findUniqueOrThrow({ where: { id: second.boostId } })).status).toBe("ACTIVE");
  });

  it("only live products of the supplier's own can be boosted", async () => {
    const s = await shop();
    const [plan] = await boostPlans(db);
    const supplier = { id: s.supplier.id, phone: s.supplierUser.phone };
    const draft = await createProduct(db, s.supplier, { title: "Draft thing", status: "DRAFT" });
    await expect(createBoostPurchase(db, { gatewayName: "MOCK" }, supplier, draft.id, { planId: plan!.id })).rejects.toMatchObject({ status: 409, code: "not_live" });
    const other = await shop();
    await expect(createBoostPurchase(db, { gatewayName: "MOCK" }, supplier, other.product.id, { planId: plan!.id })).rejects.toMatchObject({ status: 404 });
    await expect(createBoostPurchase(db, { gatewayName: "MOCK" }, supplier, s.product.id, { planId: "nope" })).rejects.toMatchObject({ status: 422 });
  });

  it("an unpaid boost is cancelled when its payment window closes", async () => {
    const s = await shop();
    const d = setup();
    const [plan] = await boostPlans(db);
    const created = await createBoostPurchase(db, { gatewayName: "MOCK", now: d.c.now }, { id: s.supplier.id, phone: s.supplierUser.phone }, s.product.id, { planId: plan!.id });
    await startTransferPayment(d.pay, created.paymentId, { name: "Supplier", phone: s.supplierUser.phone }, created.description);
    d.c.advance(31 * 60_000 + EXPIRY_GRACE_MS);
    await reconcilePayments(d.pay);
    expect((await db.productBoost.findUniqueOrThrow({ where: { id: created.boostId } })).status).toBe("CANCELLED");
  });
});

describe("the ledger", () => {
  it("balances: every transaction and the whole ledger sum to zero", async () => {
    const unbalanced = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM (SELECT "transactionId" FROM "LedgerEntry" GROUP BY "transactionId" HAVING sum("amountKobo") <> 0) t`;
    expect(Number(unbalanced[0]!.n)).toBe(0);
    const total = await db.ledgerEntry.aggregate({ _sum: { amountKobo: true } });
    expect(total._sum.amountKobo ?? 0).toBe(0);
    expect(await db.ledgerTransaction.count()).toBeGreaterThan(0);
  });

  it("can't be edited or deleted", async () => {
    const entry = await db.ledgerEntry.findFirstOrThrow();
    await expect(db.ledgerEntry.update({ where: { id: entry.id }, data: { amountKobo: entry.amountKobo + 1 } })).rejects.toThrow();
    await expect(db.ledgerEntry.delete({ where: { id: entry.id } })).rejects.toThrow();
  });
});

// The mock bank lives in memory for the whole process; start clean so references never collide.
resetMockBank();
