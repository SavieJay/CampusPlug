import { z } from "zod";
import { hasContactDetails } from "@/lib/sms-text";
import { koboFromDb } from "@/lib/money";
import type { NgPhone } from "@/lib/phone";
import { checkStoreSlug, slugify } from "@/lib/slug";
import { randomShortCode } from "@/lib/crypto";
import { AppError } from "@/server/errors";
import type { Db } from "@/server/db";
import { ensureDefaultDeliveryRates } from "@/server/catalogue/delivery-rates";
import { revokeAllSessions } from "./sessions";

/** Order states in which money or goods are still moving; accounts with these cannot be deleted. */
const ACTIVE_ORDER_STATUSES = [
  "PENDING_PAYMENT",
  "PLACED", // pay on delivery, waiting for the supplier
  "PAID_ESCROW",
  "SUPPLIER_ACCEPTED",
  "PACKED",
  "OUT_FOR_DELIVERY",
  "READY_FOR_PICKUP",
  "DELIVERED",
  "DISPUTED",
] as const;

export async function findOrCreateUserByPhone(db: Db, phone: NgPhone, now = new Date()) {
  const user = await db.user.upsert({
    where: { phone },
    update: { lastLoginAt: now },
    create: { phone, lastLoginAt: now },
    select: { id: true, status: true, privacyConsentAt: true, name: true, roles: true },
  });
  return user;
}

export const onboardingSchema = z
  .object({
    name: z.string().trim().min(2, "Enter your name").max(60),
    homeCampusId: z.string().min(1, "Choose your campus"),
    consent: z.literal(true, { error: "You need to accept the privacy notice to continue" }),
    becomeSupplier: z.boolean().default(false),
    becomeReseller: z.boolean().default(false),
    businessName: z
      .string()
      .trim()
      .max(60)
      .refine((v) => !hasContactDetails(v), "Leave phone numbers, account numbers and links out of the name")
      .optional(),
    storeName: z
      .string()
      .trim()
      .max(60)
      .refine((v) => !hasContactDetails(v), "Leave phone numbers, account numbers and links out of the name")
      .optional(),
    storeSlug: z.string().trim().max(30).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.becomeSupplier && (!v.businessName || v.businessName.length < 2)) {
      ctx.addIssue({ code: "custom", path: ["businessName"], message: "Enter your business name" });
    }
    if (v.becomeReseller) {
      if (!v.storeName || v.storeName.length < 2) {
        ctx.addIssue({ code: "custom", path: ["storeName"], message: "Enter a name for your store" });
      }
      const check = checkStoreSlug(v.storeSlug ?? "");
      if (!check.ok) {
        ctx.addIssue({
          code: "custom",
          path: ["storeSlug"],
          message: check.reason === "reserved" ? "That link is reserved, try another" : "Use 3–30 lowercase letters, numbers or hyphens",
        });
      }
    }
  });

export type OnboardingInput = z.input<typeof onboardingSchema>;

/**
 * Saves profile + consent and grants the self-service roles the user picked. Safe to call again later
 * to add a role (existing profiles are kept).
 */
export async function completeOnboarding(db: Db, userId: string, raw: OnboardingInput, opts: { consentVersion: string; now?: Date }) {
  const input = onboardingSchema.parse(raw);
  const now = opts.now ?? new Date();

  const campus = await db.campus.findFirst({ where: { id: input.homeCampusId, isActive: true }, select: { id: true } });
  if (!campus) throw new AppError("invalid_campus", "Choose a campus from the list");

  return db.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { roles: true, supplierProfile: { select: { id: true } }, resellerProfile: { select: { id: true } } },
    });
    const roles = new Set(user.roles);

    if (input.becomeSupplier && !user.supplierProfile) {
      const base = slugify(input.businessName!) || "supplier";
      const profile = await tx.supplierProfile.create({
        data: {
          userId,
          businessName: input.businessName!,
          slug: await uniqueSupplierSlug(tx as unknown as Db, base),
          campusId: campus.id,
        },
      });
      await ensureDefaultDeliveryRates(tx, profile.id, campus.id);
      roles.add("SUPPLIER");
    }

    if (input.becomeReseller && !user.resellerProfile) {
      const slug = checkStoreSlug(input.storeSlug!);
      if (!slug.ok) throw new AppError("invalid_store_slug", "Store link is not valid");
      const taken = await tx.storefront.findUnique({ where: { slug: slug.slug }, select: { id: true } });
      if (taken) throw new AppError("store_slug_taken", "That store link is taken, try another", 409, { field: "storeSlug" });
      await tx.resellerProfile.create({
        data: {
          userId,
          displayName: input.name,
          storefronts: { create: { slug: slug.slug, name: input.storeName!, campusId: campus.id } },
        },
      });
      roles.add("RESELLER");
    }

    return tx.user.update({
      where: { id: userId },
      data: {
        name: input.name,
        homeCampusId: campus.id,
        privacyConsentAt: now,
        privacyConsentVersion: opts.consentVersion,
        roles: [...roles],
      },
      select: { id: true, roles: true },
    });
  });
}

async function uniqueSupplierSlug(db: Db, base: string): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const candidate = i === 0 ? base : `${base}-${randomShortCode(4).toLowerCase()}`;
    const exists = await db.supplierProfile.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!exists) return candidate;
  }
  throw new AppError("slug_unavailable", "Could not create a unique business link, try a different name");
}

export async function setLocale(db: Db, userId: string, locale: "en" | "pcm") {
  await db.user.update({ where: { id: userId }, data: { locale } });
}

/**
 * NDPA account deletion. Personal data is removed or replaced; orders and ledger entries are kept
 * (anonymised) because financial records must be retained. Refused while orders are in progress
 * or money is still owed to the user.
 */
export async function deleteAccount(db: Db, userId: string, opts: { now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      phone: true,
      status: true,
      supplierProfile: { select: { id: true } },
      resellerProfile: { select: { id: true, storefronts: { select: { id: true } } } },
    },
  });
  if (!user || user.status === "DELETED") throw new AppError("not_found", "Account not found", 404);

  const openOrders = await db.order.count({
    where: {
      status: { in: [...ACTIVE_ORDER_STATUSES] },
      OR: [
        ...(user.supplierProfile ? [{ supplierId: user.supplierProfile.id }] : []),
        ...(user.resellerProfile ? [{ resellerId: user.resellerProfile.id }] : []),
      ],
    },
  });
  if ((user.supplierProfile || user.resellerProfile) && openOrders > 0) {
    throw new AppError("orders_in_progress", "Finish or cancel your open orders before deleting your account", 409, { openOrders });
  }

  const balances = await db.ledgerEntry.groupBy({
    by: ["accountId"],
    where: { account: { userId, type: { in: ["SUPPLIER_BALANCE", "RESELLER_BALANCE"] } } },
    _sum: { amountKobo: true },
  });
  // Checked per account, so a reseller balance can't hide pay-on-delivery debt on a supplier balance.
  // Balance accounts are liabilities: a credit (negative sum) means we owe the user money.
  for (const b of balances) {
    const owedToUser = -koboFromDb(b._sum?.amountKobo);
    if (owedToUser > 0) {
      throw new AppError("balance_not_settled", "Withdraw your remaining balance before deleting your account", 409, { owedKobo: owedToUser });
    }
    if (owedToUser < 0) {
      throw new AppError("debt_not_settled", "Settle what you owe from pay-on-delivery orders before deleting your account", 409, { owesKobo: -owedToUser });
    }
  }

  const tombstone = `deleted:${user.id}`;
  await db.$transaction(async (tx) => {
    await tx.session.deleteMany({ where: { userId } });
    await tx.otpChallenge.deleteMany({ where: { phone: user.phone } });
    await tx.notification.deleteMany({ where: { userId } });
    await tx.bankAccount.deleteMany({ where: { userId } });
    await tx.studentVerification.deleteMany({ where: { userId } });
    await tx.kycCheck.deleteMany({ where: { userId } });
    if (user.supplierProfile) {
      await tx.product.updateMany({ where: { supplierId: user.supplierProfile.id }, data: { status: "REMOVED" } });
      await tx.supplierProfile.update({
        where: { id: user.supplierProfile.id },
        data: { businessName: "Deleted supplier", description: null, dispatchLocation: null, isPaused: true, slug: `deleted-${user.supplierProfile.id}` },
      });
    }
    if (user.resellerProfile) {
      for (const s of user.resellerProfile.storefronts) {
        await tx.storefront.update({
          where: { id: s.id },
          data: { name: "Closed store", tagline: null, isPaused: true, slug: `deleted-${s.id}` },
        });
      }
      await tx.resellerProfile.update({ where: { id: user.resellerProfile.id }, data: { displayName: "Deleted reseller" } });
    }
    await tx.runnerProfile.updateMany({ where: { userId }, data: { isAvailable: false, isApproved: false } });
    await tx.user.update({
      where: { id: userId },
      data: {
        phone: tombstone,
        name: null,
        email: null,
        roles: [],
        homeCampusId: null,
        isVerifiedStudent: false,
        status: "DELETED",
        deletedAt: now,
      },
    });
    await tx.auditLog.create({ data: { actorUserId: userId, action: "account.deleted", entityType: "User", entityId: userId } });
  });
  await revokeAllSessions(db, userId);
}
