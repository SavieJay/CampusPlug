import { connection, NextResponse } from "next/server";
import { isMockOutboxExposed } from "@/lib/env";
import { normalizeNgPhone } from "@/lib/phone";
import { latestMockMessageTo, mockOutbox } from "@/server/providers/sms/mock";

/**
 * Development/E2E only: read messages captured by the mock SMS provider.
 * Returns 404 whenever a real SMS provider is configured, or in production without ALLOW_MOCK_OUTBOX.
 */
export async function GET(request: Request) {
  await connection(); // never prerender: depends on runtime env and in-memory state
  if (!isMockOutboxExposed()) return NextResponse.json({ ok: false }, { status: 404 });
  const phoneParam = new URL(request.url).searchParams.get("phone");
  if (phoneParam) {
    const phone = normalizeNgPhone(phoneParam);
    const msg = phone ? latestMockMessageTo(phone) : undefined;
    const code = msg?.otpCode ?? msg?.body.match(/\b(\d{6})\b/)?.[1] ?? null;
    return NextResponse.json({ ok: true, message: msg ?? null, code }, { headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ ok: true, messages: mockOutbox().slice(-20).reverse() }, { headers: { "Cache-Control": "no-store" } });
}
