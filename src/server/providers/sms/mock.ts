import type { SmsMessage, SmsProvider, SmsResult } from "./types";

export interface OutboxEntry extends SmsMessage {
  id: string;
  sentAt: Date;
}

const MAX_ENTRIES = 200;
const globalOutbox = globalThis as unknown as { __campusplugOutbox?: OutboxEntry[] };

/** In-memory outbox shared by the whole server process (survives dev hot reloads). */
export function mockOutbox(): OutboxEntry[] {
  globalOutbox.__campusplugOutbox ??= [];
  return globalOutbox.__campusplugOutbox;
}

export function clearMockOutbox() {
  mockOutbox().length = 0;
}

export function latestMockMessageTo(phone: string): OutboxEntry | undefined {
  const box = mockOutbox();
  for (let i = box.length - 1; i >= 0; i--) if (box[i].to === phone) return box[i];
  return undefined;
}

/** Records messages instead of sending them. Logs to the console in development so you can read OTPs. */
export class MockSmsProvider implements SmsProvider {
  readonly name = "mock";
  readonly supportsWhatsApp = true;

  constructor(private readonly log: boolean = process.env.NODE_ENV === "development") {}

  async send(message: SmsMessage): Promise<SmsResult> {
    const entry: OutboxEntry = { ...message, id: `mock_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, sentAt: new Date() };
    const box = mockOutbox();
    box.push(entry);
    if (box.length > MAX_ENTRIES) box.splice(0, box.length - MAX_ENTRIES);
    if (this.log) console.info(`[mock ${message.channel}] to ${message.to}: ${message.body}`);
    return { provider: this.name, providerMessageId: entry.id };
  }
}
