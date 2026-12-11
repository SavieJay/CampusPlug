import { createHmac, timingSafeEqual } from "node:crypto";
import { gatewayFetch, koboField, obj, str } from "./http";
import {
  PaymentGatewayError,
  type Bank,
  type ParsedWebhook,
  type PayoutTransferRequest,
  type PayoutTransferResult,
  type PayoutTransferStatus,
  type PaymentGateway,
  type TransferAccount,
  type TransferAccountRequest,
  type VerifiedPayment,
  type VerifiedStatus,
} from "./types";

/**
 * Paystack "Pay with Transfer" through the Charge API: a one-time account per payment (DECISIONS D23, D47).
 * Amounts are in kobo. Webhooks are signed with HMAC-SHA512 of the raw body using the secret key.
 * Paystack needs an email on every charge; buyers don't give one, so a per-payment placeholder on our
 * own domain is sent (never the buyer's phone). Test against Paystack's test mode before going live.
 */
export class PaystackPaymentGateway implements PaymentGateway {
  readonly name = "PAYSTACK" as const;

  constructor(private readonly config: { secretKey: string; baseUrl: string; emailDomain: string }) {}

  async createTransferAccount(request: TransferAccountRequest): Promise<TransferAccount> {
    const { status, json } = await gatewayFetch("PAYSTACK", `${this.config.baseUrl}/charge`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        email: `${request.reference.toLowerCase()}@${this.config.emailDomain}`,
        amount: request.amountKobo,
        reference: request.reference,
        bank_transfer: { account_expires_at: request.expiresAt.toISOString() },
        metadata: { description: request.description },
      }),
    });
    const res = obj(json);
    if (status >= 400 || res.status !== true) {
      throw new PaymentGatewayError(`Paystack charge failed: ${str(res.message) ?? `HTTP ${status}`}`, "PAYSTACK", false);
    }
    const data = obj(res.data);
    const accountNumber = str(data.account_number);
    const bankName = str(obj(data.bank).name);
    if (!accountNumber || !bankName) throw new PaymentGatewayError("Paystack returned no transfer account", "PAYSTACK", true);
    const expires = str(data.account_expires_at);
    return {
      accountNumber,
      bankName,
      accountName: str(data.account_name),
      expiresAt: expires && !Number.isNaN(Date.parse(expires)) ? new Date(expires) : request.expiresAt,
      providerTransactionId: str(data.id),
    };
  }

  async verify(reference: string): Promise<VerifiedPayment> {
    const { status, json } = await gatewayFetch("PAYSTACK", `${this.config.baseUrl}/transaction/verify/${encodeURIComponent(reference)}`, {
      method: "GET",
      headers: this.headers(),
    });
    if (status === 404) return { reference, status: "pending", amountReceivedKobo: 0, feeKobo: null, paidAt: null, providerTransactionId: null };
    const res = obj(json);
    if (status >= 400 || res.status !== true) {
      throw new PaymentGatewayError(`Paystack verify failed: ${str(res.message) ?? `HTTP ${status}`}`, "PAYSTACK", false);
    }
    const data = obj(res.data);
    const mapped = PAYSTACK_STATUS[str(data.status) ?? ""] ?? "pending";
    const paidAt = str(data.paid_at);
    return {
      reference,
      status: mapped,
      amountReceivedKobo: mapped === "succeeded" ? (koboField(data.amount) ?? 0) : 0,
      feeKobo: koboField(data.fees),
      paidAt: paidAt && !Number.isNaN(Date.parse(paidAt)) ? new Date(paidAt) : null,
      providerTransactionId: str(data.id),
    };
  }

  parseWebhook(rawBody: string, headers: Headers): ParsedWebhook {
    const signature = (headers.get("x-paystack-signature") ?? "").toLowerCase();
    const expected = createHmac("sha512", this.config.secretKey).update(rawBody).digest("hex");
    if (!/^[0-9a-f]{128}$/.test(signature) || !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) {
      return { valid: false, reason: "bad signature" };
    }
    try {
      const body = obj(JSON.parse(rawBody));
      const data = obj(body.data);
      const event = str(body.event) ?? "unknown";
      return { valid: true, eventKey: `${event}:${str(data.id) ?? str(data.reference) ?? "unknown"}`, eventType: event, reference: str(data.reference), payload: body };
    } catch {
      return { valid: false, reason: "not JSON" };
    }
  }

  // ───────────── Payouts (Transfers API) ─────────────

  /** Nigerian banks, a page of 100 at a time (Paystack's most per page), following its cursor. */
  async listBanks(): Promise<Bank[]> {
    const banks: Bank[] = [];
    let next: string | null = null;
    for (let page = 0; page < 10; page++) {
      const q = new URLSearchParams({ country: "nigeria", currency: "NGN", perPage: "100", use_cursor: "true" });
      if (next) q.set("next", next);
      const { status, json } = await gatewayFetch("PAYSTACK", `${this.config.baseUrl}/bank?${q}`, { method: "GET", headers: this.headers() });
      const res = obj(json);
      if (status >= 400 || res.status !== true || !Array.isArray(res.data)) throw new PaymentGatewayError(`Paystack bank list failed: HTTP ${status}`, "PAYSTACK", status >= 500);
      for (const b of (res.data as unknown[]).map(obj)) {
        if (b.active !== false && b.is_deleted !== true && str(b.code) && str(b.name)) banks.push({ code: str(b.code)!, name: str(b.name)! });
      }
      next = str(obj(res.meta).next);
      if (!next) break;
    }
    return banks;
  }

  async resolveAccount(bankCode: string, accountNumber: string): Promise<{ accountName: string } | null> {
    const q = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode });
    const { status, json } = await gatewayFetch("PAYSTACK", `${this.config.baseUrl}/bank/resolve?${q}`, { method: "GET", headers: this.headers() });
    const res = obj(json);
    // 422/400: Paystack couldn't resolve the account.
    if (status === 400 || status === 404 || status === 422) return null;
    if (status >= 400 || res.status !== true) throw new PaymentGatewayError(`Paystack name enquiry failed: ${str(res.message) ?? `HTTP ${status}`}`, "PAYSTACK", false);
    const name = str(obj(res.data).account_name);
    return name ? { accountName: name } : null;
  }

  async sendTransfer(request: PayoutTransferRequest): Promise<PayoutTransferResult> {
    let recipientCode = request.recipientCode ?? null;
    if (!recipientCode) {
      const { status, json } = await gatewayFetch("PAYSTACK", `${this.config.baseUrl}/transferrecipient`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ type: "nuban", name: request.accountName, account_number: request.accountNumber, bank_code: request.bankCode, currency: "NGN" }),
      });
      const res = obj(json);
      recipientCode = str(obj(res.data).recipient_code);
      if (status >= 400 || res.status !== true || !recipientCode) {
        throw new PaymentGatewayError(`Paystack recipient failed: ${str(res.message) ?? `HTTP ${status}`}`, "PAYSTACK", status >= 500);
      }
    }
    const { status, json } = await gatewayFetch("PAYSTACK", `${this.config.baseUrl}/transfer`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ source: "balance", amount: request.amountKobo, recipient: recipientCode, reference: request.reference, reason: request.narration, currency: "NGN" }),
    });
    const res = obj(json);
    if (status >= 400 || res.status !== true) {
      // A repeated reference means the first attempt got through: ask how it went.
      if (/reference/i.test(str(res.message) ?? "") && /exist|duplicate|already/i.test(str(res.message) ?? "")) return { ...(await this.verifyTransfer(request.reference)), recipientCode };
      throw new PaymentGatewayError(`Paystack transfer failed: ${str(res.message) ?? `HTTP ${status}`}`, "PAYSTACK", status >= 500);
    }
    return { ...transferResult(obj(res.data)), recipientCode };
  }

  async verifyTransfer(reference: string): Promise<PayoutTransferResult> {
    const { status, json } = await gatewayFetch("PAYSTACK", `${this.config.baseUrl}/transfer/verify/${encodeURIComponent(reference)}`, { method: "GET", headers: this.headers() });
    if (status === 404) return { status: "not_found", providerTransferCode: null };
    const res = obj(json);
    if (status >= 400 || res.status !== true) throw new PaymentGatewayError(`Paystack transfer check failed: ${str(res.message) ?? `HTTP ${status}`}`, "PAYSTACK", status >= 500);
    return transferResult(obj(res.data));
  }

  private headers() {
    return { Authorization: `Bearer ${this.config.secretKey}`, "Content-Type": "application/json" };
  }
}

const PAYSTACK_STATUS: Record<string, VerifiedStatus> = {
  success: "succeeded",
  failed: "failed",
  reversed: "failed",
  abandoned: "expired",
  ongoing: "pending",
  pending: "pending",
  processing: "pending",
  queued: "pending",
};

const TRANSFER_STATUS: Record<string, PayoutTransferStatus> = {
  success: "succeeded",
  failed: "failed",
  reversed: "reversed",
  abandoned: "failed",
  blocked: "failed",
  rejected: "failed",
  pending: "pending",
  processing: "pending",
  received: "pending",
  queued: "pending",
};

function transferResult(data: Record<string, unknown>): PayoutTransferResult {
  const raw = str(data.status) ?? "";
  // "otp": the Paystack account asks for an OTP on every transfer (turn that off for API payouts). It stays
  // pending, never failed: someone could still finalise it in the dashboard, and failing it would pay twice.
  if (raw === "otp") return { status: "pending", providerTransferCode: str(data.transfer_code), failureReason: "Waiting for a transfer OTP in the Paystack dashboard" };
  const status = TRANSFER_STATUS[raw] ?? "pending";
  return { status, providerTransferCode: str(data.transfer_code), failureReason: status === "failed" || status === "reversed" ? (str(data.reason) ?? str(data.gateway_response) ?? raw) : null };
}
