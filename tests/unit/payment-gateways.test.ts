import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MockPaymentGateway, resetMockBank, MOCK_SIGNATURE_HEADER } from "@/server/providers/payments/mock";
import { OpayPaymentGateway } from "@/server/providers/payments/opay";
import { PaystackPaymentGateway } from "@/server/providers/payments/paystack";
import { PaymentGatewayError } from "@/server/providers/payments/types";

const SECRET = "unit-test-secret-unit-test-secret-0123";
const request = (reference = "CPOTEST1234") => ({
  reference,
  amountKobo: 300_000,
  expiresAt: new Date(Date.now() + 30 * 60_000),
  payer: { name: "Chidi Buyer", phone: "+2348091234567" },
  description: "CampusPlug order CP-TEST12",
});

function stubFetch(...responses: [number, unknown][]) {
  const fn = vi.fn();
  for (const [status, body] of responses) {
    fn.mockResolvedValueOnce(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  }
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMockBank();
});

describe("mock gateway", () => {
  it("gives a stable test account per reference and reports nothing paid until a transfer", async () => {
    const g = new MockPaymentGateway(SECRET);
    const a = await g.createTransferAccount(request());
    expect(a.accountNumber).toMatch(/^99\d{8}$/);
    expect((await g.createTransferAccount(request())).accountNumber).toBe(a.accountNumber);
    expect(await g.verify("CPOTEST1234")).toMatchObject({ status: "pending", amountReceivedKobo: 0 });
    expect(await g.verify("UNKNOWN")).toMatchObject({ status: "pending" });
  });

  it("signs simulated webhooks; a tampered body or another secret is rejected", async () => {
    const g = new MockPaymentGateway(SECRET);
    await g.createTransferAccount(request());
    const { body, headers } = g.simulateTransfer("CPOTEST1234", 250_000);
    expect(g.parseWebhook(body, headers)).toMatchObject({ valid: true, eventType: "transfer.received", reference: "CPOTEST1234" });
    expect(g.parseWebhook(body.replace("250000", "300000"), headers)).toEqual({ valid: false, reason: "bad signature" });
    expect(new MockPaymentGateway(`${SECRET}x`).parseWebhook(body, headers).valid).toBe(false);
    expect(g.parseWebhook(body, new Headers()).valid).toBe(false);
    // Transfers add up, like a provider's running total.
    g.simulateTransfer("CPOTEST1234", 50_000);
    expect(await g.verify("CPOTEST1234")).toMatchObject({ status: "succeeded", amountReceivedKobo: 300_000 });
  });

  it("reports an unpaid account as expired once its time is up", async () => {
    let now = new Date();
    const g = new MockPaymentGateway(SECRET, () => now);
    const r = request();
    await g.createTransferAccount(r);
    now = new Date(r.expiresAt.getTime() + 1);
    expect((await g.verify(r.reference)).status).toBe("expired");
    expect(MOCK_SIGNATURE_HEADER).toBe("x-mock-signature");
  });
});

describe("OPay", () => {
  const opay = () => new OpayPaymentGateway({ merchantId: "256612345678901", secretKey: SECRET, baseUrl: "https://testapi.opaycheckout.com", callbackUrl: "https://app.test/api/webhooks/payments/opay" });

  it("creates a bank-transfer payment signed with HMAC-SHA512 of the exact body", async () => {
    const fetchMock = stubFetch([200, { code: "00000", message: "SUCCESSFUL", data: { orderNo: "211004140885521681", nextAction: { transferAccountNumber: "6121234567", transferBankName: "OPay", expiredTimestamp: 1_900_000_000 } } }]);
    const account = await opay().createTransferAccount(request());
    expect(account).toEqual({ accountNumber: "6121234567", bankName: "OPay", accountName: null, expiresAt: new Date(1_900_000_000_000), providerTransactionId: "211004140885521681" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("https://testapi.opaycheckout.com/api/v1/international/payment/create");
    const sent = JSON.parse(init.body as string);
    expect(sent).toMatchObject({ reference: "CPOTEST1234", amount: { currency: "NGN", total: 300_000 }, country: "NG", payMethod: "BankTransfer", callbackUrl: "https://app.test/api/webhooks/payments/opay" });
    expect(sent.expireAt).toBeGreaterThanOrEqual(29);
    expect(init.headers.Authorization).toBe(`Bearer ${createHmac("sha512", SECRET).update(init.body as string).digest("hex")}`);
    expect(init.headers.MerchantId).toBe("256612345678901");
  });

  it("turns OPay error codes into gateway errors", async () => {
    stubFetch([200, { code: "02000", message: "authentication failed" }]);
    await expect(opay().createTransferAccount(request())).rejects.toBeInstanceOf(PaymentGatewayError);
    stubFetch([502, {}]);
    await expect(opay().createTransferAccount(request())).rejects.toMatchObject({ retryable: true });
  });

  it("maps payment statuses, and 'order not found' to still pending", async () => {
    stubFetch([200, { code: "00000", data: { reference: "R", orderNo: "1", status: "SUCCESS", amount: { total: 300_000, currency: "NGN" } } }]);
    expect(await opay().verify("R")).toMatchObject({ status: "succeeded", amountReceivedKobo: 300_000 });
    stubFetch([200, { code: "00000", data: { status: "PENDING", amount: { total: 300_000 } } }]);
    expect(await opay().verify("R")).toMatchObject({ status: "pending", amountReceivedKobo: 0 });
    stubFetch([200, { code: "00000", data: { status: "CLOSE" } }]);
    expect((await opay().verify("R")).status).toBe("expired");
    stubFetch([200, { code: "02812", message: "order not found" }]);
    expect((await opay().verify("R")).status).toBe("pending");
  });

  it("verifies callbacks with HMAC-SHA3-512 over OPay's field template", () => {
    const payload = {
      amount: "300000",
      currency: "NGN",
      reference: "CPOTEST1234",
      refunded: false,
      status: "SUCCESS",
      timestamp: "2026-12-11T10:00:00Z",
      token: "220112345678",
      transactionId: "211004140885521681",
    };
    const template =
      '{Amount:"300000",Currency:"NGN",Reference:"CPOTEST1234",Refunded:f,Status:"SUCCESS",Timestamp:"2026-12-11T10:00:00Z",Token:"220112345678",TransactionID:"211004140885521681"}';
    const sha512 = createHmac("sha3-512", SECRET).update(template).digest("hex");
    const body = JSON.stringify({ payload, sha512, type: "transaction-status" });
    expect(opay().parseWebhook(body)).toMatchObject({ valid: true, reference: "CPOTEST1234", eventKey: "211004140885521681:SUCCESS:" });
    expect(opay().parseWebhook(body.replace('"300000"', '"400000"')).valid).toBe(false);
    expect(opay().parseWebhook(JSON.stringify({ payload, sha512: createHmac("sha512", SECRET).update(template).digest("hex") })).valid).toBe(false);
    expect(opay().parseWebhook("not json").valid).toBe(false);
  });
});

describe("Paystack", () => {
  const paystack = () => new PaystackPaymentGateway({ secretKey: "sk_test_abc", baseUrl: "https://api.paystack.co", emailDomain: "buyers.app.test" });

  it("charges with bank_transfer and a placeholder email, never the buyer's phone", async () => {
    const fetchMock = stubFetch([200, { status: true, data: { id: 42, account_number: "1234567890", account_name: "PAYSTACK-CAMPUSPLUG", bank: { name: "Wema Bank" }, account_expires_at: "2026-12-11T10:30:00.000Z" } }]);
    const account = await paystack().createTransferAccount(request());
    expect(account).toEqual({ accountNumber: "1234567890", bankName: "Wema Bank", accountName: "PAYSTACK-CAMPUSPLUG", expiresAt: new Date("2026-12-11T10:30:00.000Z"), providerTransactionId: "42" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("https://api.paystack.co/charge");
    expect(init.headers.Authorization).toBe("Bearer sk_test_abc");
    const sent = JSON.parse(init.body as string);
    expect(sent).toMatchObject({ email: "cpotest1234@buyers.app.test", amount: 300_000, reference: "CPOTEST1234" });
    expect(init.body).not.toContain("2348091234567");
  });

  it("maps verify results, including the fee and a missing transaction", async () => {
    stubFetch([200, { status: true, data: { id: 9, status: "success", amount: 300_000, fees: 1_500, paid_at: "2026-12-11T10:05:00.000Z" } }]);
    expect(await paystack().verify("R")).toEqual({ reference: "R", status: "succeeded", amountReceivedKobo: 300_000, feeKobo: 1_500, paidAt: new Date("2026-12-11T10:05:00.000Z"), providerTransactionId: "9" });
    stubFetch([200, { status: true, data: { status: "abandoned", amount: 300_000 } }]);
    expect(await paystack().verify("R")).toMatchObject({ status: "expired", amountReceivedKobo: 0 });
    stubFetch([404, { status: false, message: "Transaction reference not found" }]);
    expect((await paystack().verify("R")).status).toBe("pending");
  });

  it("checks the x-paystack-signature header against the raw body", () => {
    const body = JSON.stringify({ event: "charge.success", data: { id: 9, reference: "CPOTEST1234", amount: 300_000 } });
    const sig = createHmac("sha512", "sk_test_abc").update(body).digest("hex");
    expect(paystack().parseWebhook(body, new Headers({ "x-paystack-signature": sig }))).toMatchObject({ valid: true, eventKey: "charge.success:9", reference: "CPOTEST1234" });
    expect(paystack().parseWebhook(`${body} `, new Headers({ "x-paystack-signature": sig })).valid).toBe(false);
    expect(paystack().parseWebhook(body, new Headers()).valid).toBe(false);
  });
});
