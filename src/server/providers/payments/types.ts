import type { Kobo } from "@/lib/money";

/** Which provider a payment went through (the `PaymentProvider` enum, minus ones we don't integrate). */
export type GatewayName = "MOCK" | "OPAY" | "PAYSTACK";

export interface TransferAccountRequest {
  /** Our payment reference: letters and digits only, unique. */
  reference: string;
  amountKobo: Kobo;
  /** When the account stops accepting the transfer. */
  expiresAt: Date;
  payer: { name: string; phone: string };
  /** Shown on the provider's side, e.g. "CampusPlug order CP-7K3X9A". */
  description: string;
}

/** A one-time bank account for exactly one payment (DECISIONS D23). */
export interface TransferAccount {
  accountNumber: string;
  bankName: string;
  /** Some providers don't return one; we then show "CampusPlug" (D47). */
  accountName: string | null;
  expiresAt: Date;
  providerTransactionId: string | null;
}

export type VerifiedStatus = "pending" | "succeeded" | "failed" | "expired";

/** A payment's state as the provider reports it when asked directly (never trusted from a webhook alone). */
export interface VerifiedPayment {
  reference: string;
  status: VerifiedStatus;
  /** What arrived. Can differ from what was asked for (D46). 0 while nothing has arrived. */
  amountReceivedKobo: Kobo;
  /** The provider's processing fee, if it reports one. */
  feeKobo: Kobo | null;
  paidAt: Date | null;
  providerTransactionId: string | null;
}

export type ParsedWebhook =
  | { valid: true; eventKey: string; eventType: string; reference: string | null; payload: unknown }
  | { valid: false; reason: string };

export interface PaymentGateway {
  readonly name: GatewayName;
  createTransferAccount(request: TransferAccountRequest): Promise<TransferAccount>;
  verify(reference: string): Promise<VerifiedPayment>;
  /** Checks the signature on a raw webhook body and pulls out what we need. Never throws. */
  parseWebhook(rawBody: string, headers: Headers): ParsedWebhook;
}

export class PaymentGatewayError extends Error {
  constructor(
    message: string,
    readonly provider: GatewayName,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "PaymentGatewayError";
  }
}
