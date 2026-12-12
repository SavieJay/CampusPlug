/**
 * The order state machine after payment (PLAN §5, DECISIONS D51). Framework-free: the server enforces
 * it and the pages use it to decide which buttons to show.
 *
 *   PLACED (pay on delivery) ─┐
 *   PAID_ESCROW ──────────────┴─► SUPPLIER_ACCEPTED ─► PACKED ─┬─► OUT_FOR_DELIVERY ─┐
 *        │ decline / timeout            │ cancel      │ cancel └─► READY_FOR_PICKUP ─┴─► DELIVERED ─► COMPLETED
 *        ▼                              ▼             ▼                │ code at handover ──────────────▲
 *   REFUNDED (paid) or CANCELLED (pay on delivery)                     └─ buyer confirms / 48 h ────────┘
 *
 *   DELIVERED ─ buyer reports a problem ─► DISPUTED ─┬─ admin releases, or buyer withdraws ─► COMPLETED
 *                                                    ├─ admin refunds part ─────────────────► COMPLETED (part refunded)
 *                                                    └─ admin refunds all ──────────────────► REFUNDED
 */

export type FlowStatus =
  | "PENDING_PAYMENT"
  | "PLACED"
  | "PAID_ESCROW"
  | "SUPPLIER_ACCEPTED"
  | "PACKED"
  | "OUT_FOR_DELIVERY"
  | "READY_FOR_PICKUP"
  | "DELIVERED"
  | "COMPLETED"
  | "CANCELLED"
  | "REFUNDED"
  | "DISPUTED";

export type FlowMethod = "PICKUP_POINT" | "CAMPUS_DELIVERY" | "SUPPLIER_ARRANGED";
export type FlowPayment = "BANK_TRANSFER" | "PAY_ON_DELIVERY" | "CARD" | "USSD";

export type OrderAction =
  | "accept"
  | "decline"
  | "pack"
  | "dispatch"
  | "cancel"
  | "deliver_with_code"
  | "mark_delivered"
  | "buyer_confirm"
  | "auto_complete"
  | "accept_timeout"
  | "open_dispute"
  | "withdraw_dispute"
  | "resolve_release"
  | "resolve_partial_refund"
  | "resolve_refund";

export type FlowActor = "supplier" | "runner" | "buyer" | "system" | "admin";

type Ctx = { deliveryMethod: FlowMethod; paymentMethod: FlowPayment };

const WAITING_FOR_SUPPLIER: FlowStatus[] = ["PLACED", "PAID_ESCROW"];
const ON_THE_WAY: FlowStatus[] = ["OUT_FOR_DELIVERY", "READY_FOR_PICKUP"];

/** What ends an order that won't be filled: money held goes back; nothing was held for pay on delivery. */
function undone(ctx: Ctx): FlowStatus {
  return ctx.paymentMethod === "PAY_ON_DELIVERY" ? "CANCELLED" : "REFUNDED";
}

const RULES: Record<OrderAction, { from: FlowStatus[] | ((ctx: Ctx) => FlowStatus[]); actors: FlowActor[]; to: (ctx: Ctx) => FlowStatus }> = {
  accept: { from: WAITING_FOR_SUPPLIER, actors: ["supplier"], to: () => "SUPPLIER_ACCEPTED" },
  decline: { from: WAITING_FOR_SUPPLIER, actors: ["supplier"], to: undone },
  accept_timeout: { from: WAITING_FOR_SUPPLIER, actors: ["system"], to: undone },
  pack: { from: ["SUPPLIER_ACCEPTED"], actors: ["supplier"], to: () => "PACKED" },
  // Packing is optional: a supplier can hand over straight after accepting.
  dispatch: {
    from: ["SUPPLIER_ACCEPTED", "PACKED"],
    actors: ["supplier"],
    to: (ctx) => (ctx.deliveryMethod === "PICKUP_POINT" ? "READY_FOR_PICKUP" : "OUT_FOR_DELIVERY"),
  },
  // After accepting, a supplier who can't fill the order (say, it got damaged) can still back out before it leaves.
  cancel: { from: ["SUPPLIER_ACCEPTED", "PACKED"], actors: ["supplier"], to: undone },
  // The buyer's code at handover is their confirmation: the order completes straight away (D16).
  deliver_with_code: { from: ON_THE_WAY, actors: ["supplier", "runner"], to: () => "COMPLETED" },
  mark_delivered: { from: ON_THE_WAY, actors: ["supplier"], to: () => "DELIVERED" },
  // A buyer who paid can confirm as soon as it's on its way. With pay on delivery, completing moves the reseller's
  // profit out of the supplier's balance, so the buyer can't do that before the supplier says it was handed over
  // (the code at handover still completes it at once).
  buyer_confirm: {
    from: (ctx) => (ctx.paymentMethod === "PAY_ON_DELIVERY" ? ["DELIVERED"] : [...ON_THE_WAY, "DELIVERED"]),
    actors: ["buyer"],
    to: () => "COMPLETED",
  },
  auto_complete: { from: ["DELIVERED"], actors: ["system"], to: () => "COMPLETED" },
  // Disputes (D59): only after "delivered" without a code; the time limit is checked by the server.
  open_dispute: { from: ["DELIVERED"], actors: ["buyer"], to: () => "DISPUTED" },
  withdraw_dispute: { from: ["DISPUTED"], actors: ["buyer"], to: () => "COMPLETED" },
  resolve_release: { from: ["DISPUTED"], actors: ["admin"], to: () => "COMPLETED" },
  resolve_partial_refund: { from: ["DISPUTED"], actors: ["admin"], to: () => "COMPLETED" },
  // A full refund ends REFUNDED for pay on delivery too: the buyer paid cash and gets it back (D59).
  resolve_refund: { from: ["DISPUTED"], actors: ["admin"], to: () => "REFUNDED" },
};

/** The status an action leads to, or null when that actor can't do it from this status. */
export function nextStatus(status: FlowStatus, action: OrderAction, actor: FlowActor, ctx: Ctx): FlowStatus | null {
  const rule = RULES[action];
  const from = typeof rule.from === "function" ? rule.from(ctx) : rule.from;
  if (!rule.actors.includes(actor) || !from.includes(status)) return null;
  return rule.to(ctx);
}

/** Every action an actor can take on an order right now (for showing buttons). */
export function availableActions(status: FlowStatus, actor: FlowActor, ctx: Ctx): OrderAction[] {
  return (Object.keys(RULES) as OrderAction[]).filter((a) => nextStatus(status, a, actor, ctx) !== null);
}

/** A runner can only be assigned while the supplier still has the order, and only for on-campus delivery. */
export function canAssignRunner(status: FlowStatus, method: FlowMethod): boolean {
  return method !== "SUPPLIER_ARRANGED" && ["SUPPLIER_ACCEPTED", "PACKED", "OUT_FOR_DELIVERY", "READY_FOR_PICKUP"].includes(status);
}

/** Orders that still need the supplier to do something. */
export const SUPPLIER_TODO_STATUSES: FlowStatus[] = ["PLACED", "PAID_ESCROW", "SUPPLIER_ACCEPTED", "PACKED"];
/** Orders on their way to the buyer. */
export const IN_DELIVERY_STATUSES: FlowStatus[] = ["OUT_FOR_DELIVERY", "READY_FOR_PICKUP", "DELIVERED", "DISPUTED"];
/** Finished, one way or another. */
export const CLOSED_STATUSES: FlowStatus[] = ["COMPLETED", "CANCELLED", "REFUNDED"];

/** The button for "dispatch", which depends on how the order is delivered. */
export function dispatchLabel(method: FlowMethod): string {
  return method === "PICKUP_POINT" ? "It's at the pickup point" : method === "CAMPUS_DELIVERY" ? "Out for delivery" : "Sent";
}

export const MAX_DELIVERY_CODE_ATTEMPTS = 5;
