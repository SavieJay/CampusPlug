import { hmac, randomShortCode, safeEqualHex } from "@/lib/crypto";
import type { Kobo } from "@/lib/money";
import type { ParsedWebhook, PaymentGateway, TransferAccount, TransferAccountRequest, VerifiedPayment } from "./types";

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

const store = globalThis as unknown as { __campusplugMockBank?: Map<string, MockAccount> };
function bank(): Map<string, MockAccount> {
  store.__campusplugMockBank ??= new Map();
  return store.__campusplugMockBank;
}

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
}
