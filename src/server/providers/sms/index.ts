import { env, type Env } from "@/lib/env";
import { AfricasTalkingSmsProvider } from "./africastalking";
import { MockSmsProvider } from "./mock";
import { TermiiSmsProvider } from "./termii";
import type { SmsProvider } from "./types";

export type { SmsChannel, SmsMessage, SmsProvider, SmsResult } from "./types";
export { SmsSendError } from "./types";

export function createSmsProvider(e: Env = env()): SmsProvider {
  switch (e.SMS_PROVIDER) {
    case "termii":
      return new TermiiSmsProvider({ apiKey: e.TERMII_API_KEY!, senderId: e.TERMII_SENDER_ID!, baseUrl: e.TERMII_BASE_URL });
    case "africastalking":
      return new AfricasTalkingSmsProvider({
        username: e.AT_USERNAME!,
        apiKey: e.AT_API_KEY!,
        senderId: e.AT_SENDER_ID,
        sandbox: e.AT_SANDBOX,
      });
    case "mock":
      return new MockSmsProvider();
  }
}

let cached: SmsProvider | undefined;
export function smsProvider(): SmsProvider {
  cached ??= createSmsProvider();
  return cached;
}
