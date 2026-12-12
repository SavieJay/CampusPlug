import { z } from "zod";
import { formatBps, parseNairaInput } from "@/lib/money";
import { slugify } from "@/lib/slug";
import { audit } from "@/server/admin/audit";
import type { Db, DbLike } from "@/server/db";
import { AppError } from "@/server/errors";
import { accountBalanceKobo } from "@/server/ledger/balances";
import { PLATFORM } from "@/server/ledger/post";
import { koboFromDb } from "@/lib/money";

/**
 * The admin area (PLAN §6 M6, DECISIONS D66): numbers, settings, campuses, boost plans, users and runners.
 * Pages call these after `requireArea("admin")`, API routes after `requireApiArea("admin")`; every change
 * writes an audit log entry in the same transaction.
 */

// ───────────────────────────── Overview ─────────────────────────────

/** GMV: what buyers paid for completed orders, less anything refunded to them. */
async function gmvSince(db: DbLike, since: Date | null) {
  const agg = await db.order.aggregate({
    where: { status: "COMPLETED", ...(since ? { completedAt: { gte: since } } : {}) },
    _sum: { totalKobo: true, refundedKobo: true, platformFeeKobo: true },
    _count: true,
  });
  return { gmvKobo: koboFromDb(agg._sum.totalKobo) - koboFromDb(agg._sum.refundedKobo), orders: agg._count };
}

export async function adminOverview(db: DbLike, now = new Date()) {
  const day = 86_400_000;
  const [week, month, allTime, byStatus, users, suppliers, resellers, activeProducts, queues, balances] = await Promise.all([
    gmvSince(db, new Date(now.getTime() - 7 * day)),
    gmvSince(db, new Date(now.getTime() - 30 * day)),
    gmvSince(db, null),
    db.order.groupBy({ by: ["status"], _count: true }),
    db.user.count({ where: { status: "ACTIVE" } }),
    db.supplierProfile.count(),
    db.resellerProfile.count(),
    db.product.count({ where: { status: "ACTIVE" } }),
    Promise.all([
      db.dispute.count({ where: { status: "OPEN" } }),
      db.report.count({ where: { status: "OPEN" } }),
      db.product.count({ where: { status: "PENDING_REVIEW" } }),
      db.kycCheck.count({ where: { status: "PENDING" } }),
      db.runnerProfile.count({ where: { isApproved: false } }),
      db.refund.count({ where: { status: { in: ["OWED", "SENDING"] } } }),
      db.payout.count({ where: { status: { in: ["REQUESTED", "PROCESSING"] } } }),
    ]),
    Promise.all((["PLATFORM_REVENUE", "ESCROW", "REFUNDS", "PAYOUTS_IN_TRANSIT", "GATEWAY_FEES"] as const).map((t) => accountBalanceKobo(db, t, PLATFORM))),
  ]);
  const [openDisputes, openReports, listingsInReview, kycPending, runnerApplications, refundsOpen, payoutsOpen] = queues;
  const [revenue, escrow, refundsOwed, payoutsInTransit, gatewayFees] = balances;
  return {
    gmv: { week, month, allTime },
    ordersByStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count])) as Record<string, number>,
    counts: { users, suppliers, resellers, activeProducts },
    queues: { openDisputes, openReports, listingsInReview, kycPending, runnerApplications, refundsOpen, payoutsOpen },
    money: { revenue, escrow, refundsOwed, payoutsInTransit, gatewayFees },
  };
}

// ───────────────────────────── Platform settings ─────────────────────────────

const naira = (label: string) =>
  z
    .string()
    .trim()
    .max(20)
    .transform((v, ctx) => {
      const k = parseNairaInput(v);
      if (k === null) {
        ctx.addIssue({ code: "custom", message: `Enter ${label} in naira` });
        return z.NEVER;
      }
      return k;
    });
const whole = (min: number, max: number) => z.coerce.number().int(`Whole numbers only`).min(min, `At least ${min}`).max(max, `At most ${max}`);

export const configInput = z
  .object({
    platformFeePercent: z
      .string()
      .trim()
      .regex(/^\d{1,3}(\.\d{1,2})?$/, "A percentage, e.g. 10 or 7.5")
      .transform((v) => Math.round(Number(v) * 100))
      .pipe(z.number().int().min(0).max(10_000, "At most 100%")),
    minPayout: naira("the smallest withdrawal"),
    autoCompleteHours: whole(1, 720),
    acceptTimeoutHours: whole(1, 720),
    disputeWindowHours: whole(1, 720),
    paymentTimeoutMinutes: whole(5, 1440),
    maxOrder: naira("the largest order").pipe(z.number().int().positive("Must be more than ₦0")),
    podEnabled: z.boolean(),
    podMaxOrder: naira("the pay-on-delivery limit"),
    podTrustedMinOrders: whole(0, 100),
    podMaxSupplierDebt: naira("the most a supplier can owe"),
    boostSlotsPerPage: whole(0, 10),
  })
  .strict();

export async function platformConfig(db: DbLike) {
  return db.platformConfig.findUniqueOrThrow({ where: { id: 1 } });
}

/** Changes apply to new orders: each order keeps the fee settings it was placed with (`feeSnapshot`). */
export async function updatePlatformConfig(db: Db, adminId: string, raw: unknown) {
  const i = configInput.parse(raw);
  const data = {
    platformFeeBps: i.platformFeePercent,
    minPayoutKobo: i.minPayout,
    autoCompleteHours: i.autoCompleteHours,
    acceptTimeoutHours: i.acceptTimeoutHours,
    disputeWindowHours: i.disputeWindowHours,
    paymentTimeoutMinutes: i.paymentTimeoutMinutes,
    maxOrderKobo: i.maxOrder,
    podEnabled: i.podEnabled,
    podMaxOrderKobo: i.podMaxOrder,
    podTrustedMinOrders: i.podTrustedMinOrders,
    podMaxSupplierDebtKobo: i.podMaxSupplierDebt,
    boostSlotsPerPage: i.boostSlotsPerPage,
  };
  return db.$transaction(async (tx) => {
    const before = await tx.platformConfig.findUniqueOrThrow({ where: { id: 1 } });
    const changed = Object.fromEntries(
      Object.entries(data)
        .filter(([k, v]) => before[k as keyof typeof data] !== v)
        .map(([k, v]) => [k, { from: before[k as keyof typeof data], to: v }]),
    );
    if (Object.keys(changed).length === 0) return { changed: 0 };
    await tx.platformConfig.update({ where: { id: 1 }, data });
    await audit(tx, adminId, "config.update", { type: "PlatformConfig", id: "1" }, changed);
    return { changed: Object.keys(changed).length, feeText: formatBps(data.platformFeeBps) };
  });
}

// ───────────────────────────── Boost plans ─────────────────────────────

export const boostPlanInput = z
  .object({
    name: z.string().trim().min(2, "Give the plan a name").max(40),
    durationHours: whole(1, 24 * 90),
    price: naira("the price").pipe(z.number().int().positive("Must be more than ₦0")),
    isActive: z.boolean(),
    sortOrder: whole(0, 100),
  })
  .strict();

export async function boostPlans(db: DbLike) {
  return db.boostPlan.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { id: true, name: true, durationHours: true, priceKobo: true, isActive: true, sortOrder: true, _count: { select: { boosts: true } } } });
}

/** Creates a plan (no id) or edits one. Boosts already bought keep the price and length they were bought at. */
export async function saveBoostPlan(db: Db, adminId: string, id: string | null, raw: unknown) {
  const i = boostPlanInput.parse(raw);
  const data = { name: i.name, durationHours: i.durationHours, priceKobo: i.price, isActive: i.isActive, sortOrder: i.sortOrder };
  return db.$transaction(async (tx) => {
    const plan = id
      ? await tx.boostPlan.update({ where: { id }, data, select: { id: true } }).catch(() => {
          throw new AppError("not_found", "Plan not found", 404);
        })
      : await tx.boostPlan.create({ data, select: { id: true } });
    await audit(tx, adminId, id ? "boost_plan.update" : "boost_plan.create", { type: "BoostPlan", id: plan.id }, data);
    return plan;
  });
}

// ───────────────────────────── Campuses ─────────────────────────────

export async function adminCampuses(db: DbLike) {
  return db.campus.findMany({
    orderBy: [{ isActive: "desc" }, { shortName: "asc" }],
    select: {
      id: true,
      name: true,
      shortName: true,
      city: true,
      state: true,
      isActive: true,
      defaultPickupFeeKobo: true,
      defaultDeliveryFeeKobo: true,
      hostels: { orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true } },
      pickupPoints: { orderBy: { name: "asc" }, select: { id: true, name: true, description: true, isActive: true } },
      _count: { select: { suppliers: true, storefronts: true, orders: true } },
    },
  });
}

export const campusInput = z
  .object({
    name: z.string().trim().min(3, "The full name, e.g. University of Lagos").max(120),
    shortName: z.string().trim().min(2, "A short name, e.g. UNILAG").max(20),
    city: z.string().trim().min(2, "Which city?").max(60),
    state: z.string().trim().min(2, "Which state?").max(60),
    isActive: z.boolean(),
    defaultPickupFee: naira("the suggested pickup fee"),
    defaultDeliveryFee: naira("the suggested delivery fee"),
  })
  .strict();

export async function saveCampus(db: Db, adminId: string, id: string | null, raw: unknown) {
  const i = campusInput.parse(raw);
  const data = { name: i.name, shortName: i.shortName, city: i.city, state: i.state, isActive: i.isActive, defaultPickupFeeKobo: i.defaultPickupFee, defaultDeliveryFeeKobo: i.defaultDeliveryFee };
  return db.$transaction(async (tx) => {
    let campusId = id;
    if (id) {
      const { count } = await tx.campus.updateMany({ where: { id }, data });
      if (count !== 1) throw new AppError("not_found", "Campus not found", 404);
    } else {
      const base = slugify(i.shortName) || "campus";
      let slug = base;
      for (let n = 2; await tx.campus.findUnique({ where: { slug }, select: { id: true } }); n++) slug = `${base}-${n}`;
      campusId = (await tx.campus.create({ data: { ...data, slug }, select: { id: true } })).id;
    }
    await audit(tx, adminId, id ? "campus.update" : "campus.create", { type: "Campus", id: campusId }, data);
    return { id: campusId! };
  });
}

export const placeInput = z
  .object({
    kind: z.enum(["hostel", "pickup_point"]),
    name: z.string().trim().min(2, "Give it a name").max(80),
    description: z.string().trim().max(200).optional(),
    isActive: z.boolean(),
  })
  .strict();

/**
 * Adds or edits a hostel or pickup point (D11: admins correct the lists). Places are never deleted, since
 * orders point at them; a wrong one is switched off and stops being offered at checkout.
 */
export async function savePlace(db: Db, adminId: string, campusId: string, placeId: string | null, raw: z.input<typeof placeInput>) {
  const i = placeInput.parse(raw);
  const campus = await db.campus.findUnique({ where: { id: campusId }, select: { id: true } });
  if (!campus) throw new AppError("not_found", "Campus not found", 404);
  try {
    return await db.$transaction(async (tx) => {
      let id = placeId;
      if (i.kind === "hostel") {
        const data = { name: i.name, isActive: i.isActive };
        if (placeId) {
          const { count } = await tx.hostel.updateMany({ where: { id: placeId, campusId }, data });
          if (count !== 1) throw new AppError("not_found", "Hostel not found", 404);
        } else id = (await tx.hostel.create({ data: { ...data, campusId }, select: { id: true } })).id;
      } else {
        const data = { name: i.name, description: i.description || null, isActive: i.isActive };
        if (placeId) {
          const { count } = await tx.pickupPoint.updateMany({ where: { id: placeId, campusId }, data });
          if (count !== 1) throw new AppError("not_found", "Pickup point not found", 404);
        } else id = (await tx.pickupPoint.create({ data: { ...data, campusId }, select: { id: true } })).id;
      }
      await audit(tx, adminId, `${i.kind}.${placeId ? "update" : "create"}`, { type: i.kind === "hostel" ? "Hostel" : "PickupPoint", id }, { campusId, name: i.name, isActive: i.isActive });
      return { id: id! };
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") throw new AppError("validation_failed", "There's already one with that name on this campus", 422, { fields: { name: "There's already one with that name on this campus" } });
    throw err;
  }
}

// ───────────────────────────── Users and runners ─────────────────────────────

export async function findUsers(db: DbLike, query: string) {
  const q = query.trim();
  if (q.length < 3) return [];
  const digits = q.replace(/\D/g, "");
  const phone = digits.length >= 7 ? (digits.startsWith("0") ? `+234${digits.slice(1)}` : digits.startsWith("234") ? `+${digits}` : digits) : null;
  return db.user.findMany({
    where: {
      status: { not: "DELETED" },
      OR: [{ name: { contains: q, mode: "insensitive" } }, ...(phone ? [{ phone: { contains: phone } }] : [])],
    },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      name: true,
      phone: true,
      roles: true,
      status: true,
      isVerifiedStudent: true,
      createdAt: true,
      supplierProfile: { select: { businessName: true, kycStatus: true } },
      resellerProfile: { select: { storefronts: { select: { name: true, slug: true }, take: 1 } } },
      runnerProfile: { select: { isApproved: true, campus: { select: { shortName: true } } } },
    },
  });
}

export const userActionInput = z.object({ action: z.enum(["suspend", "reactivate", "verify_student", "unverify_student"]), reason: z.string().trim().max(200).optional() }).strict();

/**
 * Suspending signs the user out everywhere and stops them using any role; their store and listings stop
 * showing (the public pages check the account). Admins can't be suspended here, only by removing the role.
 */
export async function userAction(db: Db, adminId: string, userId: string, raw: z.input<typeof userActionInput>) {
  const input = userActionInput.parse(raw);
  if (userId === adminId) throw new AppError("conflict", "You can't change your own account here.", 409);
  return db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, roles: true, status: true } });
    if (!user || user.status === "DELETED") throw new AppError("not_found", "User not found", 404);
    switch (input.action) {
      case "suspend":
        if (user.roles.includes("ADMIN")) throw new AppError("conflict", "Admins can't be suspended here.", 409);
        if (!input.reason || input.reason.length < 3) throw new AppError("validation_failed", "Say why", 422, { fields: { reason: "Say why" } });
        await tx.user.update({ where: { id: userId }, data: { status: "SUSPENDED" } });
        await tx.session.deleteMany({ where: { userId } });
        break;
      case "reactivate":
        await tx.user.update({ where: { id: userId }, data: { status: "ACTIVE" } });
        break;
      case "verify_student":
      case "unverify_student":
        await tx.user.update({ where: { id: userId }, data: { isVerifiedStudent: input.action === "verify_student" } });
        break;
    }
    await audit(tx, adminId, `user.${input.action}`, { type: "User", id: userId }, input.reason ? { reason: input.reason } : undefined);
  });
}

export async function runnerApplications(db: DbLike) {
  return db.runnerProfile.findMany({
    where: { isApproved: false },
    orderBy: { createdAt: "asc" },
    take: 50,
    select: { id: true, createdAt: true, campus: { select: { shortName: true } }, user: { select: { id: true, name: true, phone: true, isVerifiedStudent: true } } },
  });
}

export const runnerDecisionInput = z.object({ decision: z.enum(["approve", "reject"]) }).strict();

/** Approving gives the RUNNER role (D54); rejecting removes the application. */
export async function decideRunner(db: Db, adminId: string, runnerProfileId: string, raw: z.input<typeof runnerDecisionInput>) {
  const { decision } = runnerDecisionInput.parse(raw);
  return db.$transaction(async (tx) => {
    const runner = await tx.runnerProfile.findUnique({ where: { id: runnerProfileId }, select: { id: true, userId: true, isApproved: true, _count: { select: { orders: true } } } });
    if (!runner || runner.isApproved) throw new AppError("conflict", "This application isn't waiting any more.", 409);
    const user = await tx.user.findUniqueOrThrow({ where: { id: runner.userId }, select: { roles: true } });
    if (decision === "approve") {
      await tx.runnerProfile.update({ where: { id: runner.id }, data: { isApproved: true } });
      if (!user.roles.includes("RUNNER")) await tx.user.update({ where: { id: runner.userId }, data: { roles: { push: "RUNNER" } } });
    } else {
      if (runner._count.orders > 0) await tx.runnerProfile.update({ where: { id: runner.id }, data: { isApproved: false } });
      else await tx.runnerProfile.delete({ where: { id: runner.id } });
      if (user.roles.includes("RUNNER")) await tx.user.update({ where: { id: runner.userId }, data: { roles: user.roles.filter((r) => r !== "RUNNER") } });
    }
    await audit(tx, adminId, `runner.${decision}`, { type: "RunnerProfile", id: runner.id });
  });
}

/** A signed-in user asks to deliver on their campus. An admin approves it (D54, D66). */
export async function applyAsRunner(db: DbLike, user: { id: string; homeCampusId: string | null }) {
  if (!user.homeCampusId) throw new AppError("validation_failed", "Choose your campus in your account first", 422);
  const existing = await db.runnerProfile.findUnique({ where: { userId: user.id }, select: { isApproved: true } });
  if (existing) return { status: existing.isApproved ? ("approved" as const) : ("pending" as const) };
  await db.runnerProfile.create({ data: { userId: user.id, campusId: user.homeCampusId, isApproved: false } });
  return { status: "pending" as const };
}

// ───────────────────────────── Money lists ─────────────────────────────

export async function adminPayouts(db: DbLike, filter: "open" | "failed" | "all") {
  return db.payout.findMany({
    where: filter === "open" ? { status: { in: ["REQUESTED", "PROCESSING"] } } : filter === "failed" ? { status: { in: ["FAILED", "REVERSED"] } } : {},
    orderBy: { requestedAt: "desc" },
    take: 100,
    select: {
      id: true,
      source: true,
      amountKobo: true,
      status: true,
      reference: true,
      failureReason: true,
      requestedAt: true,
      paidAt: true,
      user: { select: { name: true, phone: true } },
      bankAccount: { select: { bankName: true, accountNumber: true, accountName: true } },
    },
  });
}

export async function adminRefunds(db: DbLike, filter: "open" | "sent") {
  return db.refund.findMany({
    where: filter === "open" ? { status: { in: ["OWED", "SENDING"] } } : { status: "SENT" },
    orderBy: filter === "open" ? { createdAt: "asc" } : { sentAt: "desc" },
    take: 100,
    select: {
      id: true,
      amountKobo: true,
      reason: true,
      status: true,
      buyerPhone: true,
      bankName: true,
      accountNumber: true,
      accountName: true,
      failureReason: true,
      manualNote: true,
      attempts: true,
      createdAt: true,
      sentAt: true,
      order: { select: { code: true } },
    },
  });
}

export async function recentAudit(db: DbLike, take = 30) {
  return db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take, select: { id: true, action: true, entityType: true, entityId: true, meta: true, createdAt: true, actor: { select: { name: true } } } });
}

/** The numbers on the admin tabs: what's waiting for someone. */
export async function adminTabCounts(db: DbLike) {
  const [disputes, refunds, reports, listings, kyc, runners, payouts, accounts] = await Promise.all([
    db.dispute.count({ where: { status: "OPEN" } }),
    db.refund.count({ where: { status: { in: ["OWED", "SENDING"] } } }),
    db.report.count({ where: { status: "OPEN" } }),
    db.product.count({ where: { status: "PENDING_REVIEW" } }),
    db.kycCheck.count({ where: { status: "PENDING" } }),
    db.runnerProfile.count({ where: { isApproved: false } }),
    db.payout.count({ where: { status: { in: ["REQUESTED", "PROCESSING"] } } }),
    db.bankAccount.count({ where: { nameReviewStatus: "PENDING" } }),
  ]);
  return { disputes, refunds, moderation: reports + listings, verification: kyc + runners + accounts, payouts };
}
