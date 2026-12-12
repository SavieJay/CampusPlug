import { NextResponse } from "next/server";
import { assertSameOrigin, handler, readJson, requireApiEarner } from "@/server/http";
import { bankAccountInput, saveBankAccount } from "@/server/payouts/payouts";
import { bankAccountDeps } from "@/server/services";

/** Saves the account earnings are paid into, after name enquiry and the SMS code. */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiEarner();
  const input = await readJson(request, bankAccountInput);
  const account = await saveBankAccount(bankAccountDeps(), user, input);
  return NextResponse.json({ ok: true, account });
});
