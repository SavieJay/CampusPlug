import { NextResponse } from "next/server";
import { applyAsRunner } from "@/server/admin/admin";
import { db } from "@/server/db";
import { assertSameOrigin, handler, requireApiUser } from "@/server/http";

/** "I want to deliver on my campus": waits for an admin to approve (D54, D66). */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiUser();
  const result = await applyAsRunner(db, { id: user.id, homeCampusId: user.homeCampusId ?? null });
  return NextResponse.json({ ok: true, ...result });
});
