import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { resellerStoreForUser, updateStoreSettings, type StoreSettingsInput } from "@/server/storefront/store";

/** Store name, tagline, campus and pause. */
export const PATCH = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiArea("reseller");
  const { store } = await resellerStoreForUser(db, user.id);
  // Validated field by field by updateStoreSettings, so errors come back per field.
  const input = await readJson(request, z.record(z.string(), z.unknown()));
  const updated = await updateStoreSettings(db, store.id, input as StoreSettingsInput);
  return NextResponse.json({ ok: true, store: updated });
});
