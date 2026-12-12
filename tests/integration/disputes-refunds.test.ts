import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { requestOtp } from "@/server/auth/otp";
import { createDbClient } from "@/server/db";
import { userBalanceKobo } from "@/server/ledger/balances";
import { processAcceptTimeouts, processAutoComplete } from "@/server/orders/fulfilment";
import { orderForTracking } from "@/server/orders/tracking";
import { handlePaymentWebhook } from "@/server/payments/flow";
import { MOCK_BANKS, MockPaymentGateway } from "@/server/providers/payments/mock";
import { clearMockOutbox, latestMockMessageTo, MockSmsProvider } from "@/server/providers/sms/mock";
import { checkRefund, markRefundSentManually, reconcileRefunds, setRefundAccountByAdmin, setRefundAccountByBuyer } from "@/server/refunds/refunds";
import { openDispute, resolveDispute, respondToDispute, withdrawDispute } from "@/server/trust/disputes";
import { createUser } from "../support/factories";
import { orderKit } from "../support/orders";

const db = createDbClient();
const secret = process.env.AUTH_SECRET!;
const gateway = new MockPaymentGateway(secret);
const sms = new MockSmsProvider(false);
const kit = orderKit(db, gateway, secret);
const { flow, shop } = kit;
const refundDeps = { db, gateway, secret };
const BANK = MOCK_BANKS[0]!;
const HOUR = 3_600_000;
afterAll(() => db.$disconnect());
beforeEach(() => clearMockOutbox());

let admin: { id: string };
const problem = { reason: "DAMAGED", details: "The pack was torn open and half empty." } as const;

async function adminUser() {
  admin ??= await createUser(db, { name: "Ada Admin" }).then((u) => db.user.update({ where: { id: u.id }, data: { roles: ["ADMIN"] } }));
  return admin;
}

/** Every ledger transaction balances: entries sum to zero (also enforced by a trigger). */
async function expectZeroSum(orderId: string) {
  const txns = await db.ledgerTransaction.findMany({ where: { orderId }, select: { entries: { select: { amountKobo: true } } } });
  for (const t of txns) expect(t.entries.reduce((a, e) => a + e.amountKobo, 0)).toBe(0);
}

async function disputed(method: "transfer" | "pod" = "transfer") {
  const s = await shop({ pod: method === "pod" });
  const { order, phone } = await kit.delivered(s, method);
  const change = await openDispute(flow, order.trackingToken, problem);
  expect(change).toMatchObject({ kind: "opened", to: "DISPUTED" });
  return { s, order, phone };
}

describe("opening a dispute (D59)", () => {
  it("a delivered order can be reported: it stops auto-completing and nobody is paid yet", async () => {
    const s = await shop();
    const { order } = await kit.delivered(s);
    expect(order.autoCompleteAt).not.toBeNull();
    await openDispute(flow, order.trackingToken, problem);

    const row = await db.order.findUniqueOrThrow({ where: { id: order.id }, include: { dispute: true } });
    expect(row).toMatchObject({ status: "DISPUTED", autoCompleteAt: null });
    expect(row.dispute).toMatchObject({ status: "OPEN", reason: "DAMAGED", openedByPhone: order.buyerPhone });
    // The auto-complete job leaves it alone, even long after.
    await processAutoComplete({ ...flow, now: () => new Date(Date.now() + 30 * 24 * HOUR) });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("DISPUTED");
    expect(await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE")).toBe(0);
    // Money still sits in escrow: captured, nothing released.
    expect(await kit.orderPostings(order.id)).toEqual({ BUYER_PAYMENTS: 450_000, ESCROW: -450_000 });

    const tracked = await orderForTracking(db, order.trackingToken, secret);
    expect(tracked?.dispute).toMatchObject({ reason: "DAMAGED", status: "OPEN", canWithdraw: true });
    // Twice is refused.
    await expect(openDispute(flow, order.trackingToken, problem)).rejects.toMatchObject({ status: 409 });
  });

  it("only within the window after delivery, and not once completed with the code", async () => {
    const s = await shop();
    const late = await kit.delivered(s);
    const { disputeWindowHours } = await db.platformConfig.findUniqueOrThrow({ where: { id: 1 } });
    const after = () => new Date(late.order.deliveredAt!.getTime() + (disputeWindowHours + 1) * HOUR);
    await expect(openDispute({ ...flow, now: after }, late.order.trackingToken, problem)).rejects.toMatchObject({ code: "dispute_window_closed" });

    const done = await kit.completed(s);
    await expect(openDispute(flow, done.order.trackingToken, problem)).rejects.toMatchObject({ status: 409 });
    const early = await kit.placed(s);
    await expect(openDispute(flow, early.order.trackingToken, problem)).rejects.toMatchObject({ status: 409 });
    await expect(openDispute(flow, "no-such-token", problem)).rejects.toMatchObject({ status: 404 });
  });

  it("the supplier can reply while it's open; the buyer can withdraw and the order settles normally", async () => {
    const { s, order } = await disputed();
    await respondToDispute(db, { supplierId: s.supplier.id }, order.id, { response: "It left us sealed; photo on WhatsApp." });
    await respondToDispute(db, { supplierId: s.supplier.id }, order.id, { response: "It left us sealed, see the photo." });
    expect((await db.dispute.findUniqueOrThrow({ where: { orderId: order.id } })).sellerResponse).toBe("It left us sealed, see the photo.");
    // Another supplier can't.
    const other = await shop();
    await expect(respondToDispute(db, { supplierId: other.supplier.id }, order.id, { response: "Not mine at all" })).rejects.toMatchObject({ status: 404 });

    expect(await withdrawDispute(flow, order.trackingToken)).toMatchObject({ kind: "withdrawn", to: "COMPLETED" });
    expect(await db.dispute.findUniqueOrThrow({ where: { orderId: order.id } })).toMatchObject({ status: "WITHDRAWN" });
    expect(await kit.orderPostings(order.id)).toEqual({ BUYER_PAYMENTS: 450_000, SUPPLIER_BALANCE: -250_000, RESELLER_BALANCE: -180_000, PLATFORM_REVENUE: -20_000 });
    await expect(withdrawDispute(flow, order.trackingToken)).rejects.toMatchObject({ status: 409 });
    await expect(respondToDispute(db, { supplierId: s.supplier.id }, order.id, { response: "Too late now" })).rejects.toMatchObject({ status: 409 });
  });
});

describe("resolving a dispute: the refund ledger (D59, D60)", () => {
  it("release: the order completes and pays out exactly as without a dispute", async () => {
    const { s, order } = await disputed();
    const a = await adminUser();
    const change = await resolveDispute(flow, a.id, order.id, { outcome: "release", note: "Seller's photo shows it sealed." });
    expect(change).toMatchObject({ to: "COMPLETED", refundKobo: 0 });
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "COMPLETED", refundedKobo: 0, completedAt: expect.any(Date) });
    expect(await db.dispute.findUniqueOrThrow({ where: { orderId: order.id } })).toMatchObject({ status: "RESOLVED_RELEASE", resolvedById: a.id, refundKobo: 0 });
    expect(await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE")).toBe(250_000);
    expect(await db.refund.count({ where: { orderId: order.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { actorUserId: a.id, action: "dispute.release", entityId: order.id } })).toBe(1);
    await expectZeroSum(order.id);
  });

  it("partial refund: comes out of the supplier's share; the refund is owed in REFUNDS", async () => {
    const { s, order } = await disputed();
    const a = await adminUser();
    // ₦1,000 back: the supplier gets ₦1,500 of their ₦2,500; the reseller and platform keep theirs.
    const change = await resolveDispute(flow, a.id, order.id, { outcome: "partial_refund", refundAmount: "1,000", note: "Half the pack was missing." });
    expect(change).toMatchObject({ to: "COMPLETED", refundKobo: 100_000 });
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "COMPLETED", refundedKobo: 100_000 });
    expect(await kit.orderPostings(order.id)).toEqual({ BUYER_PAYMENTS: 450_000, SUPPLIER_BALANCE: -150_000, RESELLER_BALANCE: -180_000, PLATFORM_REVENUE: -20_000, REFUNDS: -100_000 });
    const txn = await db.ledgerTransaction.findUniqueOrThrow({ where: { idempotencyKey: `release:${order.id}` } });
    expect(txn.type).toBe("PARTIAL_REFUND");
    expect(await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE")).toBe(150_000);
    expect(await userBalanceKobo(db, s.user.id, "RESELLER_BALANCE")).toBe(180_000);

    const refunds = await db.refund.findMany({ where: { orderId: order.id } });
    expect(refunds).toEqual([expect.objectContaining({ amountKobo: 100_000, reason: "dispute", status: "OWED", buyerPhone: order.buyerPhone, paymentId: order.paymentId })]);
    expect((await db.payment.findUniqueOrThrow({ where: { id: order.paymentId! } })).refundDueKobo).toBe(100_000);
    await expectZeroSum(order.id);
  });

  it("a partial refund must be more than ₦0 and less than the total", async () => {
    const { order } = await disputed();
    const a = await adminUser();
    for (const refundAmount of ["0", "4500", "5000", "abc", ""]) {
      await expect(resolveDispute(flow, a.id, order.id, { outcome: "partial_refund", refundAmount, note: "Trying amounts" })).rejects.toMatchObject({ status: 422 });
    }
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("DISPUTED");
    expect(await db.ledgerTransaction.count({ where: { orderId: order.id, type: { in: ["PARTIAL_REFUND", "REFUND", "ESCROW_RELEASED"] } } })).toBe(0);
  });

  it("full refund: everything owed back to the buyer, nobody earns", async () => {
    const { s, order } = await disputed();
    const a = await adminUser();
    const change = await resolveDispute(flow, a.id, order.id, { outcome: "refund", note: "Wrong item entirely." });
    expect(change).toMatchObject({ to: "REFUNDED", refundKobo: 450_000 });
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "REFUNDED", refundedKobo: 450_000, cancelReason: "dispute_refunded" });
    expect(await kit.orderPostings(order.id)).toEqual({ BUYER_PAYMENTS: 450_000, REFUNDS: -450_000 });
    expect(await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE")).toBe(0);
    expect(await db.refund.findFirstOrThrow({ where: { orderId: order.id } })).toMatchObject({ amountKobo: 450_000, status: "OWED" });
    // Decided once only.
    await expect(resolveDispute(flow, a.id, order.id, { outcome: "release", note: "Changed my mind" })).rejects.toMatchObject({ status: 409 });
    expect(await db.refund.count({ where: { orderId: order.id } })).toBe(1);
    await expectZeroSum(order.id);
  });

  it("pay on delivery: the supplier holds the cash, so the refund comes from their balance", async () => {
    const { s, order } = await disputed("pod");
    const a = await adminUser();
    await resolveDispute(flow, a.id, order.id, { outcome: "partial_refund", refundAmount: "1000", note: "Some missing." });
    // The supplier collected ₦4,500 and keeps ₦1,500: owes ₦1,800 + ₦200 + ₦1,000 refund.
    expect(await kit.orderPostings(order.id)).toEqual({ SUPPLIER_BALANCE: 300_000, RESELLER_BALANCE: -180_000, PLATFORM_REVENUE: -20_000, REFUNDS: -100_000 });
    expect(await userBalanceKobo(db, s.supplierUser.id, "SUPPLIER_BALANCE")).toBe(-300_000);
    expect(await db.refund.findFirstOrThrow({ where: { orderId: order.id } })).toMatchObject({ amountKobo: 100_000, paymentId: null });

    const full = await disputed("pod");
    await resolveDispute(flow, a.id, full.order.id, { outcome: "refund", note: "Never arrived." });
    expect(await db.order.findUniqueOrThrow({ where: { id: full.order.id } })).toMatchObject({ status: "REFUNDED", refundedKobo: 450_000 });
    expect(await kit.orderPostings(full.order.id)).toEqual({ SUPPLIER_BALANCE: 450_000, REFUNDS: -450_000 });
    await expectZeroSum(order.id);
    await expectZeroSum(full.order.id);
  });

  it("only an admin moves a disputed order", async () => {
    const { order } = await disputed();
    await expect(processAcceptTimeouts(flow)).resolves.toBeDefined();
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("DISPUTED");
  });
});

describe("sending refunds (D60)", () => {
  async function owedRefund(method: "transfer" | "pod" = "transfer", amount = "1000") {
    const d = await disputed(method);
    await resolveDispute(flow, (await adminUser()).id, d.order.id, { outcome: "partial_refund", refundAmount: amount, note: "Some missing." });
    const refund = await db.refund.findFirstOrThrow({ where: { orderId: d.order.id } });
    return { ...d, refund };
  }

  async function code(phone: string) {
    const sent = await requestOtp({ db, sms, secret }, { phone, purpose: "REFUND_ACCOUNT" });
    expect(sent.ok).toBe(true);
    return latestMockMessageTo(phone)!.otpCode!;
  }

  it("the buyer gives an account, proven with a code to the order's phone, and it's sent", async () => {
    const { order, phone, refund } = await owedRefund();
    // No code, or a wrong one: nothing happens.
    await expect(setRefundAccountByBuyer(refundDeps, order.trackingToken, { bankCode: BANK.code, accountNumber: "0123456789" })).rejects.toMatchObject({ status: 422 });
    const otp = await code(phone);
    const wrong = otp === "000000" ? "111111" : "000000";
    await expect(setRefundAccountByBuyer(refundDeps, order.trackingToken, { bankCode: BANK.code, accountNumber: "0123456789", otpCode: wrong })).rejects.toMatchObject({ status: 422 });
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe("OWED");

    const result = await setRefundAccountByBuyer(refundDeps, order.trackingToken, { bankCode: BANK.code, accountNumber: "0123 456 789", otpCode: otp });
    expect(result).toMatchObject({ accountName: "CAMPUSPLUG TEST ACCOUNT 6789", results: [{ refundId: refund.id, outcome: "sent" }] });
    const row = await db.refund.findUniqueOrThrow({ where: { id: refund.id } });
    expect(row).toMatchObject({ status: "SENT", attempts: 1, accountNumber: "0123456789", bankCode: BANK.code, sentAt: expect.any(Date) });
    expect(row.reference).toMatch(/^cpr[a-z0-9]{16}$/);
    // REFUNDS goes back to zero for this order; the buyer's money has left.
    expect(await kit.orderPostings(order.id)).toEqual({ BUYER_PAYMENTS: 350_000, SUPPLIER_BALANCE: -150_000, RESELLER_BALANCE: -180_000, PLATFORM_REVENUE: -20_000 });
    expect(await db.ledgerTransaction.findUniqueOrThrow({ where: { idempotencyKey: `refund:${refund.id}:sent:1` } })).toMatchObject({ type: "REFUND_SENT", refundId: refund.id });
    // Nothing more is owed on this order.
    await expect(setRefundAccountByBuyer(refundDeps, order.trackingToken, { bankCode: BANK.code, accountNumber: "0123456789", otpCode: "123456" })).rejects.toMatchObject({ code: "nothing_owed" });
  });

  it("a failed transfer leaves it owed, to send again with a new reference", async () => {
    const { order, phone, refund } = await owedRefund();
    const first = await setRefundAccountByBuyer(refundDeps, order.trackingToken, { bankCode: BANK.code, accountNumber: "0123459999", otpCode: await code(phone) });
    expect(first.results).toEqual([{ refundId: refund.id, outcome: "failed" }]);
    const failed = await db.refund.findUniqueOrThrow({ where: { id: refund.id } });
    expect(failed).toMatchObject({ status: "OWED", attempts: 1, failureReason: expect.stringMatching(/closed/) });
    expect(await kit.orderPostings(order.id)).toMatchObject({ REFUNDS: -100_000 });

    const a = await adminUser();
    const again = await setRefundAccountByAdmin(refundDeps, a.id, refund.id, { bankCode: BANK.code, accountNumber: "0123451234" });
    expect(again.outcome).toBe("sent");
    const sent = await db.refund.findUniqueOrThrow({ where: { id: refund.id } });
    expect(sent).toMatchObject({ status: "SENT", attempts: 2, failureReason: null });
    expect(sent.reference).not.toBe(failed.reference);
    expect(await kit.orderPostings(order.id)).not.toHaveProperty("REFUNDS");
    expect(await db.auditLog.count({ where: { action: "refund.send", entityId: refund.id } })).toBe(1);
  });

  it("pending: settled by the provider's webhook, or by reconciliation; a later reversal makes it owed again", async () => {
    const { order, refund } = await owedRefund();
    const a = await adminUser();
    expect((await setRefundAccountByAdmin(refundDeps, a.id, refund.id, { bankCode: BANK.code, accountNumber: "0123458888" })).outcome).toBe("pending");
    const sending = await db.refund.findUniqueOrThrow({ where: { id: refund.id } });
    expect(sending.status).toBe("SENDING");
    // Can't be sent twice or marked sent while in flight.
    await expect(setRefundAccountByAdmin(refundDeps, a.id, refund.id, { bankCode: BANK.code, accountNumber: "0123451234" })).rejects.toMatchObject({ status: 409 });
    await expect(markRefundSentManually(db, a.id, refund.id, "Paid by hand")).rejects.toMatchObject({ status: 409 });

    const webhook = gateway.settleMockPayout(sending.reference!, "succeeded");
    const handled = await handlePaymentWebhook({ db, gateway }, webhook.body, webhook.headers);
    expect(handled).toMatchObject({ refund: { refundId: refund.id, outcome: "sent" } });
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe("SENT");
    // The same webhook again changes nothing.
    await handlePaymentWebhook({ db, gateway }, webhook.body, webhook.headers);
    expect(await db.ledgerTransaction.count({ where: { refundId: refund.id, type: "REFUND_SENT" } })).toBe(1);

    // The bank sends it back later: owed again, and REFUNDS shows it.
    const reversed = gateway.settleMockPayout(sending.reference!, "reversed");
    await handlePaymentWebhook({ db, gateway }, reversed.body, reversed.headers);
    expect(await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).toMatchObject({ status: "OWED", sentAt: null, failureReason: expect.stringMatching(/Reversed/) });
    expect(await kit.orderPostings(order.id)).toMatchObject({ REFUNDS: -100_000, BUYER_PAYMENTS: 450_000 });
    await expectZeroSum(order.id);
  });

  it("reconciliation finds what the webhook missed", async () => {
    const { refund } = await owedRefund();
    const a = await adminUser();
    await setRefundAccountByAdmin(refundDeps, a.id, refund.id, { bankCode: BANK.code, accountNumber: "0123458888" });
    const { reference } = await db.refund.findUniqueOrThrow({ where: { id: refund.id } });
    gateway.settleMockPayout(reference!, "succeeded"); // no webhook reaches us
    const later = { ...refundDeps, now: () => new Date(Date.now() + 5 * 60_000) };
    const changed = await reconcileRefunds(later);
    expect(changed).toContainEqual({ refundId: refund.id, outcome: "sent" });
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe("SENT");
    expect(await checkRefund(refundDeps, refund.id)).toBe("unchanged");
  });

  it("an admin can record a refund paid outside the app, once", async () => {
    const { order, refund } = await owedRefund("pod");
    const a = await adminUser();
    await expect(markRefundSentManually(db, a.id, refund.id, "x")).rejects.toMatchObject({ status: 422 });
    await markRefundSentManually(db, a.id, refund.id, "Sent from the provider dashboard, ref TRF123");
    expect(await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).toMatchObject({ status: "SENT", manualNote: "Sent from the provider dashboard, ref TRF123", sentById: a.id });
    await expect(markRefundSentManually(db, a.id, refund.id, "Again")).rejects.toMatchObject({ status: 409 });
    expect(await db.ledgerTransaction.count({ where: { refundId: refund.id, type: "REFUND_SENT" } })).toBe(1);
    expect(await kit.orderPostings(order.id)).not.toHaveProperty("REFUNDS");
  });
});

describe("refunds owed outside disputes", () => {
  it("an order the supplier never accepts: refund row for the whole payment", async () => {
    const s = await shop();
    const { order } = await kit.placed(s);
    await db.order.update({ where: { id: order.id }, data: { paidAt: new Date(Date.now() - 49 * HOUR) } });
    await processAcceptTimeouts(flow);
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "REFUNDED" });
    expect(await db.refund.findMany({ where: { orderId: order.id } })).toEqual([expect.objectContaining({ amountKobo: 450_000, reason: "order_not_filled", status: "OWED" })]);
    expect((await db.payment.findUniqueOrThrow({ where: { id: order.paymentId! } })).refundDueKobo).toBe(450_000);
    expect(await kit.orderPostings(order.id)).toEqual({ BUYER_PAYMENTS: 450_000, REFUNDS: -450_000 });
  });
});
