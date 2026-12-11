import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { resellerForUser, updateStoreSettings } from "@/server/reseller/store";

/** Store name, tagline and link. */
export const PATCH = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiArea("reseller");
  const ctx = await resellerForUser(db, user.id);
  // Shape is validated by updateStoreSettings (per-field errors).
  const body = await readJson(request, z.record(z.string(), z.unknown()), 4_000);
  const store = await updateStoreSettings(db, ctx, body as Parameters<typeof updateStoreSettings>[2]);
  return NextResponse.json({ ok: true, store });
});
