import { z } from "zod";
import { hmac } from "@/lib/crypto";
import { audit } from "@/server/admin/audit";
import type { Db, DbLike } from "@/server/db";
import { AppError } from "@/server/errors";

/**
 * Reports and moderation (DECISIONS D63). Anyone can report a product or a store from its public page;
 * signed-in reporters are recorded, anonymous ones are limited by an HMAC of their IP. Admins dismiss a
 * report, remove the listing, or take the store down; and approve or reject listings the prohibited-items
 * screen held for review (D27). Every decision is in the audit log.
 */

export const REPORT_REASON_LABEL = {
  DRUGS: "Drugs or alcohol sold illegally",
  WEAPONS: "Weapons",
  COUNTERFEIT: "Fake or counterfeit",
  EXAM_MATERIALS: "Exam questions or answers",
  SCAM: "Looks like a scam",
  OFFENSIVE: "Offensive or adult content",
  OTHER: "Something else",
} as const;

/** Reports one connection can send per hour. */
export const REPORTS_PER_HOUR = 10;

export const reportInput = z
  .object({
    store: z.string().trim().regex(/^[a-z0-9-]{3,60}$/, "Unknown store"),
    /** A share code: the product as listed in that store. Leave out to report the store itself. */
    code: z
      .string()
      .trim()
      .regex(/^[A-Z0-9]{4,12}$/, "Unknown product")
      .optional(),
    reason: z.enum(["DRUGS", "WEAPONS", "COUNTERFEIT", "EXAM_MATERIALS", "SCAM", "OFFENSIVE", "OTHER"], { message: "Choose a reason" }),
    details: z.string().trim().max(500, "Keep it under 500 characters").optional(),
  })
  .strict();

export async function fileReport(
  deps: { db: DbLike; secret: string; now?: () => Date },
  reporter: { userId: string | null; phone: string | null; ip: string | null },
  raw: z.input<typeof reportInput>,
) {
  const { db } = deps;
  const input = reportInput.parse(raw);
  const now = deps.now?.() ?? new Date();
  const store = await db.storefront.findUnique({ where: { slug: input.store }, select: { id: true } });
  if (!store) throw new AppError("not_found", "Store not found", 404);
  let productId: string | null = null;
  if (input.code) {
    const item = await db.storefrontItem.findUnique({ where: { code: input.code }, select: { storefrontId: true, productId: true } });
    if (!item || item.storefrontId !== store.id) throw new AppError("not_found", "Product not found", 404);
    productId = item.productId;
  }
  const ipHash = reporter.ip ? hmac(deps.secret, "report-ip", reporter.ip) : null;
  const who = reporter.userId ? { reporterUserId: reporter.userId } : ipHash ? { reporterIpHash: ipHash } : null;
  if (who) {
    const hourAgo = new Date(now.getTime() - 3_600_000);
    const recent = await db.report.count({ where: { ...who, createdAt: { gte: hourAgo } } });
    if (recent >= REPORTS_PER_HOUR) throw new AppError("rate_limited", "Thanks, we've had several reports from you. Try again later.", 429);
    // The same person reporting the same thing again adds nothing.
    const same = await db.report.findFirst({ where: { ...who, status: "OPEN", productId, storefrontId: productId ? null : store.id }, select: { id: true } });
    if (same) return { id: same.id, duplicate: true };
  }
  const report = await db.report.create({
    data: {
      productId,
      storefrontId: productId ? null : store.id,
      reporterUserId: reporter.userId,
      reporterPhone: reporter.phone,
      reporterIpHash: ipHash,
      reason: input.reason,
      details: input.details || null,
    },
    select: { id: true },
  });
  return { id: report.id, duplicate: false };
}

// ───────────────────────────── Admin ─────────────────────────────

/** Open reports, grouped by what was reported, most reported first. */
export async function openReports(db: DbLike) {
  const rows = await db.report.findMany({
    where: { status: "OPEN" },
    orderBy: { createdAt: "asc" },
    take: 300,
    select: {
      id: true,
      reason: true,
      details: true,
      createdAt: true,
      product: { select: { id: true, title: true, status: true, supplier: { select: { businessName: true } } } },
      storefront: { select: { id: true, name: true, slug: true, suspendedAt: true } },
    },
  });
  const groups = new Map<string, { key: string; kind: "product" | "store"; id: string; title: string; subtitle: string; live: boolean; reports: typeof rows }>();
  for (const r of rows) {
    const target = r.product
      ? { kind: "product" as const, id: r.product.id, title: r.product.title, subtitle: `Supplier: ${r.product.supplier.businessName}`, live: r.product.status !== "REMOVED" }
      : r.storefront
        ? { kind: "store" as const, id: r.storefront.id, title: r.storefront.name, subtitle: `/s/${r.storefront.slug}`, live: !r.storefront.suspendedAt }
        : null;
    if (!target) continue;
    const key = `${target.kind}:${target.id}`;
    const g = groups.get(key) ?? { key, ...target, reports: [] };
    g.reports.push(r);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.reports.length - a.reports.length);
}

export const reportDecisionInput = z
  .object({
    target: z.enum(["product", "store"]),
    id: z.string().min(1).max(40),
    decision: z.enum(["dismiss", "remove_product", "suspend_store"]),
    note: z.string().trim().min(3, "Add a short note (the supplier or reseller sees it when a listing or store is taken down)").max(300),
  })
  .strict();

/** Closes every open report on one product or store, with the action taken. */
export async function decideReports(db: Db, adminId: string, raw: z.input<typeof reportDecisionInput>, now = new Date()) {
  const input = reportDecisionInput.parse(raw);
  if (input.decision === "remove_product" && input.target !== "product") throw new AppError("validation_failed", "Only a product can be removed", 422);
  if (input.decision === "suspend_store" && input.target !== "store") throw new AppError("validation_failed", "Only a store can be taken down", 422);
  const where = input.target === "product" ? { productId: input.id } : { storefrontId: input.id };
  return db.$transaction(async (tx) => {
    if (input.decision === "remove_product") {
      const { count } = await tx.product.updateMany({ where: { id: input.id }, data: { status: "REMOVED", moderationNote: input.note } });
      if (count !== 1) throw new AppError("not_found", "Product not found", 404);
      await tx.productBoost.updateMany({ where: { productId: input.id, status: { in: ["ACTIVE", "PENDING_PAYMENT"] } }, data: { status: "CANCELLED" } });
    }
    if (input.decision === "suspend_store") {
      const { count } = await tx.storefront.updateMany({ where: { id: input.id }, data: { suspendedAt: now, suspendedReason: input.note } });
      if (count !== 1) throw new AppError("not_found", "Store not found", 404);
    }
    const status = input.decision === "dismiss" ? ("DISMISSED" as const) : ("ACTIONED" as const);
    const actionNote = input.decision === "dismiss" ? `Dismissed: ${input.note}` : input.decision === "remove_product" ? `Listing removed: ${input.note}` : `Store taken down: ${input.note}`;
    const { count } = await tx.report.updateMany({ where: { ...where, status: "OPEN" }, data: { status, actionNote, handledById: adminId, handledAt: now } });
    await audit(tx, adminId, `report.${input.decision}`, { type: input.target === "product" ? "Product" : "Storefront", id: input.id }, { note: input.note, reports: count });
    return { closed: count };
  });
}

/** Lifts an admin take-down of a store. */
export async function reinstateStore(db: Db, adminId: string, storefrontId: string) {
  return db.$transaction(async (tx) => {
    const { count } = await tx.storefront.updateMany({ where: { id: storefrontId, suspendedAt: { not: null } }, data: { suspendedAt: null, suspendedReason: null } });
    if (count !== 1) throw new AppError("not_found", "No taken-down store with that id", 404);
    await audit(tx, adminId, "store.reinstated", { type: "Storefront", id: storefrontId });
  });
}

export async function suspendedStores(db: DbLike) {
  return db.storefront.findMany({
    where: { suspendedAt: { not: null } },
    orderBy: { suspendedAt: "desc" },
    take: 50,
    select: { id: true, name: true, slug: true, suspendedAt: true, suspendedReason: true },
  });
}

// ───────────────────────────── Listings held by the screen (D27) ─────────────────────────────

export async function listingsInReview(db: DbLike) {
  const products = await db.product.findMany({
    where: { status: "PENDING_REVIEW" },
    orderBy: { updatedAt: "asc" },
    take: 50,
    select: {
      id: true,
      title: true,
      description: true,
      basePriceKobo: true,
      updatedAt: true,
      supplier: { select: { businessName: true } },
      images: { take: 1, orderBy: { position: "asc" }, select: { thumbUrl: true, url: true } },
    },
  });
  // Why the screen held each one (logged when it was flagged).
  const flags = await db.auditLog.findMany({
    where: { action: "product.flagged", entityType: "Product", entityId: { in: products.map((p) => p.id) } },
    orderBy: { createdAt: "desc" },
    select: { entityId: true, meta: true },
  });
  return products.map((p) => {
    const meta = flags.find((f) => f.entityId === p.id)?.meta as { reasons?: string[]; matches?: string[] } | undefined;
    return { ...p, flaggedFor: meta?.reasons ?? [], matches: meta?.matches ?? [] };
  });
}

export const listingDecisionInput = z
  .object({ decision: z.enum(["approve", "reject"]), note: z.string().trim().max(300).optional() })
  .strict();

export async function decideListing(db: Db, adminId: string, productId: string, raw: z.input<typeof listingDecisionInput>) {
  const input = listingDecisionInput.parse(raw);
  if (input.decision === "reject" && (!input.note || input.note.length < 3)) {
    throw new AppError("validation_failed", "Say why, for the supplier", 422, { fields: { note: "Say why, for the supplier" } });
  }
  return db.$transaction(async (tx) => {
    const data = input.decision === "approve" ? { status: "ACTIVE" as const, moderationNote: null } : { status: "REMOVED" as const, moderationNote: input.note! };
    const { count } = await tx.product.updateMany({ where: { id: productId, status: "PENDING_REVIEW" }, data });
    if (count !== 1) throw new AppError("conflict", "This listing isn't waiting for review any more.", 409);
    await audit(tx, adminId, `product.${input.decision === "approve" ? "approved" : "rejected"}`, { type: "Product", id: productId }, input.note ? { note: input.note } : undefined);
    return { status: data.status };
  });
}
