import { describe, expect, it } from "vitest";
import {
  availableActions,
  canAssignRunner,
  CLOSED_STATUSES,
  dispatchLabel,
  IN_DELIVERY_STATUSES,
  nextStatus,
  SUPPLIER_TODO_STATUSES,
  type FlowActor,
  type FlowStatus,
  type OrderAction,
} from "@/lib/order-flow";
import { deliveryCodeFor, deliveryCodeHash, currentDeliveryCode } from "@/server/orders/fulfilment";

const paid = { deliveryMethod: "CAMPUS_DELIVERY", paymentMethod: "BANK_TRANSFER" } as const;
const pod = { deliveryMethod: "CAMPUS_DELIVERY", paymentMethod: "PAY_ON_DELIVERY" } as const;
const pickup = { deliveryMethod: "PICKUP_POINT", paymentMethod: "BANK_TRANSFER" } as const;
const courier = { deliveryMethod: "SUPPLIER_ARRANGED", paymentMethod: "BANK_TRANSFER" } as const;

const ALL: FlowStatus[] = [
  "PENDING_PAYMENT",
  "PLACED",
  "PAID_ESCROW",
  "SUPPLIER_ACCEPTED",
  "PACKED",
  "OUT_FOR_DELIVERY",
  "READY_FOR_PICKUP",
  "DELIVERED",
  "COMPLETED",
  "CANCELLED",
  "REFUNDED",
  "DISPUTED",
];

describe("order state machine", () => {
  it("walks the happy path, paid online and with the code at handover", () => {
    const steps: [FlowStatus, OrderAction, FlowActor, FlowStatus][] = [
      ["PAID_ESCROW", "accept", "supplier", "SUPPLIER_ACCEPTED"],
      ["SUPPLIER_ACCEPTED", "pack", "supplier", "PACKED"],
      ["PACKED", "dispatch", "supplier", "OUT_FOR_DELIVERY"],
      ["OUT_FOR_DELIVERY", "deliver_with_code", "runner", "COMPLETED"],
    ];
    for (const [from, action, actor, to] of steps) expect(nextStatus(from, action, actor, paid)).toBe(to);
  });

  it("starts pay-on-delivery orders from PLACED, and packing is optional", () => {
    expect(nextStatus("PLACED", "accept", "supplier", pod)).toBe("SUPPLIER_ACCEPTED");
    expect(nextStatus("SUPPLIER_ACCEPTED", "dispatch", "supplier", pod)).toBe("OUT_FOR_DELIVERY");
  });

  it("dispatch lands where the delivery method says", () => {
    expect(nextStatus("SUPPLIER_ACCEPTED", "dispatch", "supplier", pickup)).toBe("READY_FOR_PICKUP");
    expect(nextStatus("SUPPLIER_ACCEPTED", "dispatch", "supplier", courier)).toBe("OUT_FOR_DELIVERY");
    expect(dispatchLabel("PICKUP_POINT")).toMatch(/pickup point/);
    expect(dispatchLabel("CAMPUS_DELIVERY")).toBe("Out for delivery");
    expect(dispatchLabel("SUPPLIER_ARRANGED")).toBe("Sent");
  });

  it("unfilled orders are refunded when paid and cancelled when pay-on-delivery", () => {
    expect(nextStatus("PAID_ESCROW", "decline", "supplier", paid)).toBe("REFUNDED");
    expect(nextStatus("PLACED", "decline", "supplier", pod)).toBe("CANCELLED");
    expect(nextStatus("PAID_ESCROW", "accept_timeout", "system", paid)).toBe("REFUNDED");
    expect(nextStatus("PLACED", "accept_timeout", "system", pod)).toBe("CANCELLED");
    expect(nextStatus("PACKED", "cancel", "supplier", paid)).toBe("REFUNDED");
    expect(nextStatus("OUT_FOR_DELIVERY", "cancel", "supplier", paid)).toBeNull();
  });

  it("delivered without the code waits for the buyer, or completes on its own", () => {
    expect(nextStatus("READY_FOR_PICKUP", "mark_delivered", "supplier", pickup)).toBe("DELIVERED");
    expect(nextStatus("DELIVERED", "buyer_confirm", "buyer", pickup)).toBe("COMPLETED");
    expect(nextStatus("DELIVERED", "auto_complete", "system", pickup)).toBe("COMPLETED");
    // The buyer can confirm as soon as it's on its way (they may have it already).
    expect(nextStatus("OUT_FOR_DELIVERY", "buyer_confirm", "buyer", paid)).toBe("COMPLETED");
    expect(nextStatus("SUPPLIER_ACCEPTED", "buyer_confirm", "buyer", paid)).toBeNull();
    expect(nextStatus("OUT_FOR_DELIVERY", "auto_complete", "system", paid)).toBeNull();
  });

  it("a pay-on-delivery buyer can only confirm after the supplier marks it delivered", () => {
    // Completing takes the reseller's profit from the supplier's balance: not before the handover (security review, D71).
    expect(nextStatus("OUT_FOR_DELIVERY", "buyer_confirm", "buyer", pod)).toBeNull();
    expect(nextStatus("READY_FOR_PICKUP", "buyer_confirm", "buyer", pod)).toBeNull();
    expect(nextStatus("DELIVERED", "buyer_confirm", "buyer", pod)).toBe("COMPLETED");
    expect(nextStatus("OUT_FOR_DELIVERY", "deliver_with_code", "supplier", pod)).toBe("COMPLETED");
  });

  it("each actor can only do their own actions", () => {
    expect(nextStatus("PAID_ESCROW", "accept", "runner", paid)).toBeNull();
    expect(nextStatus("PAID_ESCROW", "accept", "buyer", paid)).toBeNull();
    expect(nextStatus("OUT_FOR_DELIVERY", "mark_delivered", "runner", paid)).toBeNull();
    expect(nextStatus("OUT_FOR_DELIVERY", "deliver_with_code", "buyer", paid)).toBeNull();
    expect(nextStatus("DELIVERED", "auto_complete", "supplier", paid)).toBeNull();
    expect(availableActions("OUT_FOR_DELIVERY", "runner", paid)).toEqual(["deliver_with_code"]);
    expect(availableActions("PAID_ESCROW", "supplier", paid)).toEqual(["accept", "decline"]);
    expect(availableActions("SUPPLIER_ACCEPTED", "supplier", paid)).toEqual(["pack", "dispatch", "cancel"]);
  });

  it("nothing moves an unpaid or finished order", () => {
    for (const status of ["PENDING_PAYMENT", ...CLOSED_STATUSES] as FlowStatus[]) {
      for (const actor of ["supplier", "runner", "buyer", "system", "admin"] as FlowActor[]) {
        expect(availableActions(status, actor, paid), `${status} ${actor}`).toEqual([]);
      }
    }
  });

  it("disputes (D59): the buyer opens one after delivery; only an admin decides, the buyer can withdraw", () => {
    expect(nextStatus("DELIVERED", "open_dispute", "buyer", paid)).toBe("DISPUTED");
    // Not before delivery, and not by anyone else.
    expect(nextStatus("OUT_FOR_DELIVERY", "open_dispute", "buyer", paid)).toBeNull();
    expect(nextStatus("COMPLETED", "open_dispute", "buyer", paid)).toBeNull();
    expect(nextStatus("DELIVERED", "open_dispute", "supplier", paid)).toBeNull();
    // A disputed order doesn't complete by itself and the supplier can't move it.
    expect(availableActions("DISPUTED", "supplier", paid)).toEqual([]);
    expect(availableActions("DISPUTED", "runner", paid)).toEqual([]);
    expect(availableActions("DISPUTED", "system", paid)).toEqual([]);
    expect(availableActions("DISPUTED", "buyer", paid)).toEqual(["withdraw_dispute"]);
    expect(availableActions("DISPUTED", "admin", paid)).toEqual(["resolve_release", "resolve_partial_refund", "resolve_refund"]);
    expect(nextStatus("DISPUTED", "resolve_release", "admin", paid)).toBe("COMPLETED");
    expect(nextStatus("DISPUTED", "resolve_partial_refund", "admin", paid)).toBe("COMPLETED");
    // A full refund ends REFUNDED even for pay on delivery: the buyer gets their cash back.
    expect(nextStatus("DISPUTED", "resolve_refund", "admin", pod)).toBe("REFUNDED");
    expect(nextStatus("DISPUTED", "resolve_refund", "buyer", paid)).toBeNull();
    // Admins have no say over the normal flow.
    expect(availableActions("PAID_ESCROW", "admin", paid)).toEqual([]);
  });

  it("the supplier's tabs cover every status after payment exactly once", () => {
    const tabs = [...SUPPLIER_TODO_STATUSES, ...IN_DELIVERY_STATUSES, ...CLOSED_STATUSES];
    expect(new Set(tabs).size).toBe(tabs.length);
    expect(ALL.filter((s) => !tabs.includes(s))).toEqual(["PENDING_PAYMENT"]);
  });

  it("runners are for on-campus orders the supplier still has", () => {
    expect(canAssignRunner("SUPPLIER_ACCEPTED", "CAMPUS_DELIVERY")).toBe(true);
    expect(canAssignRunner("READY_FOR_PICKUP", "PICKUP_POINT")).toBe(true);
    expect(canAssignRunner("PAID_ESCROW", "CAMPUS_DELIVERY")).toBe(false);
    expect(canAssignRunner("DELIVERED", "CAMPUS_DELIVERY")).toBe(false);
    expect(canAssignRunner("SUPPLIER_ACCEPTED", "SUPPLIER_ARRANGED")).toBe(false);
  });
});

describe("delivery code", () => {
  const secret = "unit-test-secret-unit-test-secret-0123";

  it("is 6 digits, stable per order, different between orders and secrets", () => {
    const a = deliveryCodeFor(secret, "order_a");
    expect(a).toMatch(/^\d{6}$/);
    expect(deliveryCodeFor(secret, "order_a")).toBe(a);
    const codes = new Set(Array.from({ length: 50 }, (_, i) => deliveryCodeFor(secret, `order_${i}`)));
    expect(codes.size).toBeGreaterThan(45);
    expect(deliveryCodeFor(`${secret}x`, "order_a")).not.toBe(a);
  });

  it("only its hash is stored, and the hash brings the same code back only with the same secret", () => {
    const code = deliveryCodeFor(secret, "order_a");
    const hash = deliveryCodeHash(secret, "order_a", code);
    expect(hash).not.toContain(code);
    expect(currentDeliveryCode(secret, { id: "order_a", deliveryCodeHash: hash })).toBe(code);
    expect(currentDeliveryCode(secret, { id: "order_b", deliveryCodeHash: hash })).toBeNull();
    expect(currentDeliveryCode(`${secret}x`, { id: "order_a", deliveryCodeHash: hash })).toBeNull();
    expect(currentDeliveryCode(secret, { id: "order_a", deliveryCodeHash: null })).toBeNull();
  });
});
