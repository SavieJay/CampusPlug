import { hmac, randomShortCode, safeEqualHex } from "@/lib/crypto";
import type { Kobo } from "@/lib/money";
import type {
  Bank,
  ParsedWebhook,
  PaymentGateway,
  PayoutTransferRequest,
  PayoutTransferResult,
  TransferAccount,
  TransferAccountRequest,
  VerifiedPayment,
} from "./types";

/**
 * A pretend bank for development, tests and demos. It hands out account numbers and records the
 * transfers you "make" with `simulateTransfer`, which also returns a signed webhook exactly as a real
 * provider would send one. State lives in memory for the whole server process (like the mock SMS outbox).
 */
type MockAccount = {
  accountNumber: string;
  amountKobo: Kobo;
  expiresAt: Date;
  receivedKobo: Kobo;
  paidAt: Date | null;
  transactionId: string | null;
};

type MockPayout = { amountKobo: number; accountNumber: string; status: PayoutTransferResult["status"]; transferCode: string; failureReason: string | null };

const store = globalThis as unknown as { __campusplugMockBank?: Map<string, MockAccount>; __campusplugMockPayouts?: Map<string, MockPayout> };
function bank(): Map<string, MockAccount> {
  store.__campusplugMockBank ??= new Map();
  return store.__campusplugMockBank;
}
function payouts(): Map<string, MockPayout> {
  store.__campusplugMockPayouts ??= new Map();
  return store.__campusplugMockPayouts;
}

/** Real CBN codes, so the list looks like the real thing in demos. */
export const MOCK_BANKS: Bank[] = [
  { code: "044", name: "Access Bank" },
  { code: "023", name: "Citibank Nigeria" },
  { code: "050", name: "Ecobank Nigeria" },
  { code: "070", name: "Fidelity Bank" },
  { code: "011", name: "First Bank of Nigeria" },
  { code: "214", name: "First City Monument Bank" },
  { code: "058", name: "Guaranty Trust Bank" },
  { code: "50211", name: "Kuda Bank" },
  { code: "50515", name: "Moniepoint MFB" },
  { code: "999992", name: "OPay" },
  { code: "999991", name: "PalmPay" },
  { code: "232", name: "Sterling Bank" },
  { code: "033", name: "United Bank for Africa" },
  { code: "035", name: "Wema Bank" },
  { code: "057", name: "Zenith Bank" },
];

/**
 * Test accounts for payouts, by the last digits of the account number:
 *   …9999 → the transfer fails ("account closed")
 *   …8888 → the transfer stays pending until `settleMockPayout`
 *   000…  → no such account (name enquiry finds nothing)
 *   anything else → paid at once
 */
export const MOCK_PAYOUT_RULES = { fail: "9999", pending: "8888", unknownPrefix: "000" } as const;

export const MOCK_BANK_NAME = "CampusPlug Test Bank";
export const MOCK_SIGNATURE_HEADER = "x-mock-signature";

export class MockPaymentGateway implements PaymentGateway {
  readonly name = "MOCK" as const;

  constructor(
    private readonly secret: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async createTransferAccount(request: TransferAccountRequest): Promise<TransferAccount> {
    // A stable 10-digit number per reference, starting 99 so it can't be mistaken for a real account.
    const digits = BigInt(`0x${hmac(this.secret, "mock-account", request.reference).slice(0, 12)}`) % 100_000_000n;
    const accountNumber = `99${digits.toString().padStart(8, "0")}`;
    bank().set(request.reference, {
      accountNumber,
      amountKobo: request.amountKobo,
      expiresAt: request.expiresAt,
      receivedKobo: 0,
      paidAt: null,
      transactionId: null,
    });
    return { accountNumber, bankName: MOCK_BANK_NAME, accountName: "CampusPlug Checkout", expiresAt: request.expiresAt, providerTransactionId: null };
  }

  async verify(reference: string): Promise<VerifiedPayment> {
    const account = bank().get(reference);
    if (!account || account.receivedKobo === 0) {
      // Unknown here (e.g. the server restarted): treat as not paid; our own expiry still applies.
      const expired = account ? this.now() >= account.expiresAt : false;
      return { reference, status: expired ? "expired" : "pending", amountReceivedKobo: 0, feeKobo: null, paidAt: null, providerTransactionId: null };
    }
    return {
      reference,
      status: "succeeded",
      amountReceivedKobo: account.receivedKobo,
      feeKobo: 0,
      paidAt: account.paidAt,
      providerTransactionId: account.transactionId,
    };
  }

  /**
   * Pretends the payer sent `amountKobo` (the asked amount by default) to the account, even after it
   * expired (to test late payments). Returns the webhook the "provider" would send.
   */
  simulateTransfer(reference: string, amountKobo?: Kobo): { body: string; headers: Headers } {
    const account = bank().get(reference);
    if (!account) throw new Error(`mock bank has no account for ${reference}`);
    const amount = amountKobo ?? account.amountKobo;
    account.receivedKobo += amount;
    account.paidAt ??= this.now();
    account.transactionId ??= `MOCKTX${randomShortCode(10)}`;
    const body = JSON.stringify({
      event: "transfer.received",
      id: `evt_${randomShortCode(12)}`,
      data: { reference, amountKobo: amount, transactionId: account.transactionId },
    });
    return { body, headers: new Headers({ [MOCK_SIGNATURE_HEADER]: this.sign(body), "content-type": "application/json" }) };
  }

  async listBanks(): Promise<Bank[]> {
    return MOCK_BANKS;
  }

  async resolveAccount(bankCode: string, accountNumber: string): Promise<{ accountName: string } | null> {
    if (!MOCK_BANKS.some((b) => b.code === bankCode) || !/^\d{10}$/.test(accountNumber) || accountNumber.startsWith(MOCK_PAYOUT_RULES.unknownPrefix)) return null;
    return { accountName: `CAMPUSPLUG TEST ACCOUNT ${accountNumber.slice(-4)}` };
  }

  async sendTransfer(request: PayoutTransferRequest): Promise<PayoutTransferResult> {
    const existing = payouts().get(request.reference);
    if (existing) return this.result(existing); // same reference: no second transfer
    const status = request.accountNumber.endsWith(MOCK_PAYOUT_RULES.fail)
      ? "failed"
      : request.accountNumber.endsWith(MOCK_PAYOUT_RULES.pending)
        ? "pending"
        : "succeeded";
    const payout: MockPayout = {
      amountKobo: request.amountKobo,
      accountNumber: request.accountNumber,
      status,
      transferCode: `TRF_${randomShortCode(10)}`,
      failureReason: status === "failed" ? "Account closed (test account)" : null,
    };
    payouts().set(request.reference, payout);
    return this.result(payout);
  }

  async verifyTransfer(reference: string): Promise<PayoutTransferResult> {
    const payout = payouts().get(reference);
    return payout ? this.result(payout) : { status: "not_found", providerTransferCode: null };
  }

  /** Test mode: finishes a pending payout and returns its signed webhook, as a provider would send it. */
  settleMockPayout(reference: string, outcome: "succeeded" | "failed" | "reversed"): { body: string; headers: Headers } {
    const payout = payouts().get(reference);
    if (!payout) throw new Error(`mock bank has no payout ${reference}`);
    payout.status = outcome;
    payout.failureReason = outcome === "succeeded" ? null : outcome === "failed" ? "Failed by the test bank" : "Reversed by the test bank";
    const body = JSON.stringify({ event: `transfer.${outcome}`, id: `evt_${randomShortCode(12)}`, data: { reference, transferCode: payout.transferCode } });
    return { body, headers: new Headers({ [MOCK_SIGNATURE_HEADER]: this.sign(body), "content-type": "application/json" }) };
  }

  private result(p: MockPayout): PayoutTransferResult {
    return { status: p.status, providerTransferCode: p.transferCode, failureReason: p.failureReason };
  }

  parseWebhook(rawBody: string, headers: Headers): ParsedWebhook {
    const signature = headers.get(MOCK_SIGNATURE_HEADER) ?? "";
    if (!/^[0-9a-f]{64}$/.test(signature) || !safeEqualHex(signature, this.sign(rawBody))) return { valid: false, reason: "bad signature" };
    try {
      const payload = JSON.parse(rawBody) as { event?: unknown; id?: unknown; data?: { reference?: unknown } };
      if (typeof payload.id !== "string" || typeof payload.event !== "string") return { valid: false, reason: "malformed" };
      const reference = typeof payload.data?.reference === "string" ? payload.data.reference : null;
      return { valid: true, eventKey: payload.id, eventType: payload.event, reference, payload };
    } catch {
      return { valid: false, reason: "not JSON" };
    }
  }

  private sign(body: string): string {
    return hmac(this.secret, "mock-webhook", body);
  }
}

/** For tests: forget every mock account. */
export function resetMockBank() {
  bank().clear();
  payouts().clear();
}
