import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiEarner } from "@/server/http";
import { accountReviewRequestInput, requestAccountReview } from "@/server/payouts/account-names";

/** A supplier asks for their payout account to be approved, e.g. a business account (D72). */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiEarner();
  const result = await requestAccountReview(db, user.id, await readJson(request, accountReviewRequestInput));
  return NextResponse.json({ ok: true, ...result });
});
