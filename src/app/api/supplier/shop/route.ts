import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { setShopPause, shopPauseInput } from "@/server/trust/pause";

/** Pause or reopen the supplier's whole shop (D64). */
export const PATCH = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const result = await setShopPause(db, user.id, await readJson(request, shopPauseInput));
  return NextResponse.json({ ok: true, isPaused: result.isPaused, pausedUntil: result.pausedUntil?.toISOString() ?? null });
});
