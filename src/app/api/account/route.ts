import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteAccount } from "@/server/auth/accounts";
import { clearSessionCookie } from "@/server/auth/current";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { assertSameOrigin, handler, readJson, requireApiUser } from "@/server/http";

const body = z.object({ confirm: z.string() });

/** NDPA right to erasure. Requires typing DELETE to avoid accidents. */
export const DELETE = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiUser();
  const { confirm } = await readJson(request, body);
  if (confirm.trim().toUpperCase() !== "DELETE") throw new AppError("confirmation_required", "Type DELETE to confirm");
  await deleteAccount(db, user.id);
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
});
