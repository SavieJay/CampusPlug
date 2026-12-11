import { NextResponse } from "next/server";
import { handler, requireApiEarner } from "@/server/http";
import { payoutBanks } from "@/server/payouts/payouts";
import { payoutDeps } from "@/server/services";

/** The banks payouts can go to (the provider's list, cached for a day). */
export const GET = handler(async () => {
  await requireApiEarner();
  const banks = await payoutBanks(payoutDeps().gateway);
  return NextResponse.json({ ok: true, banks });
});
