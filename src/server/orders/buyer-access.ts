import type { DbLike } from "@/server/db";
import { AppError } from "@/server/errors";
import { TRACKING_TOKEN } from "./tracking";

/** The order behind a tracking link (D44), or 404. The link is the buyer's key. */
export async function orderForToken(db: DbLike, token: string) {
  const order = TRACKING_TOKEN.test(token) ? await db.order.findUnique({ where: { trackingToken: token }, select: { id: true, buyerPhone: true } }) : null;
  if (!order) throw new AppError("not_found", "Order not found", 404);
  return order;
}
