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
 * OPay Checkout, "BankTransfer" pay method: a one-time account per payment (DECISIONS D23, D47).
 * Written from documentation.opaycheckout.com (bank-transfer, query-payment-status, api-signature and
 * callback-signature pages). Before going live, run it against OPay's sandbox and confirm with OPay:
 * which key signs the status query, that `amount.total` is in kobo, and how partial transfers are reported.
 */
export class OpayPaymentGateway implements PaymentGateway {
  readonly name = "OPAY" as const;

  constructor(
    private readonly config: {
      merchantId: string;
      secretKey: string;
      baseUrl: string;
      callbackUrl: string;
      /** Payouts only (D56). */
      publicKey?: string | null;
      payoutBaseUrl?: string;
    },
  ) {}

  async createTransferAccount(request: TransferAccountRequest): Promise<TransferAccount> {
    const minutes = Math.max(1, Math.round((request.expiresAt.getTime() - Date.now()) / 60_000));
    const data = await this.call("/api/v1/international/payment/create", {
      reference: request.reference,
      amount: { currency: "NGN", total: request.amountKobo },
      country: "NG",
      payMethod: "BankTransfer",
      product: { name: request.description, description: request.description },
      callbackUrl: this.config.callbackUrl,
      expireAt: minutes,
      customerName: request.payer.name,
      userPhone: request.payer.phone,
    });
    const next = obj(data.nextAction);
    const accountNumber = str(next.transferAccountNumber);
    const bankName = str(next.transferBankName);
    if (!accountNumber || !bankName) throw new PaymentGatewayError("OPay returned no transfer account", "OPAY", true);
    const expiry = Number(next.expiredTimestamp);
    return {
      accountNumber,
      bankName,
      accountName: null, // not returned by OPay
      // The docs don't say seconds or milliseconds; values like 1641773850 are seconds.
      expiresAt: Number.isFinite(expiry) && expiry > 0 ? new Date(expiry < 1e12 ? expiry * 1000 : expiry) : request.expiresAt,
      providerTransactionId: str(data.orderNo),
    };
  }

  async verify(reference: string): Promise<VerifiedPayment> {
    let data: Record<string, unknown>;
    try {
      data = await this.call("/api/v1/international/cashier/status", { reference, country: "NG" });
    } catch (err) {
      // "Order not found" (00012 / 02812): nothing was created or paid yet.
      if (err instanceof PaymentGatewayError && /\b(00012|02812)\b/.test(err.message)) {
        return { reference, status: "pending", amountReceivedKobo: 0, feeKobo: null, paidAt: null, providerTransactionId: null };
      }
      throw err;
    }
    const status = OPAY_STATUS[str(data.status) ?? ""] ?? "pending";
    const total = koboField(obj(data.amount).total);
    return {
      reference,
      status,
      amountReceivedKobo: status === "succeeded" ? (total ?? 0) : 0,
      feeKobo: null, // not in the status response
      paidAt: null,
      providerTransactionId: str(data.orderNo),
    };
  }

  // OPay signs inside the body (`sha512`), not in a header.
  parseWebhook(rawBody: string): ParsedWebhook {
    let body: Record<string, unknown>;
    try {
      body = obj(JSON.parse(rawBody));
    } catch {
      return { valid: false, reason: "not JSON" };
    }
    const p = obj(body.payload);
    const signature = str(body.sha512)?.toLowerCase() ?? "";
    // Exact string from OPay's callback-signature samples, HMAC-SHA3-512 with the secret key.
    const signed =
      `{Amount:"${str(p.amount) ?? ""}",Currency:"${str(p.currency) ?? ""}",Reference:"${str(p.reference) ?? ""}",` +
      `Refunded:${p.refunded === true ? "t" : "f"},Status:"${str(p.status) ?? ""}",Timestamp:"${str(p.timestamp) ?? ""}",` +
      `Token:"${str(p.token) ?? ""}",TransactionID:"${str(p.transactionId) ?? ""}"}`;
    const expected = createHmac("sha3-512", this.config.secretKey).update(signed).digest("hex");
    if (!/^[0-9a-f]{128}$/.test(signature) || !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) {
      return { valid: false, reason: "bad signature" };
    }
    const reference = str(p.reference);
    return {
      valid: true,
      eventKey: `${str(p.transactionId) ?? reference ?? "unknown"}:${str(p.status) ?? ""}:${p.refunded === true ? "refunded" : ""}`,
      eventType: `${str(body.type) ?? "transaction-status"}:${str(p.status) ?? ""}`,
      reference,
      payload: body,
    };
  }

  // ───────────── Payouts: OPay's v3 merchant API (D56) ─────────────
  // Written from OPay's official SDKs (opay-sdk-java, opay-sdk-golang, 2021); no current OPay page documents
  // bank payouts. There is no transfer callback: transfers are followed by polling (reconciliation).

  async listBanks(): Promise<Bank[]> {
    const data = await this.payoutCall("/api/v3/banks", { countryCode: "NG" }, "public");
    if (!Array.isArray(data)) throw new PaymentGatewayError("OPay returned no bank list", "OPAY", true);
    return (data as unknown[]).map(obj).filter((b) => str(b.code) && str(b.name)).map((b) => ({ code: str(b.code)!, name: str(b.name)! }));
  }

  /**
   * Name enquiry. Not in OPay's official SDKs: this is the endpoint community clients use, sending the
   * account number under both names they disagree on. Confirm with OPay before going live (D56).
   */
  async resolveAccount(bankCode: string, accountNumber: string): Promise<{ accountName: string } | null> {
    let data: unknown;
    try {
      data = await this.payoutCall("/api/v3/verification/accountNumber/resolve", { bankAccountNo: accountNumber, bankAccountNumber: accountNumber, bankCode, countryCode: "NG" }, "public");
    } catch (err) {
      if (err instanceof PaymentGatewayError && !err.retryable) return null;
      throw err;
    }
    const name = str(obj(data).accountName);
    return name ? { accountName: name } : null;
  }

  async sendTransfer(request: PayoutTransferRequest): Promise<PayoutTransferResult> {
    const data = await this.payoutCall(
      "/api/v3/transfer/toBank",
      {
        reference: request.reference,
        amount: String(request.amountKobo), // kobo, as a string (SDK docs)
        currency: "NGN",
        country: "NG",
        reason: request.narration,
        // nameCheck "yes": OPay refuses the transfer if the account name no longer matches.
        receiver: { bankCode: request.bankCode, bankAccountNumber: request.accountNumber, name: request.accountName, nameCheck: "yes" },
      },
      "signed",
    );
    return opayTransferResult(obj(data));
  }

  async verifyTransfer(reference: string): Promise<PayoutTransferResult> {
    let data: unknown;
    try {
      data = await this.payoutCall("/api/v3/transfer/status/toBank", { reference }, "signed");
    } catch (err) {
      // No stable "not found" code is documented; a non-retryable error that mentions it counts as not found.
      if (err instanceof PaymentGatewayError && !err.retryable && /not\s*(exist|found)|search order error|\b96\b/i.test(err.message)) {
        return { status: "not_found", providerTransferCode: null };
      }
      throw err;
    }
    return opayTransferResult(obj(data));
  }

  private async payoutCall(path: string, payload: Record<string, unknown>, auth: "public" | "signed"): Promise<unknown> {
    if (!this.config.payoutBaseUrl || (auth === "public" && !this.config.publicKey)) {
      throw new PaymentGatewayError("OPay payouts need OPAY_PUBLIC_KEY and OPAY_PAYOUT_BASE_URL", "OPAY", false);
    }
    const body = sortedJson(payload);
    const token = auth === "public" ? this.config.publicKey! : createHmac("sha512", this.config.secretKey).update(body).digest("hex");
    const { json } = await gatewayFetch("OPAY", `${this.config.payoutBaseUrl}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, MerchantId: this.config.merchantId, "Content-Type": "application/json" },
      body,
    });
    const res = obj(json);
    const code = str(res.code);
    if (code !== "00000") throw new PaymentGatewayError(`OPay error ${code ?? "?"}: ${str(res.message) ?? "unknown"}`, "OPAY", code === "09" || code === "90");
    return res.data;
  }

  /**
   * Signs the exact bytes sent: HMAC-SHA512 of the JSON body with the secret key, as a Bearer token. OPay
   * asks for the keys sorted alphabetically before signing, so the body is serialised that way.
   */
  private async call(path: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const body = sortedJson(payload);
    const signature = createHmac("sha512", this.config.secretKey).update(body).digest("hex");
    const { json } = await gatewayFetch("OPAY", `${this.config.baseUrl}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signature}`, MerchantId: this.config.merchantId, "Content-Type": "application/json" },
      body,
    });
    const res = obj(json);
    const code = str(res.code);
    if (code !== "00000" && code !== "00") {
      throw new PaymentGatewayError(`OPay error ${code ?? "?"}: ${str(res.message) ?? "unknown"}`, "OPAY", code === "50003");
    }
    return obj(res.data);
  }
}

const OPAY_STATUS: Record<string, VerifiedStatus> = {
  INITIAL: "pending",
  PENDING: "pending",
  SUCCESS: "succeeded",
  FAIL: "failed",
  CLOSE: "expired",
};

/** Compact JSON with keys sorted alphabetically at every level, as OPay signs it. */
export function sortedJson(value: unknown): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(sort(value));
}

// Transfers report SUCCESSFUL/FAILED/CLOSED; collections use SUCCESS/FAIL/CLOSE. Accept both spellings.
const OPAY_TRANSFER_STATUS: Record<string, PayoutTransferStatus> = {
  INITIAL: "pending",
  PENDING: "pending",
  SUCCESSFUL: "succeeded",
  SUCCESS: "succeeded",
  FAILED: "failed",
  FAIL: "failed",
  CLOSED: "failed",
  CLOSE: "failed",
};

function opayTransferResult(data: Record<string, unknown>): PayoutTransferResult {
  const status = OPAY_TRANSFER_STATUS[str(data.status) ?? ""] ?? "pending";
  return { status, providerTransferCode: str(data.orderNo), failureReason: status === "failed" ? (str(data.failureReason) ?? "Failed") : null };
}
