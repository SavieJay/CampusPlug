import { createHmac, timingSafeEqual } from "node:crypto";
import { gatewayFetch, koboField, obj, str } from "./http";
import {
  PaymentGatewayError,
  type ParsedWebhook,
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
    private readonly config: { merchantId: string; secretKey: string; baseUrl: string; callbackUrl: string },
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

  /** Signs the exact bytes sent: HMAC-SHA512 of the JSON body with the secret key, as a Bearer token. */
  private async call(path: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const body = JSON.stringify(payload);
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
