import { z } from "zod";
import { formatNaira } from "@/lib/money";
import type { Db, DbLike } from "@/server/db";
import { AppError } from "@/server/errors";
import { userBalanceKobo } from "@/server/ledger/balances";
import { credit, debit, platformAccount, postLedger, userAccount } from "@/server/ledger/post";
import { paymentReference } from "@/server/payments/flow";
import { lockUserFunds } from "@/server/payouts/payouts";
import type { GatewayName } from "@/server/providers/payments";

/**
 * Suppliers buy a boost for one live product, by bank transfer or from their available earnings
 * (DECISIONS D22, D48, D58). A transfer boost starts when the payment is confirmed; a balance boost
 * starts at once. Either way, a boost bought while another runs starts when that one ends.
 */

export const buyBoostSchema = z
  .object({
    planId: z.string().min(1, "Choose a boost").max(40),
    payFrom: z.enum(["transfer", "balance"]).default("transfer"),
  })
  .strict();

async function boostablePlan(db: DbLike, supplierId: string, productId: string, planId: string) {
  const product = await db.product.findFirst({ where: { id: productId, supplierId, status: { not: "REMOVED" } }, select: { id: true, status: true, title: true } });
  if (!product) throw new AppError("not_found", "Product not found", 404);
  if (product.status !== "ACTIVE") throw new AppError("not_live", "Publish the product before boosting it: only live products show in the catalogue.", 409);
  const plan = await db.boostPlan.findFirst({ where: { id: planId, isActive: true }, select: { id: true, name: true, durationHours: true, priceKobo: true } });
  if (!plan) throw new AppError("validation_failed", "Choose one of the boosts", 422, { fields: { planId: "Choose one of the boosts" } });
  return { product, plan };
}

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
  const { product, plan } = await boostablePlan(db, supplier.id, productId, planId);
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

/**
 * Pays for a boost out of the supplier's available earnings (D58): the balance is checked under the
 * same per-user lock as withdrawals, so the two can't spend the same naira. Starts at once, or when the
 * product's running boost ends.
 */
export async function buyBoostFromBalance(
  db: Db,
  supplier: { id: string; userId: string },
  productId: string,
  raw: z.input<typeof buyBoostSchema>,
  now = new Date(),
) {
  const { planId } = buyBoostSchema.parse(raw);
  const { product, plan } = await boostablePlan(db, supplier.id, productId, planId);
  return db.$transaction(async (tx) => {
    await lockUserFunds(tx, supplier.userId);
    const available = await userBalanceKobo(tx, supplier.userId, "SUPPLIER_BALANCE");
    if (available < plan.priceKobo) {
      const message = `Your available earnings (${formatNaira(Math.max(0, available))}) don't cover this boost. Pay by transfer instead.`;
      throw new AppError("insufficient_balance", message, 409, { fields: { planId: message } });
    }
    const running = await tx.productBoost.findFirst({
      where: { productId: product.id, status: "ACTIVE", endsAt: { gt: now } },
      orderBy: { endsAt: "desc" },
      select: { endsAt: true },
    });
    const startsAt = running?.endsAt ?? now;
    const boost = await tx.productBoost.create({
      data: {
        productId: product.id,
        supplierId: supplier.id,
        planId: plan.id,
        priceKobo: plan.priceKobo,
        durationHours: plan.durationHours,
        paidFromBalance: true,
        status: "ACTIVE",
        startsAt,
        endsAt: new Date(startsAt.getTime() + plan.durationHours * 3_600_000),
      },
      select: { id: true, startsAt: true, endsAt: true },
    });
    await postLedger(tx, {
      type: "BOOST_PURCHASED",
      idempotencyKey: `boost:${boost.id}`,
      description: `Boost for ${product.title} from earnings`.slice(0, 200),
      boostId: boost.id,
      lines: [debit(userAccount("SUPPLIER_BALANCE", supplier.userId), plan.priceKobo), credit(platformAccount("PLATFORM_REVENUE"), plan.priceKobo)],
    });
    return boost;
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
