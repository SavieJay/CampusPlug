import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MockPaymentGateway, resetMockBank, MOCK_BANKS, MOCK_SIGNATURE_HEADER } from "@/server/providers/payments/mock";
import { OpayPaymentGateway, sortedJson } from "@/server/providers/payments/opay";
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

const transfer = (overrides: Partial<{ reference: string; accountNumber: string; recipientCode: string | null }> = {}) => ({
  reference: "cpptest0000000000001",
  amountKobo: 150_000,
  bankCode: "058",
  accountNumber: "0123456789",
  accountName: "ADA OKAFOR",
  narration: "CampusPlug earnings",
  ...overrides,
});

describe("payouts: mock bank", () => {
  it("resolves test accounts, pays, fails or holds transfers by the account's last digits, once per reference", async () => {
    const g = new MockPaymentGateway(SECRET);
    expect((await g.listBanks()).length).toBeGreaterThan(10);
    expect(await g.resolveAccount(MOCK_BANKS[0]!.code, "0123456789")).toEqual({ accountName: "CAMPUSPLUG TEST ACCOUNT 6789" });
    expect(await g.resolveAccount(MOCK_BANKS[0]!.code, "0001234567")).toBeNull();
    expect(await g.resolveAccount("nope", "0123456789")).toBeNull();

    expect(await g.sendTransfer(transfer())).toMatchObject({ status: "succeeded", providerTransferCode: expect.stringMatching(/^TRF_/) });
    const again = await g.sendTransfer(transfer({ accountNumber: "0123459999" }));
    expect(again.status).toBe("succeeded"); // same reference: the first transfer's result, not a second one
    expect(await g.sendTransfer(transfer({ reference: "cppfail", accountNumber: "0123459999" }))).toMatchObject({ status: "failed", failureReason: expect.any(String) });
    expect((await g.sendTransfer(transfer({ reference: "cpppending", accountNumber: "0123458888" }))).status).toBe("pending");
    expect((await g.verifyTransfer("cppunknown")).status).toBe("not_found");

    const hook = g.settleMockPayout("cpppending", "succeeded");
    expect(g.parseWebhook(hook.body, hook.headers)).toMatchObject({ valid: true, eventType: "transfer.succeeded", reference: "cpppending" });
    expect((await g.verifyTransfer("cpppending")).status).toBe("succeeded");
  });
});

describe("payouts: OPay", () => {
  const opay = (publicKey: string | null = "OPAYPUB_test") =>
    new OpayPaymentGateway({ merchantId: "256612345678901", secretKey: SECRET, baseUrl: "https://testapi.opaycheckout.com", callbackUrl: "https://app.test/cb", publicKey, payoutBaseUrl: "http://sandbox-cashierapi.opayweb.com" });

  it("serialises signed bodies with keys sorted at every level", () => {
    expect(sortedJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: "x" } })).toBe('{"a":{"c":"x","d":[{"y":2,"z":1}]},"b":1}');
  });

  it("sends a bank transfer in kobo as a string, signed with HMAC-SHA512 of the sorted body", async () => {
    const fetchMock = stubFetch([200, { code: "00000", message: "SUCCESSFUL", data: { reference: "cpptest0000000000001", orderNo: "211021000000001", amount: "150000", status: "PENDING" } }]);
    expect(await opay().sendTransfer(transfer())).toEqual({ status: "pending", providerTransferCode: "211021000000001", failureReason: null });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("http://sandbox-cashierapi.opayweb.com/api/v3/transfer/toBank");
    const body = init.body as string;
    expect(body).toBe(sortedJson(JSON.parse(body)));
    expect(JSON.parse(body)).toMatchObject({ amount: "150000", currency: "NGN", country: "NG", receiver: { bankCode: "058", bankAccountNumber: "0123456789", name: "ADA OKAFOR", nameCheck: "yes" } });
    expect(init.headers.Authorization).toBe(`Bearer ${createHmac("sha512", SECRET).update(body).digest("hex")}`);
    expect(init.headers.MerchantId).toBe("256612345678901");
  });

  it("maps transfer statuses (both spellings) and treats an unknown reference as not found", async () => {
    stubFetch([200, { code: "00000", data: { orderNo: "1", status: "SUCCESSFUL" } }]);
    expect((await opay().verifyTransfer("r")).status).toBe("succeeded");
    stubFetch([200, { code: "00000", data: { orderNo: "1", status: "FAILED", failureReason: "Invalid account" } }]);
    expect(await opay().verifyTransfer("r")).toMatchObject({ status: "failed", failureReason: "Invalid account" });
    stubFetch([200, { code: "00000", data: { orderNo: "1", status: "CLOSE" } }]);
    expect((await opay().verifyTransfer("r")).status).toBe("failed");
    stubFetch([200, { code: "02006", message: "order not found" }]);
    expect((await opay().verifyTransfer("r")).status).toBe("not_found");
    stubFetch([200, { code: "02001", message: "Insufficient balance" }]);
    await expect(opay().verifyTransfer("r")).rejects.toBeInstanceOf(PaymentGatewayError);
  });

  it("lists banks and resolves names with the public key; a failed lookup is 'not found'", async () => {
    const fetchMock = stubFetch([200, { code: "00000", data: [{ code: "058", name: "GTBank" }, { code: "", name: "Broken" }] }]);
    expect(await opay().listBanks()).toEqual([{ code: "058", name: "GTBank" }]);
    expect((fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }])[1].headers.Authorization).toBe("Bearer OPAYPUB_test");
    stubFetch([200, { code: "00000", data: { accountName: "ADA OKAFOR" } }]);
    expect(await opay().resolveAccount("058", "0123456789")).toEqual({ accountName: "ADA OKAFOR" });
    stubFetch([200, { code: "02000", message: "account not found" }]);
    expect(await opay().resolveAccount("058", "0123456789")).toBeNull();
    await expect(opay(null).listBanks()).rejects.toMatchObject({ retryable: false, message: /OPAY_PUBLIC_KEY/ });
  });
});

describe("payouts: Paystack", () => {
  const paystack = () => new PaystackPaymentGateway({ secretKey: "sk_test_abc", baseUrl: "https://api.paystack.co", emailDomain: "buyers.app.test" });

  it("creates a recipient once, then transfers from the balance with our reference", async () => {
    const fetchMock = stubFetch(
      [201, { status: true, data: { recipient_code: "RCP_abc" } }],
      [200, { status: true, data: { transfer_code: "TRF_1", status: "success", reference: "cpptest0000000000001" } }],
    );
    expect(await paystack().sendTransfer(transfer())).toEqual({ status: "succeeded", providerTransferCode: "TRF_1", failureReason: null, recipientCode: "RCP_abc" });
    const calls = fetchMock.mock.calls as [string, RequestInit][];
    expect(calls[0]![0]).toBe("https://api.paystack.co/transferrecipient");
    expect(JSON.parse(calls[0]![1].body as string)).toEqual({ type: "nuban", name: "ADA OKAFOR", account_number: "0123456789", bank_code: "058", currency: "NGN" });
    expect(calls[1]![0]).toBe("https://api.paystack.co/transfer");
    expect(JSON.parse(calls[1]![1].body as string)).toMatchObject({ source: "balance", amount: 150_000, recipient: "RCP_abc", reference: "cpptest0000000000001" });

    const reuse = stubFetch([200, { status: true, data: { transfer_code: "TRF_2", status: "pending" } }]);
    expect((await paystack().sendTransfer(transfer({ recipientCode: "RCP_abc" }))).status).toBe("pending");
    expect(reuse).toHaveBeenCalledTimes(1);
  });

  it("a repeated reference asks how the first one went; a transfer waiting for an OTP stays pending", async () => {
    stubFetch([400, { status: false, message: "Transfer reference already exists" }], [200, { status: true, data: { transfer_code: "TRF_1", status: "otp" } }]);
    expect(await paystack().sendTransfer(transfer({ recipientCode: "RCP_abc" }))).toMatchObject({ status: "pending", providerTransferCode: "TRF_1" });
    stubFetch([200, { status: true, data: { status: "reversed", reason: "Bank rejected" } }]);
    expect(await paystack().verifyTransfer("r")).toMatchObject({ status: "reversed", failureReason: "Bank rejected" });
    stubFetch([404, { status: false, message: "Transfer not found" }]);
    expect((await paystack().verifyTransfer("r")).status).toBe("not_found");
    stubFetch([503, { status: false }]);
    await expect(paystack().verifyTransfer("r")).rejects.toMatchObject({ retryable: true });
  });

  it("pages through the bank list and resolves account names", async () => {
    const fetchMock = stubFetch(
      [200, { status: true, data: [{ code: "058", name: "GTBank", active: true }], meta: { next: "cursor1" } }],
      [200, { status: true, data: [{ code: "999", name: "Gone", is_deleted: true }, { code: "044", name: "Access Bank" }], meta: { next: null } }],
    );
    expect(await paystack().listBanks()).toEqual([
      { code: "058", name: "GTBank" },
      { code: "044", name: "Access Bank" },
    ]);
    expect((fetchMock.mock.calls[1] as [string])[0]).toContain("next=cursor1");
    expect((fetchMock.mock.calls[0] as [string])[0]).toContain("perPage=100");
    stubFetch([200, { status: true, data: { account_name: "ADA OKAFOR" } }]);
    expect(await paystack().resolveAccount("058", "0123456789")).toEqual({ accountName: "ADA OKAFOR" });
    stubFetch([422, { status: false, message: "Could not resolve account name" }]);
    expect(await paystack().resolveAccount("058", "0123456789")).toBeNull();
  });
});
