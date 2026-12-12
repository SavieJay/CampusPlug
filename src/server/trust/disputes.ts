import { z } from "zod";
import { nextStatus, type FlowActor, type FlowStatus, type OrderAction } from "@/lib/order-flow";
import { formatNaira, parseNairaInput } from "@/lib/money";
import { ORDER_STATUS_LABEL } from "@/lib/order-quote";
import { audit } from "@/server/admin/audit";
import type { DbLike, DbTx } from "@/server/db";
import { AppError } from "@/server/errors";
import { actorFields, lockOrder, settleInTx, type Actor, type FlowOrder, type FulfilmentDeps } from "@/server/orders/fulfilment";

/**
 * Disputes (PLAN §5, DECISIONS D59). A buyer whose order was marked delivered without the code can
 * report a problem from the tracking page until `disputeWindowHours` after delivery. That stops the
 * order completing by itself. The supplier can reply; an admin then releases the money, refunds part of
 * it, or refunds all of it. The buyer can also take the report back, which completes the order.
 */

export const DISPUTE_REASON_LABEL = {
  NOT_DELIVERED: "I didn't get it",
  WRONG_ITEM: "Wrong item",
  DAMAGED: "It arrived damaged",
  NOT_AS_DESCRIBED: "Not as described",
  OTHER: "Something else",
} as const;

export const DISPUTE_STATUS_LABEL = {
  OPEN: "Being reviewed",
  RESOLVED_REFUND: "Refunded in full",
  RESOLVED_PARTIAL_REFUND: "Part refunded",
  RESOLVED_RELEASE: "Closed: paid to the seller",
  WITHDRAWN: "Withdrawn by the buyer",
} as const;

export type DisputeChange = { orderId: string; kind: "opened" | "withdrawn" | "resolved"; to: FlowStatus; refundKobo: number; outcome?: ResolveOutcome };

export const openDisputeInput = z
  .object({
    reason: z.enum(["NOT_DELIVERED", "WRONG_ITEM", "DAMAGED", "NOT_AS_DESCRIBED", "OTHER"], { message: "Choose what went wrong" }),
    details: z.string().trim().min(10, "Tell us what happened (at least 10 characters)").max(1000, "Keep it under 1,000 characters"),
  })
  .strict();

/** The last moment a buyer can report a problem with a delivered order. */
export function disputeDeadline(deliveredAt: Date | null, windowHours: number): Date | null {
  return deliveredAt ? new Date(deliveredAt.getTime() + windowHours * 3_600_000) : null;
}

async function orderIdForToken(db: DbLike, token: string) {
  const o = await db.order.findUnique({ where: { trackingToken: token }, select: { id: true } });
  if (!o) throw new AppError("not_found", "Order not found", 404);
  return o.id;
}

function check(order: FlowOrder, action: OrderAction, actor: FlowActor): FlowStatus {
  const to = nextStatus(order.status as FlowStatus, action, actor, { deliveryMethod: order.deliveryMethod, paymentMethod: order.paymentMethod });
  if (!to) throw new AppError("conflict", `This order is now "${ORDER_STATUS_LABEL[order.status]}", so that can't be done.`, 409);
  return to;
}

async function move(tx: DbTx, order: FlowOrder, to: FlowStatus, data: Record<string, unknown>, actor: Actor, note: string) {
  const { count } = await tx.order.updateMany({ where: { id: order.id, status: order.status }, data: { status: to, ...data } });
  if (count !== 1) throw new AppError("conflict", "This order just changed. Refresh and try again.", 409);
  await tx.orderEvent.create({ data: { orderId: order.id, fromStatus: order.status, toStatus: to, ...actorFields(actor), note } });
}

/** The buyer reports a problem (tracking page). */
export async function openDispute(deps: FulfilmentDeps, token: string, raw: z.input<typeof openDisputeInput>): Promise<DisputeChange> {
  const input = openDisputeInput.parse(raw);
  const now = deps.now?.() ?? new Date();
  const orderId = await orderIdForToken(deps.db, token);
  const { disputeWindowHours } = await deps.db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { disputeWindowHours: true } });
  return deps.db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (!order) throw new AppError("not_found", "Order not found", 404);
    const to = check(order, "open_dispute", "buyer");
    const deadline = disputeDeadline(order.deliveredAt, disputeWindowHours);
    if (!deadline || now.getTime() > deadline.getTime()) throw new AppError("dispute_window_closed", "The time to report a problem with this order has passed.", 409);
    if (await tx.dispute.findUnique({ where: { orderId }, select: { id: true } })) {
      throw new AppError("conflict", "A problem was already reported on this order.", 409);
    }
    await tx.dispute.create({ data: { orderId, openedByPhone: order.buyerPhone, reason: input.reason, details: input.details } });
    await move(tx, order, to, { autoCompleteAt: null }, { kind: "buyer", token }, `Buyer reported a problem: ${DISPUTE_REASON_LABEL[input.reason]}`);
    return { orderId, kind: "opened", to, refundKobo: 0 };
  });
}

/** The buyer takes their report back: the order completes and the sellers are paid. */
export async function withdrawDispute(deps: FulfilmentDeps, token: string): Promise<DisputeChange> {
  const now = deps.now?.() ?? new Date();
  const orderId = await orderIdForToken(deps.db, token);
  return deps.db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (!order) throw new AppError("not_found", "Order not found", 404);
    const to = check(order, "withdraw_dispute", "buyer");
    const { count } = await tx.dispute.updateMany({ where: { orderId, status: "OPEN" }, data: { status: "WITHDRAWN", resolvedAt: now, resolution: "Withdrawn by the buyer" } });
    if (count !== 1) throw new AppError("conflict", "This report is already closed.", 409);
    await settleInTx(tx, order);
    await move(tx, order, to, { completedAt: now, buyerConfirmedAt: now }, { kind: "buyer", token }, "The buyer withdrew their report and confirmed the order");
    return { orderId, kind: "withdrawn", to, refundKobo: 0 };
  });
}

export const sellerResponseInput = z.object({ response: z.string().trim().min(5, "Write a short reply").max(1000, "Keep it under 1,000 characters") }).strict();

/** The supplier gives their side while the dispute is open (they can edit it until it's decided). */
export async function respondToDispute(db: DbLike, supplier: { supplierId: string }, orderId: string, raw: z.input<typeof sellerResponseInput>, now = new Date()) {
  const { response } = sellerResponseInput.parse(raw);
  const dispute = await db.dispute.findFirst({ where: { orderId, order: { supplierId: supplier.supplierId } }, select: { id: true, status: true } });
  if (!dispute) throw new AppError("not_found", "Order not found", 404);
  if (dispute.status !== "OPEN") throw new AppError("conflict", "This report has already been decided.", 409);
  await db.dispute.update({ where: { id: dispute.id }, data: { sellerResponse: response, sellerRespondedAt: now } });
}

export type ResolveOutcome = "release" | "partial_refund" | "refund";

export const resolveDisputeInput = z
  .object({
    outcome: z.enum(["release", "partial_refund", "refund"]),
    refundAmount: z.string().trim().max(20).optional(),
    note: z.string().trim().min(5, "Say why, for the buyer and the seller").max(500),
  })
  .strict();

const RESOLVE: Record<ResolveOutcome, { action: OrderAction; status: "RESOLVED_RELEASE" | "RESOLVED_PARTIAL_REFUND" | "RESOLVED_REFUND" }> = {
  release: { action: "resolve_release", status: "RESOLVED_RELEASE" },
  partial_refund: { action: "resolve_partial_refund", status: "RESOLVED_PARTIAL_REFUND" },
  refund: { action: "resolve_refund", status: "RESOLVED_REFUND" },
};

/**
 * An admin decides. Release: the order completes as normal. Partial refund: the buyer gets back the amount
 * chosen (less than the total), the rest is paid out as `splitAfterRefund` says. Full refund: everything
 * goes back and nobody earns. Money, order, dispute, history and audit log change in one transaction.
 */
export async function resolveDispute(deps: FulfilmentDeps, adminId: string, orderId: string, raw: z.input<typeof resolveDisputeInput>): Promise<DisputeChange> {
  const input = resolveDisputeInput.parse(raw);
  const now = deps.now?.() ?? new Date();
  const rule = RESOLVE[input.outcome];
  return deps.db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (!order) throw new AppError("not_found", "Order not found", 404);
    const to = check(order, rule.action, "admin");
    let refundKobo = 0;
    if (input.outcome === "refund") refundKobo = order.totalKobo;
    if (input.outcome === "partial_refund") {
      const amount = parseNairaInput(input.refundAmount ?? "");
      if (amount === null || amount <= 0 || amount >= order.totalKobo) {
        const message = `Enter an amount between ₦0 and ${formatNaira(order.totalKobo)} (for all of it, choose a full refund)`;
        throw new AppError("validation_failed", message, 422, { fields: { refundAmount: message } });
      }
      refundKobo = amount;
    }
    const { count } = await tx.dispute.updateMany({
      where: { orderId, status: "OPEN" },
      data: { status: rule.status, resolution: input.note, refundKobo, resolvedById: adminId, resolvedAt: now },
    });
    if (count !== 1) throw new AppError("conflict", "This report is already closed.", 409);
    const shares = await settleInTx(tx, order, refundKobo);
    const note =
      input.outcome === "release"
        ? `Reviewed by CampusPlug: paid to the seller. ${input.note}`
        : input.outcome === "refund"
          ? `Reviewed by CampusPlug: refunded in full. ${input.note}`
          : `Reviewed by CampusPlug: ${formatNaira(refundKobo)} refunded. ${input.note}`;
    await move(tx, order, to, { refundedKobo: refundKobo, ...(to === "COMPLETED" ? { completedAt: now } : { cancelledAt: now, cancelReason: "dispute_refunded" }) }, { kind: "admin", userId: adminId }, note);
    await audit(tx, adminId, `dispute.${input.outcome}`, { type: "Order", id: orderId }, { refundKobo, note: input.note, shares });
    return { orderId, kind: "resolved", to, refundKobo, outcome: input.outcome };
  });
}

/** Open disputes first (oldest first), then the latest decided ones. */
export async function adminDisputes(db: DbLike, status: "open" | "closed") {
  return db.dispute.findMany({
    where: status === "open" ? { status: "OPEN" } : { status: { not: "OPEN" } },
    orderBy: status === "open" ? { createdAt: "asc" } : { resolvedAt: "desc" },
    take: 50,
    select: {
      id: true,
      reason: true,
      details: true,
      status: true,
      sellerResponse: true,
      sellerRespondedAt: true,
      resolution: true,
      refundKobo: true,
      createdAt: true,
      resolvedAt: true,
      resolvedBy: { select: { name: true } },
      order: {
        select: {
          id: true,
          code: true,
          status: true,
          totalKobo: true,
          paymentMethod: true,
          deliveryMethod: true,
          buyerName: true,
          buyerPhone: true,
          deliveredAt: true,
          supplierEarningsKobo: true,
          resellerEarningsKobo: true,
          platformFeeKobo: true,
          supplier: { select: { businessName: true, user: { select: { phone: true } } } },
          storefront: { select: { name: true } },
          items: { select: { titleSnapshot: true, variantLabel: true, quantity: true } },
          events: { orderBy: { createdAt: "asc" }, select: { toStatus: true, note: true, createdAt: true } },
        },
      },
    },
  });
}
