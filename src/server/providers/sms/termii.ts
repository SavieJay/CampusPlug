import { toIntlDigits } from "@/lib/phone";
import { SmsSendError, type SmsMessage, type SmsProvider, type SmsResult } from "./types";

export interface TermiiConfig {
  apiKey: string;
  senderId: string;
  /** Termii shows each account its own base URL on the dashboard. */
  baseUrl: string;
  fetchImpl?: typeof fetch;
}

/**
 * Termii messaging API: POST {base}/api/sms/send
 * - SMS goes over the "dnd" route for transactional messages (delivered even to DND-registered numbers).
 * - WhatsApp OTP uses the "whatsapp_otp" channel, which Termii must enable on the account.
 */
export class TermiiSmsProvider implements SmsProvider {
  readonly name = "termii";
  readonly supportsWhatsApp = true;

  constructor(private readonly config: TermiiConfig) {}

  async send(message: SmsMessage): Promise<SmsResult> {
    const channel = message.channel === "whatsapp" ? "whatsapp_otp" : message.transactional ? "dnd" : "generic";
    const doFetch = this.config.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await doFetch(`${this.config.baseUrl.replace(/\/$/, "")}/api/sms/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          api_key: this.config.apiKey,
          to: toIntlDigits(message.to),
          from: this.config.senderId,
          // Termii's WhatsApp OTP channel expects only the code; its template wraps it.
          sms: channel === "whatsapp_otp" && message.otpCode ? message.otpCode : message.body,
          type: "plain",
          channel,
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      throw new SmsSendError(`Termii request failed: ${(err as Error).message}`, this.name, true);
    }
    const data = (await res.json().catch(() => null)) as { message_id?: string; message?: string } | null;
    if (!res.ok || !data?.message_id) {
      throw new SmsSendError(`Termii rejected the message (${res.status}): ${data?.message ?? "no details"}`, this.name, res.status >= 500);
    }
    return { provider: this.name, providerMessageId: String(data.message_id) };
  }
}
