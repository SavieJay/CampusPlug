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

// ───────────── Payouts: money out of the provider that collected it (D23, D56) ─────────────

export type Bank = { code: string; name: string };

export interface PayoutTransferRequest {
  /** Our payout reference: lowercase letters and digits (Paystack's rule for transfer references). */
  reference: string;
  amountKobo: Kobo;
  bankCode: string;
  accountNumber: string;
  /** As returned by the name enquiry. */
  accountName: string;
  /** Shown on the receiver's statement. */
  narration: string;
  /** Provider's saved recipient for this account, when it uses one (Paystack). */
  recipientCode?: string | null;
}

/** "not_found": the provider has no transfer with this reference (it was never created). */
export type PayoutTransferStatus = "pending" | "succeeded" | "failed" | "reversed" | "not_found";

export interface PayoutTransferResult {
  status: PayoutTransferStatus;
  providerTransferCode: string | null;
  /** A recipient the provider created for this account, to reuse next time. */
  recipientCode?: string | null;
  failureReason?: string | null;
}

export interface PaymentGateway {
  readonly name: GatewayName;
  createTransferAccount(request: TransferAccountRequest): Promise<TransferAccount>;
  verify(reference: string): Promise<VerifiedPayment>;
  /** Checks the signature on a raw webhook body and pulls out what we need. Never throws. */
  parseWebhook(rawBody: string, headers: Headers): ParsedWebhook;

  /** Nigerian banks the provider can pay out to. */
  listBanks(): Promise<Bank[]>;
  /** Name enquiry: the account holder's name, or null if there's no such account. */
  resolveAccount(bankCode: string, accountNumber: string): Promise<{ accountName: string } | null>;
  /** Starts a transfer. Safe to repeat with the same reference: providers refuse a duplicate. */
  sendTransfer(request: PayoutTransferRequest): Promise<PayoutTransferResult>;
  /** Asks the provider how a transfer went. */
  verifyTransfer(reference: string): Promise<PayoutTransferResult>;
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
