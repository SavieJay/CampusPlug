import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { addStoreItem, resellerStoreForUser, type AddStoreItemInput } from "@/server/storefront/store";

/** Adds a catalogue product to the reseller's store with their profit (or updates the profit if it's there). */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiArea("reseller");
  const { store } = await resellerStoreForUser(db, user.id);
  const input = await readJson(request, z.record(z.string(), z.unknown()));
  const item = await addStoreItem(db, store.id, input as AddStoreItemInput);
  return NextResponse.json({ ok: true, item }, { status: 201 });
});
