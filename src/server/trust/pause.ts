import { z } from "zod";
import type { DbLike } from "@/server/db";
import { AppError } from "@/server/errors";

/**
 * A supplier pausing their whole shop (DECISIONS D64): while paused, none of their products can be
 * ordered from any store and they leave the catalogue; orders already placed carry on as normal. With a
 * date, the shop opens again by itself at the start of that day (Lagos time), via the scheduled jobs.
 */
export const MAX_PAUSE_DAYS = 90;

export const shopPauseInput = z
  .object({
    isPaused: z.boolean(),
    pauseMessage: z.string().trim().max(140, "Keep it under 140 characters").optional(),
    /** YYYY-MM-DD, or empty for "until I switch it back on". */
    reopenOn: z
      .string()
      .trim()
      .regex(/^(\d{4}-\d{2}-\d{2})?$/, "Pick a date")
      .optional(),
  })
  .strict();

/** Midnight in Lagos (UTC+1, no daylight saving) at the start of a YYYY-MM-DD date. */
export function lagosMidnight(date: string): Date {
  return new Date(`${date}T00:00:00+01:00`);
}

export async function setShopPause(db: DbLike, userId: string, raw: z.input<typeof shopPauseInput>, now = new Date()) {
  const input = shopPauseInput.parse(raw);
  let pausedUntil: Date | null = null;
  if (input.isPaused && input.reopenOn) {
    pausedUntil = lagosMidnight(input.reopenOn);
    const field = (m: string) => new AppError("validation_failed", m, 422, { fields: { reopenOn: m } });
    if (Number.isNaN(pausedUntil.getTime()) || pausedUntil.getTime() <= now.getTime()) throw field("Pick a day after today");
    if (pausedUntil.getTime() - now.getTime() > MAX_PAUSE_DAYS * 86_400_000) throw field(`Up to ${MAX_PAUSE_DAYS} days ahead`);
  }
  const { count } = await db.supplierProfile.updateMany({
    where: { userId },
    data: input.isPaused ? { isPaused: true, pauseMessage: input.pauseMessage || null, pausedUntil } : { isPaused: false, pauseMessage: null, pausedUntil: null },
  });
  if (count !== 1) throw new AppError("forbidden", "You don't sell as a supplier", 403);
  return { isPaused: input.isPaused, pausedUntil };
}
