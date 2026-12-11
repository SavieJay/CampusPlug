import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import type { Db, DbLike } from "@/server/db";
import { AppError } from "@/server/errors";

/**
 * Ratings (DECISIONS D61). After an order completes, the buyer rates it once from the tracking page,
 * within `RATING_WINDOW_DAYS`. Buyers only ever see the store, so one rating counts for both the store
 * (reseller) and the supplier who filled it; if a runner delivered it, the buyer can rate the runner too.
 * Totals are kept on the profiles (`ratingSum`, `ratingCount`) in the same transaction.
 */
export const RATING_WINDOW_DAYS = 30;

export const ratingInput = z
  .object({
    stars: z.number().int().min(1, "Choose 1 to 5 stars").max(5, "Choose 1 to 5 stars"),
    comment: z.string().trim().max(300, "Keep it under 300 characters").optional(),
    runnerStars: z.number().int().min(1).max(5).optional(),
  })
  .strict();

/** What the tracking page needs: can the buyer rate, and what did they say if they did. */
export async function ratingState(db: DbLike, order: { id: string; status: string; completedAt: Date | null; runnerId: string | null }, now = new Date()) {
  const ratings = await db.rating.findMany({ where: { orderId: order.id }, select: { targetType: true, stars: true, comment: true } });
  const mine = ratings.find((r) => r.targetType === "RESELLER") ?? null;
  const runner = ratings.find((r) => r.targetType === "RUNNER") ?? null;
  const open = order.status === "COMPLETED" && !!order.completedAt && now.getTime() - order.completedAt.getTime() <= RATING_WINDOW_DAYS * 86_400_000;
  return { canRate: open && !mine, rated: mine ? { stars: mine.stars, comment: mine.comment, runnerStars: runner?.stars ?? null } : null, hasRunner: !!order.runnerId };
}

export async function rateOrder(db: Db, token: string, raw: z.input<typeof ratingInput>, now = new Date()) {
  const input = ratingInput.parse(raw);
  const order = await db.order.findUnique({
    where: { trackingToken: token },
    select: {
      id: true,
      status: true,
      completedAt: true,
      supplier: { select: { id: true, userId: true } },
      reseller: { select: { id: true, userId: true } },
      runner: { select: { id: true, userId: true } },
    },
  });
  if (!order) throw new AppError("not_found", "Order not found", 404);
  if (order.status !== "COMPLETED" || !order.completedAt) throw new AppError("conflict", "You can rate an order once it's complete.", 409);
  if (now.getTime() - order.completedAt.getTime() > RATING_WINDOW_DAYS * 86_400_000) {
    throw new AppError("rating_window_closed", `Orders can be rated for ${RATING_WINDOW_DAYS} days after they complete.`, 409);
  }
  const comment = input.comment || null;
  try {
    await db.$transaction(async (tx) => {
      await tx.rating.create({ data: { orderId: order.id, targetType: "RESELLER", targetUserId: order.reseller.userId, stars: input.stars, comment } });
      await tx.rating.create({ data: { orderId: order.id, targetType: "SUPPLIER", targetUserId: order.supplier.userId, stars: input.stars, comment } });
      await tx.resellerProfile.update({ where: { id: order.reseller.id }, data: { ratingSum: { increment: input.stars }, ratingCount: { increment: 1 } } });
      await tx.supplierProfile.update({ where: { id: order.supplier.id }, data: { ratingSum: { increment: input.stars }, ratingCount: { increment: 1 } } });
      if (order.runner && input.runnerStars) {
        await tx.rating.create({ data: { orderId: order.id, targetType: "RUNNER", targetUserId: order.runner.userId, stars: input.runnerStars, comment: null } });
        await tx.runnerProfile.update({ where: { id: order.runner.id }, data: { ratingSum: { increment: input.runnerStars }, ratingCount: { increment: 1 } } });
      }
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new AppError("already_rated", "You've already rated this order. Thank you!", 409);
    throw err;
  }
}

/** The latest comments a supplier or reseller received (their dashboards). */
export async function recentRatings(db: DbLike, userId: string, targetType: "SUPPLIER" | "RESELLER" | "RUNNER", take = 5) {
  return db.rating.findMany({
    where: { targetUserId: userId, targetType },
    orderBy: { createdAt: "desc" },
    take,
    select: { stars: true, comment: true, createdAt: true, order: { select: { code: true } } },
  });
}
