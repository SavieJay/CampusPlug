import { SmsSendError, type SmsMessage, type SmsProvider, type SmsResult } from "./types";

export interface AfricasTalkingConfig {
  username: string;
  apiKey: string;
  senderId?: string;
  sandbox?: boolean;
  fetchImpl?: typeof fetch;
}

interface AtResponse {
  SMSMessageData?: {
    Message?: string;
    Recipients?: { statusCode: number; number: string; status: string; messageId: string }[];
  };
}

/**
 * Africa's Talking messaging API: POST /version1/messaging (form-encoded, apiKey header).
 * Status codes 100–102 mean the message was accepted (Processed / Sent / Queued).
 */
export class AfricasTalkingSmsProvider implements SmsProvider {
  readonly name = "africastalking";
  readonly supportsWhatsApp = false;

  constructor(private readonly config: AfricasTalkingConfig) {}

  async send(message: SmsMessage): Promise<SmsResult> {
    if (message.channel === "whatsapp") {
      throw new SmsSendError("Africa's Talking provider does not send WhatsApp messages", this.name, false);
    }
    const host = this.config.sandbox ? "https://api.sandbox.africastalking.com" : "https://api.africastalking.com";
    const body = new URLSearchParams({ username: this.config.username, to: message.to, message: message.body });
    if (this.config.senderId) body.set("from", this.config.senderId);

    const doFetch = this.config.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await doFetch(`${host}/version1/messaging`, {
        method: "POST",
        headers: {
          apiKey: this.config.apiKey,
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      throw new SmsSendError(`Africa's Talking request failed: ${(err as Error).message}`, this.name, true);
    }
    const data = (await res.json().catch(() => null)) as AtResponse | null;
    const recipient = data?.SMSMessageData?.Recipients?.[0];
    if (!res.ok || !recipient || recipient.statusCode < 100 || recipient.statusCode > 102) {
      const reason = recipient?.status ?? data?.SMSMessageData?.Message ?? `HTTP ${res.status}`;
      throw new SmsSendError(`Africa's Talking rejected the message: ${reason}`, this.name, res.status >= 500);
    }
    return { provider: this.name, providerMessageId: recipient.messageId ?? null };
  }
}
