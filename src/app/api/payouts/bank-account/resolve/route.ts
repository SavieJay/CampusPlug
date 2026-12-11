import { NextResponse } from "next/server";
import { assertSameOrigin, handler, readJson, requireApiEarner } from "@/server/http";
import { bankAccountInput, resolveBankAccount } from "@/server/payouts/payouts";
import { payoutDeps } from "@/server/services";

/** Name enquiry: whose account is this? Shown before the user confirms it. */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  await requireApiEarner();
  const input = await readJson(request, bankAccountInput);
  const resolved = await resolveBankAccount(payoutDeps(), input);
  return NextResponse.json({ ok: true, bankName: resolved.bank.name, accountNumber: resolved.accountNumber, accountName: resolved.accountName });
});
