import { availableActions, canAssignRunner, CLOSED_STATUSES, IN_DELIVERY_STATUSES, SUPPLIER_TODO_STATUSES, type FlowStatus } from "@/lib/order-flow";
import { ORDER_STATUS_LABEL } from "@/lib/order-quote";
import { DELIVERY_METHOD_LABEL } from "@/server/catalogue/delivery-rates";
import type { Db, DbLike } from "@/server/db";
import { CANCEL_REASON_TEXT } from "@/server/payments/settle";
import { CANCEL_TEXT, runnersForOrder } from "./fulfilment";

/**
 * What suppliers, resellers and runners see of orders. Suppliers and runners see the buyer's name, phone
 * and where to deliver (they have to hand it over); resellers see the buyer's name only. Unpaid orders
 * (still waiting for a transfer) are nobody's business but the buyer's until they're paid.
 */

export type OrderTab = "todo" | "delivery" | "done";
const TAB_STATUSES: Record<OrderTab, FlowStatus[]> = { todo: SUPPLIER_TODO_STATUSES, delivery: IN_DELIVERY_STATUSES, done: CLOSED_STATUSES };
const VISIBLE: FlowStatus[] = [...SUPPLIER_TODO_STATUSES, ...IN_DELIVERY_STATUSES, ...CLOSED_STATUSES];
/** Transfer orders cancelled before any money arrived were never the seller's: leave them out. */
const NEVER_PAID = { NOT: { status: "CANCELLED", paymentMethod: { not: "PAY_ON_DELIVERY" } } } as const;

const LIST_SELECT = {
  id: true,
  code: true,
  status: true,
  buyerName: true,
  deliveryMethod: true,
  paymentMethod: true,
  totalKobo: true,
  createdAt: true,
  paidAt: true,
  items: { select: { titleSnapshot: true, variantLabel: true, quantity: true } },
  campus: { select: { shortName: true } },
} as const;

function place(o: { deliveryMethod: keyof typeof DELIVERY_METHOD_LABEL; pickupPoint: { name: string } | null; hostel: { name: string } | null; deliveryNote: string | null }) {
  return [o.pickupPoint?.name ?? o.hostel?.name, o.deliveryNote].filter(Boolean).join(" · ") || null;
}

function itemsLine(items: { titleSnapshot: string; variantLabel: string; quantity: number }[]) {
  return items.map((i) => `${i.quantity} × ${i.titleSnapshot}${i.variantLabel !== "Default" ? ` (${i.variantLabel})` : ""}`).join(", ");
}

/** Counts for the supplier's order tabs. Unpaid transfer orders aren't shown. */
export async function supplierOrderCounts(db: DbLike, supplierId: string) {
  const rows = await db.order.groupBy({ by: ["status"], where: { supplierId, status: { in: VISIBLE }, ...NEVER_PAID }, _count: true });
  const count = (statuses: FlowStatus[]) => rows.filter((r) => statuses.includes(r.status as FlowStatus)).reduce((n, r) => n + r._count, 0);
  return { todo: count(TAB_STATUSES.todo), delivery: count(TAB_STATUSES.delivery), done: count(TAB_STATUSES.done) };
}

export async function supplierOrders(db: DbLike, supplierId: string, tab: OrderTab) {
  const rows = await db.order.findMany({
    where: { supplierId, status: { in: TAB_STATUSES[tab] }, ...NEVER_PAID },
    orderBy: tab === "done" ? { updatedAt: "desc" } : { createdAt: "asc" },
    take: 100,
    select: { ...LIST_SELECT, supplierEarningsKobo: true },
  });
  return rows.map((o) => ({ ...o, statusLabel: ORDER_STATUS_LABEL[o.status], what: itemsLine(o.items), method: DELIVERY_METHOD_LABEL[o.deliveryMethod] }));
}

/** One of the supplier's orders with everything needed to fill it. Another supplier's order is null (404). */
export async function supplierOrderDetail(db: Db, supplierId: string, orderId: string) {
  const o = await db.order.findFirst({
    where: { id: orderId, supplierId, status: { in: VISIBLE }, ...NEVER_PAID },
    select: {
      ...LIST_SELECT,
      buyerPhone: true,
      deliveryNote: true,
      trackingNote: true,
      cancelReason: true,
      itemsBaseKobo: true,
      deliveryFeeKobo: true,
      supplierEarningsKobo: true,
      itemsMarginKobo: true,
      deliveryCodeAttempts: true,
      autoCompleteAt: true,
      campusId: true,
      pickupPoint: { select: { name: true, description: true } },
      hostel: { select: { name: true } },
      storefront: { select: { name: true } },
      runner: { select: { id: true, user: { select: { name: true, phone: true } } } },
      refundedKobo: true,
      dispute: { select: { reason: true, details: true, status: true, sellerResponse: true, resolution: true, refundKobo: true, createdAt: true } },
      items: { select: { titleSnapshot: true, variantLabel: true, quantity: true, unitBaseKobo: true, imageUrl: true } },
      events: { orderBy: { createdAt: "asc" }, select: { toStatus: true, note: true, createdAt: true } },
    },
  });
  if (!o) return null;
  const ctx = { deliveryMethod: o.deliveryMethod, paymentMethod: o.paymentMethod };
  const assignable = canAssignRunner(o.status as FlowStatus, o.deliveryMethod);
  return {
    ...o,
    statusLabel: ORDER_STATUS_LABEL[o.status],
    method: DELIVERY_METHOD_LABEL[o.deliveryMethod],
    place: place(o),
    cancelText: o.cancelReason ? (CANCEL_TEXT[o.cancelReason] ?? CANCEL_REASON_TEXT[o.cancelReason] ?? o.cancelReason) : null,
    actions: availableActions(o.status as FlowStatus, "supplier", ctx),
    runners: assignable ? await runnersForOrder(db, o.campusId) : [],
    canAssignRunner: assignable,
    events: o.events.map((e) => ({ ...e, label: ORDER_STATUS_LABEL[e.toStatus] })),
  };
}
export type SupplierOrderDetail = NonNullable<Awaited<ReturnType<typeof supplierOrderDetail>>>;

/** A reseller's sales: what was sold, its progress and what they earn. No buyer contact details. */
export async function resellerOrders(db: DbLike, resellerId: string) {
  const rows = await db.order.findMany({
    where: { resellerId, status: { in: VISIBLE }, ...NEVER_PAID },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { ...LIST_SELECT, resellerEarningsKobo: true, storefront: { select: { name: true } } },
  });
  return rows.map((o) => ({ ...o, statusLabel: ORDER_STATUS_LABEL[o.status], what: itemsLine(o.items), method: DELIVERY_METHOD_LABEL[o.deliveryMethod] }));
}

/** Deliveries given to a runner that aren't finished, then the last few finished ones. */
export async function runnerOrders(db: DbLike, runnerId: string) {
  const select = {
    id: true,
    code: true,
    status: true,
    buyerName: true,
    buyerPhone: true,
    deliveryMethod: true,
    paymentMethod: true,
    totalKobo: true,
    deliveryNote: true,
    deliveryCodeAttempts: true,
    campus: { select: { shortName: true } },
    pickupPoint: { select: { name: true, description: true } },
    hostel: { select: { name: true } },
    supplier: { select: { businessName: true, dispatchLocation: true, user: { select: { phone: true } } } },
    items: { select: { titleSnapshot: true, variantLabel: true, quantity: true } },
  } as const;
  const [open, done] = await Promise.all([
    db.order.findMany({ where: { runnerId, status: { in: ["SUPPLIER_ACCEPTED", "PACKED", "OUT_FOR_DELIVERY", "READY_FOR_PICKUP", "DELIVERED"] } }, orderBy: { createdAt: "asc" }, select }),
    db.order.findMany({ where: { runnerId, status: "COMPLETED" }, orderBy: { completedAt: "desc" }, take: 10, select }),
  ]);
  const shape = (o: (typeof open)[number]) => ({
    ...o,
    statusLabel: ORDER_STATUS_LABEL[o.status],
    what: itemsLine(o.items),
    method: DELIVERY_METHOD_LABEL[o.deliveryMethod],
    place: place(o),
    canEnterCode: availableActions(o.status as FlowStatus, "runner", { deliveryMethod: o.deliveryMethod, paymentMethod: o.paymentMethod }).includes("deliver_with_code"),
  });
  return { open: open.map(shape), done: done.map(shape) };
}

export async function runnerForUser(db: DbLike, userId: string) {
  return db.runnerProfile.findUnique({ where: { userId }, select: { id: true, isApproved: true, isAvailable: true, campus: { select: { shortName: true } } } });
}
