import { NextResponse } from "next/server";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { kycDeps } from "@/server/services";
import { kycInput, submitKyc } from "@/server/trust/kyc";

/** A supplier verifies their identity with a BVN or NIN (D65). */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const result = await submitKyc(kycDeps(), user, await readJson(request, kycInput));
  return NextResponse.json({ ok: true, ...result });
});
