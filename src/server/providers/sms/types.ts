import type { NgPhone } from "@/lib/phone";

export type SmsChannel = "sms" | "whatsapp";

export interface SmsMessage {
  to: NgPhone;
  body: string;
  channel: SmsChannel;
  /** Transactional messages (OTPs, order updates) go over the DND-exempt route where the provider has one. */
  transactional: boolean;
  /** Set for OTP messages. Some channels (Termii WhatsApp OTP) take the bare code instead of a full text. */
  otpCode?: string;
}

export interface SmsResult {
  provider: string;
  providerMessageId: string | null;
}

export interface SmsProvider {
  readonly name: string;
  readonly supportsWhatsApp: boolean;
  send(message: SmsMessage): Promise<SmsResult>;
}

export class SmsSendError extends Error {
  constructor(
    message: string,
    readonly provider: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "SmsSendError";
  }
}
