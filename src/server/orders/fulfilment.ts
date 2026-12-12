import { z } from "zod";
import { hmac, safeEqualHex } from "@/lib/crypto";
import { canAssignRunner, MAX_DELIVERY_CODE_ATTEMPTS, nextStatus, type FlowStatus, type OrderAction } from "@/lib/order-flow";
import { ORDER_STATUS_LABEL } from "@/lib/order-quote";
import { splitAfterRefund } from "@/lib/refund-split";
import type { Db, DbTx } from "@/server/db";
import { AppError } from "@/server/errors";
import { credit, debit, platformAccount, postLedger, userAccount } from "@/server/ledger/post";
import { recordRefundOwed } from "@/server/refunds/refunds";

/**
 * Moving an order from "paid" (or placed, for pay on delivery) to completed or refunded (PLAN §5,
 * DECISIONS D51–D53). Every change locks the order row, re-checks the state machine in
 * `src/lib/order-flow.ts`, writes an `OrderEvent`, and posts its money in the same transaction.
 */

export type FulfilmentDeps = { db: Db; secret: string; now?: () => Date };

export type Actor =
  | { kind: "supplier"; supplierId: string; userId: string }
  | { kind: "runner"; runnerId: string; userId: string }
  | { kind: "buyer"; token: string }
  | { kind: "admin"; userId: string }
  | { kind: "system" };

export type Transition = {
  orderId: string;
  action: OrderAction;
  from: FlowStatus;
  to: FlowStatus;
  /** Set when the order was accepted: the code to text the buyer. */
  deliveryCode?: string;
  refundedKobo?: number;
};

export const CANCEL_TEXT: Record<string, string> = {
  supplier_declined: "The seller couldn't take this order",
  accept_timeout: "The seller didn't confirm the order in time",
  supplier_cancelled: "The seller couldn't complete this order",
  dispute_refunded: "Refunded after CampusPlug reviewed the problem you reported",
};

// ───────────────────────────── Delivery code (D52) ─────────────────────────────

/**
 * The 6-digit code the buyer reads out at handover. Derived from the order id with the app secret, so the
 * tracking page can show it again without storing it; only its HMAC is kept on the order.
 */
export function deliveryCodeFor(secret: string, orderId: string): string {
  const n = BigInt(`0x${hmac(secret, "delivery-code", orderId).slice(0, 15)}`) % 1_000_000n;
  return n.toString().padStart(6, "0");
}

export function deliveryCodeHash(secret: string, orderId: string, code: string): string {
  return hmac(secret, "delivery-code-hash", `${orderId}:${code}`);
}

/** The code to show the buyer, or null if none was issued (or the secret changed since). */
export function currentDeliveryCode(secret: string, order: { id: string; deliveryCodeHash: string | null }): string | null {
  if (!order.deliveryCodeHash) return null;
  const code = deliveryCodeFor(secret, order.id);
  return safeEqualHex(deliveryCodeHash(secret, order.id, code), order.deliveryCodeHash) ? code : null;
}

// ───────────────────────────── Transitions ─────────────────────────────

const ORDER_FOR_FLOW = {
  id: true,
  code: true,
  status: true,
  deliveryMethod: true,
  paymentMethod: true,
  supplierId: true,
  runnerId: true,
  trackingToken: true,
  campusId: true,
  deliveryCodeHash: true,
  deliveryCodeAttempts: true,
  totalKobo: true,
  itemsMarginKobo: true,
  platformFeeKobo: true,
  supplierEarningsKobo: true,
  resellerEarningsKobo: true,
  refundedKobo: true,
  paymentId: true,
  deliveredAt: true,
  resellerId: true,
  buyerPhone: true,
} as const;

export const actionInput = z
  .object({
    action: z.enum(["accept", "decline", "pack", "dispatch", "cancel", "deliver_with_code", "mark_delivered"]),
    reason: z.string().trim().max(200).optional(),
    trackingNote: z.string().trim().max(200).optional(),
    code: z.string().trim().max(10).optional(),
  })
  .strict();
export type ActionInput = z.input<typeof actionInput>;

export type FlowOrder = NonNullable<Awaited<ReturnType<typeof lockOrder>>>;

/**
 * Locks the order row and reads what the state machine and settlement need. One query at a time: a
 * transaction has one connection, and Prisma would otherwise load the relations side by side on it.
 */
export async function lockOrder(tx: DbTx, orderId: string) {
  await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
  const order = await tx.order.findUnique({ where: { id: orderId }, select: ORDER_FOR_FLOW });
  if (!order) return null;
  const supplier = await tx.supplierProfile.findUniqueOrThrow({ where: { id: order.supplierId }, select: { userId: true } });
  const reseller = await tx.resellerProfile.findUniqueOrThrow({ where: { id: order.resellerId }, select: { userId: true } });
  const items = await tx.orderItem.findMany({ where: { orderId }, select: { variantId: true, quantity: true } });
  return { ...order, supplier, reseller, items };
}

function owns(order: FlowOrder, actor: Actor): boolean {
  switch (actor.kind) {
    case "supplier":
      return order.supplierId === actor.supplierId;
    case "runner":
      return order.runnerId === actor.runnerId;
    case "buyer":
      return order.trackingToken === actor.token;
    case "admin":
    case "system":
      return true;
  }
}

export function actorFields(actor: Actor) {
  if (actor.kind === "supplier" || actor.kind === "runner") return { actorType: "USER" as const, actorUserId: actor.userId };
  if (actor.kind === "admin") return { actorType: "ADMIN" as const, actorUserId: actor.userId };
  return { actorType: actor.kind === "buyer" ? ("BUYER" as const) : ("SYSTEM" as const), actorUserId: null };
}

/**
 * Applies one action to an order. Throws 404 when the actor has no business with the order and 409 when
 * the order has moved on (someone else got there first). A wrong delivery code is counted and refused.
 */
export async function transitionOrder(deps: FulfilmentDeps, orderId: string, action: OrderAction, actor: Actor, input: Omit<ActionInput, "action"> = {}): Promise<Transition> {
  const { db, secret } = deps;
  const now = deps.now?.() ?? new Date();
  const config = await db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { autoCompleteHours: true } });

  const result = await db.$transaction(async (tx): Promise<Transition | { wrongCode: number; locked: boolean }> => {
    const order = await lockOrder(tx, orderId);
    if (!order || !owns(order, actor)) throw new AppError("not_found", "Order not found", 404);
    const from = order.status as FlowStatus;
    const to = nextStatus(from, action, actor.kind, { deliveryMethod: order.deliveryMethod, paymentMethod: order.paymentMethod });
    if (!to) throw new AppError("conflict", `This order is now "${ORDER_STATUS_LABEL[order.status]}", so that can't be done.`, 409);

    const data: Record<string, unknown> = { status: to };
    let note: string | null = null;
    const transition: Transition = { orderId, action, from, to };

    switch (action) {
      case "accept": {
        const code = deliveryCodeFor(secret, order.id);
        data.acceptedAt = now;
        data.deliveryCodeHash = deliveryCodeHash(secret, order.id, code);
        data.deliveryCodeAttempts = 0;
        transition.deliveryCode = code;
        break;
      }
      case "decline":
      case "accept_timeout":
      case "cancel": {
        const reason = action === "decline" ? "supplier_declined" : action === "cancel" ? "supplier_cancelled" : "accept_timeout";
        data.cancelledAt = now;
        data.cancelReason = reason;
        note = input.reason ? `${CANCEL_TEXT[reason]}: ${input.reason}` : CANCEL_TEXT[reason]!;
        await restoreStock(tx, order.items);
        if (to === "REFUNDED") {
          transition.refundedKobo = await refundInTx(tx, order);
          data.refundedKobo = order.totalKobo;
        }
        break;
      }
      case "dispatch": {
        if (order.deliveryMethod === "SUPPLIER_ARRANGED") {
          if (!input.trackingNote || input.trackingNote.length < 3) {
            throw new AppError("validation_failed", "Say how it was sent, e.g. the courier and tracking number", 422, {
              fields: { trackingNote: "Say how it was sent, e.g. the courier and tracking number" },
            });
          }
          data.trackingNote = input.trackingNote;
          note = input.trackingNote;
        }
        break;
      }
      case "deliver_with_code": {
        if (!order.deliveryCodeHash) throw new AppError("conflict", "This order has no delivery code.", 409);
        if (order.deliveryCodeAttempts >= MAX_DELIVERY_CODE_ATTEMPTS) {
          throw new AppError("code_locked", "Too many wrong codes. Mark it delivered instead, and the buyer confirms.", 409, { fields: { code: "Too many wrong codes" } });
        }
        const entered = (input.code ?? "").replace(/\D/g, "");
        const right = entered.length === 6 && safeEqualHex(deliveryCodeHash(secret, order.id, entered), order.deliveryCodeHash);
        if (!right) {
          const attempts = order.deliveryCodeAttempts + 1;
          await tx.order.update({ where: { id: order.id }, data: { deliveryCodeAttempts: attempts } });
          return { wrongCode: MAX_DELIVERY_CODE_ATTEMPTS - attempts, locked: attempts >= MAX_DELIVERY_CODE_ATTEMPTS };
        }
        data.deliveredAt = now;
        data.buyerConfirmedAt = now;
        data.completedAt = now;
        // Two steps in the history: handed over, and confirmed by the code.
        await tx.orderEvent.create({
          data: { orderId, fromStatus: from, toStatus: "DELIVERED", ...actorFields(actor), note: "Handed over with the buyer's delivery code" },
        });
        await settleInTx(tx, order);
        break;
      }
      case "mark_delivered":
        data.deliveredAt = now;
        data.autoCompleteAt = new Date(now.getTime() + config.autoCompleteHours * 3_600_000);
        note = `Waiting for the buyer to confirm (completes by itself after ${config.autoCompleteHours} hours)`;
        break;
      case "buyer_confirm":
      case "auto_complete":
        data.deliveredAt = order.deliveredAt ?? now;
        data.completedAt = now;
        if (action === "buyer_confirm") data.buyerConfirmedAt = now;
        note = action === "auto_complete" ? "Completed automatically: the buyer didn't report a problem" : "The buyer confirmed they got it";
        await settleInTx(tx, order);
        break;
      case "pack":
        break;
      default:
        // Disputes have their own entry points (src/server/trust/disputes.ts), with the inputs they need.
        throw new AppError("conflict", "That can't be done here.", 409);
    }

    // Guarded on the status we read, as a second line behind the row lock.
    const { count } = await tx.order.updateMany({ where: { id: order.id, status: order.status }, data });
    if (count !== 1) throw new AppError("conflict", "This order just changed. Refresh and try again.", 409);
    await tx.orderEvent.create({
      data: { orderId, fromStatus: action === "deliver_with_code" ? "DELIVERED" : from, toStatus: to, ...actorFields(actor), note },
    });
    return transition;
  });

  if ("wrongCode" in result) {
    const message = result.locked ? "Too many wrong codes. Mark it delivered instead, and the buyer confirms." : `That code isn't right. ${result.wrongCode} ${result.wrongCode === 1 ? "try" : "tries"} left.`;
    throw new AppError("wrong_code", message, 422, { fields: { code: message } });
  }
  return result;
}

async function restoreStock(tx: DbTx, items: { variantId: string; quantity: number }[]) {
  for (const item of items) await tx.productVariant.update({ where: { id: item.variantId }, data: { stock: { increment: item.quantity } } });
}

/** Paid order not filled: the money held in escrow is owed back to the buyer (sent with M6's refunds). */
async function refundInTx(tx: DbTx, order: FlowOrder): Promise<number> {
  const amount = order.totalKobo - order.refundedKobo;
  if (amount <= 0) return 0;
  await postLedger(tx, {
    type: "REFUND",
    idempotencyKey: `order-refund:${order.id}`,
    description: `Order ${order.code} not filled: refund owed`,
    orderId: order.id,
    paymentId: order.paymentId,
    lines: [debit(platformAccount("ESCROW"), amount), credit(platformAccount("REFUNDS"), amount)],
  });
  await recordRefundOwed(tx, { orderId: order.id, paymentId: order.paymentId, buyerPhone: order.buyerPhone, amountKobo: amount, reason: "order_not_filled" });
  return amount;
}

/**
 * Completion moves the money (PLAN §3). Paid online: escrow is split between supplier, reseller and
 * platform. Pay on delivery: the supplier already has the cash, so the reseller's margin comes out of the
 * supplier's balance (which may go negative, D21).
 *
 * After a dispute, part or all of the order can go back to the buyer (`refundKobo`, D59): it's taken from
 * the supplier's share first (`splitAfterRefund`) and recorded as owed in REFUNDS. For pay on delivery the
 * supplier holds the cash, so their balance gives up the refund as well as the margin.
 */
export async function settleInTx(tx: DbTx, order: FlowOrder, refundKobo = 0) {
  const supplier = userAccount("SUPPLIER_BALANCE", order.supplier.userId);
  const reseller = userAccount("RESELLER_BALANCE", order.reseller.userId);
  const shares = splitAfterRefund(order, refundKobo);
  const type = refundKobo === 0 ? null : refundKobo === order.totalKobo ? ("REFUND" as const) : ("PARTIAL_REFUND" as const);
  const refundText = type === "REFUND" ? ": refunded in full" : type === "PARTIAL_REFUND" ? `: ${refundKobo} kobo refunded` : "";
  const credits = [
    credit(reseller, shares.resellerKobo),
    credit(platformAccount("PLATFORM_REVENUE"), shares.platformKobo),
    credit(platformAccount("REFUNDS"), shares.refundKobo),
  ];
  if (order.paymentMethod === "PAY_ON_DELIVERY") {
    const supplierGivesUp = order.totalKobo - shares.supplierKobo;
    if (supplierGivesUp > 0) {
      await postLedger(tx, {
        type: type ?? "POD_SETTLED",
        idempotencyKey: `pod:${order.id}`,
        description: `Order ${order.code} (pay on delivery): margin${refundKobo > 0 ? " and refund" : ""} from the supplier's balance${refundText}`,
        orderId: order.id,
        lines: [debit(supplier, supplierGivesUp), ...credits],
      });
    }
  } else {
    await postLedger(tx, {
      type: type ?? "ESCROW_RELEASED",
      idempotencyKey: `release:${order.id}`,
      description: `Order ${order.code} completed${refundText}`,
      orderId: order.id,
      paymentId: order.paymentId,
      lines: [debit(platformAccount("ESCROW"), order.totalKobo), credit(supplier, shares.supplierKobo), ...credits],
    });
  }
  if (refundKobo > 0) {
    await recordRefundOwed(tx, { orderId: order.id, paymentId: order.paymentId, buyerPhone: order.buyerPhone, amountKobo: refundKobo, reason: "dispute" });
  }
  return shares;
}

// ───────────────────────────── Runners (D54) ─────────────────────────────

/** Approved, available runners on the order's campus, for the supplier to pick from. */
export async function runnersForOrder(db: Db, campusId: string) {
  return db.runnerProfile.findMany({
    where: { campusId, isApproved: true, isAvailable: true, user: { status: "ACTIVE", roles: { has: "RUNNER" } } },
    orderBy: [{ ratingCount: "desc" }, { createdAt: "asc" }],
    take: 30,
    select: { id: true, ratingSum: true, ratingCount: true, user: { select: { name: true } } },
  });
}

/** Assigns (or, with null, removes) the runner who'll carry an order. Only the order's supplier can. */
export async function assignRunner(db: Db, supplier: { supplierId: string; userId: string }, orderId: string, runnerId: string | null) {
  return db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (!order || order.supplierId !== supplier.supplierId) throw new AppError("not_found", "Order not found", 404);
    if (!canAssignRunner(order.status as FlowStatus, order.deliveryMethod)) {
      throw new AppError("conflict", "A runner can only be given an on-campus order that hasn't been delivered yet.", 409);
    }
    let name: string | null = null;
    if (runnerId) {
      const runner = await tx.runnerProfile.findFirst({
        where: { id: runnerId, campusId: order.campusId, isApproved: true, isAvailable: true, user: { status: "ACTIVE", roles: { has: "RUNNER" } } },
        select: { id: true, user: { select: { name: true } } },
      });
      if (!runner) throw new AppError("validation_failed", "Choose a runner on this campus", 422, { fields: { runnerId: "Choose a runner on this campus" } });
      name = runner.user.name;
    }
    if (order.runnerId === runnerId) return { changed: false, runnerId };
    await tx.order.update({ where: { id: order.id }, data: { runnerId } });
    await tx.orderEvent.create({
      data: {
        orderId,
        fromStatus: order.status,
        toStatus: order.status,
        actorType: "USER",
        actorUserId: supplier.userId,
        note: runnerId ? `Runner assigned: ${name ?? "a runner"}` : "Runner removed",
      },
    });
    return { changed: true, runnerId };
  });
}

// ───────────────────────────── Scheduled (D53) ─────────────────────────────

/** Orders the supplier didn't accept in time are refunded (paid) or cancelled (pay on delivery). */
export async function processAcceptTimeouts(deps: FulfilmentDeps, limit = 100): Promise<Transition[]> {
  const now = deps.now?.() ?? new Date();
  const { acceptTimeoutHours } = await deps.db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { acceptTimeoutHours: true } });
  const cutoff = new Date(now.getTime() - acceptTimeoutHours * 3_600_000);
  const due = await deps.db.order.findMany({
    where: { OR: [{ status: "PAID_ESCROW", paidAt: { lte: cutoff } }, { status: "PLACED", createdAt: { lte: cutoff } }] },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });
  return runEach(deps, due, "accept_timeout");
}

/** Delivered orders the buyer neither confirmed nor disputed complete after `autoCompleteHours`. */
export async function processAutoComplete(deps: FulfilmentDeps, limit = 100): Promise<Transition[]> {
  const now = deps.now?.() ?? new Date();
  const due = await deps.db.order.findMany({
    where: { status: "DELIVERED", autoCompleteAt: { lte: now } },
    orderBy: { autoCompleteAt: "asc" },
    take: limit,
    select: { id: true },
  });
  return runEach(deps, due, "auto_complete");
}

async function runEach(deps: FulfilmentDeps, rows: { id: string }[], action: OrderAction) {
  const done: Transition[] = [];
  for (const { id } of rows) {
    try {
      done.push(await transitionOrder(deps, id, action, { kind: "system" }));
    } catch (err) {
      // Moved on meanwhile (409), or a real error: log it and carry on with the rest.
      if (!(err instanceof AppError && err.status === 409)) console.error(`[orders] ${action} ${id} failed:`, (err as Error).message);
    }
  }
  return done;
}

