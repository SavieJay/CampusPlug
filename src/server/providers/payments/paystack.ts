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
