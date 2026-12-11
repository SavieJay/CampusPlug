import { z } from "zod";
import type { Db, DbLike } from "@/server/db";
import { AppError } from "@/server/errors";
import { paymentReference } from "@/server/payments/flow";
import type { GatewayName } from "@/server/providers/payments";

/**
 * Suppliers buy a boost for one live product by bank transfer (DECISIONS D22, D48). The boost starts
 * when the payment is confirmed (or when the product's current boost ends). Paying from the supplier's
 * balance comes with payouts in Milestone 5.
 */

export const buyBoostSchema = z.object({ planId: z.string().min(1, "Choose a boost").max(40) }).strict();

export async function boostPlans(db: DbLike) {
  return db.boostPlan.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { durationHours: "asc" }],
    select: { id: true, name: true, durationHours: true, priceKobo: true },
  });
}

/** Creates a boost waiting for payment, with its payment row. The caller then starts the transfer. */
export async function createBoostPurchase(
  db: Db,
  deps: { gatewayName: GatewayName; now?: () => Date },
  supplier: { id: string; phone: string },
  productId: string,
  raw: z.input<typeof buyBoostSchema>,
) {
  const { planId } = buyBoostSchema.parse(raw);
  const now = deps.now?.() ?? new Date();
  const product = await db.product.findFirst({ where: { id: productId, supplierId: supplier.id, status: { not: "REMOVED" } }, select: { id: true, status: true, title: true } });
  if (!product) throw new AppError("not_found", "Product not found", 404);
  if (product.status !== "ACTIVE") throw new AppError("not_live", "Publish the product before boosting it: only live products show in the catalogue.", 409);
  const plan = await db.boostPlan.findFirst({ where: { id: planId, isActive: true }, select: { id: true, name: true, durationHours: true, priceKobo: true } });
  if (!plan) throw new AppError("validation_failed", "Choose one of the boosts", 422, { fields: { planId: "Choose one of the boosts" } });
  const config = await db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { paymentTimeoutMinutes: true } });

  return db.$transaction(async (tx) => {
    const payment = await tx.payment.create({
      data: {
        provider: deps.gatewayName,
        purpose: "BOOST",
        method: "BANK_TRANSFER",
        reference: paymentReference("boost"),
        amountKobo: plan.priceKobo,
        buyerPhone: supplier.phone,
        expiresAt: new Date(now.getTime() + config.paymentTimeoutMinutes * 60_000),
      },
      select: { id: true },
    });
    const boost = await tx.productBoost.create({
      data: { productId: product.id, supplierId: supplier.id, planId: plan.id, priceKobo: plan.priceKobo, durationHours: plan.durationHours, paymentId: payment.id },
      select: { id: true },
    });
    return { boostId: boost.id, paymentId: payment.id, description: `CampusPlug boost: ${plan.name} for ${product.title}`.slice(0, 100) };
  });
}

/** A supplier's own boost, with how to pay for it. Another supplier's id is a 404 (D30). */
export async function boostForSupplier(db: DbLike, supplierId: string, boostId: string) {
  return db.productBoost.findFirst({
    where: { id: boostId, supplierId },
    select: {
      id: true,
      status: true,
      priceKobo: true,
      durationHours: true,
      startsAt: true,
      endsAt: true,
      plan: { select: { name: true } },
      product: { select: { id: true, title: true } },
      payment: {
        select: {
          id: true,
          reference: true,
          provider: true,
          status: true,
          amountKobo: true,
          amountReceivedKobo: true,
          refundDueKobo: true,
          issue: true,
          transferAccountNumber: true,
          transferBankName: true,
          transferAccountName: true,
          expiresAt: true,
        },
      },
    },
  });
}

/** Boosts on a product, newest first, for the supplier's product page. */
export async function productBoosts(db: DbLike, supplierId: string, productId: string) {
  return db.productBoost.findMany({
    where: { productId, supplierId, status: { in: ["ACTIVE", "PENDING_PAYMENT"] } },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { id: true, status: true, startsAt: true, endsAt: true, plan: { select: { name: true } }, payment: { select: { expiresAt: true, status: true } } },
  });
}

/** Marks boosts whose time is up as EXPIRED (the catalogue already ignores them by `endsAt`). */
export async function expireBoosts(db: DbLike, now = new Date()) {
  const { count } = await db.productBoost.updateMany({ where: { status: "ACTIVE", endsAt: { lte: now } }, data: { status: "EXPIRED" } });
  return count;
}
