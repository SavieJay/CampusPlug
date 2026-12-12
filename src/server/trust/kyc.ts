import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { hmac } from "@/lib/crypto";
import { namesMatch } from "@/lib/names";
import { audit } from "@/server/admin/audit";
import type { Db, DbLike } from "@/server/db";
import { AppError } from "@/server/errors";
import { KycProviderError, type KycProvider } from "@/server/providers/kyc";

/**
 * Identity checks for suppliers (PLAN §2, DECISIONS D65), needed before supplier earnings can be withdrawn
 * (D57). The supplier gives a BVN or NIN; only an HMAC of it and its last 4 digits are kept. The provider
 * says whose number it is; it verifies the supplier if the name matches the one on their account. Anything
 * the provider can't settle, or a name that doesn't match, waits for an admin. One number verifies one
 * account only. Resellers don't need to verify (their earnings are small margins; revisit with volume).
 */
export type KycDeps = { db: Db; provider: KycProvider; secret: string; now?: () => Date };

/** Checks one supplier can start per day (each costs money with a real provider). */
export const KYC_CHECKS_PER_DAY = 3;

export const kycInput = z
  .object({
    idType: z.enum(["BVN", "NIN"], { message: "Choose BVN or NIN" }),
    idNumber: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s/g, ""))
      .pipe(z.string().regex(/^\d{11}$/, "Enter the 11-digit number")),
  })
  .strict();

export function kycNumberHash(secret: string, idType: string, idNumber: string) {
  return hmac(secret, "kyc-id", `${idType}:${idNumber}`);
}

export async function kycOverview(db: DbLike, userId: string) {
  const [profile, last] = await Promise.all([
    db.supplierProfile.findUnique({ where: { userId }, select: { kycStatus: true } }),
    db.kycCheck.findFirst({ where: { userId }, orderBy: { createdAt: "desc" }, select: { idType: true, idNumberLast4: true, status: true, failureReason: true, createdAt: true, verifiedAt: true } }),
  ]);
  return { status: profile?.kycStatus ?? "NOT_STARTED", last };
}

export async function submitKyc(deps: KycDeps, user: { id: string; name: string | null }, raw: z.input<typeof kycInput>) {
  const { db } = deps;
  const input = kycInput.parse(raw);
  const now = deps.now?.() ?? new Date();
  const profile = await db.supplierProfile.findUnique({ where: { userId: user.id }, select: { id: true, kycStatus: true } });
  if (!profile) throw new AppError("forbidden", "Only suppliers verify their identity here", 403);
  if (profile.kycStatus === "VERIFIED") throw new AppError("conflict", "You're already verified.", 409);
  if (profile.kycStatus === "PENDING") throw new AppError("conflict", "We're still checking your last details. We'll text you when it's done.", 409);
  const today = await db.kycCheck.count({ where: { userId: user.id, createdAt: { gte: new Date(now.getTime() - 86_400_000) } } });
  if (today >= KYC_CHECKS_PER_DAY) throw new AppError("rate_limited", "You've tried a few times today. Try again tomorrow, or contact support.", 429);

  const idNumberHash = kycNumberHash(deps.secret, input.idType, input.idNumber);
  const base = { userId: user.id, idType: input.idType, idNumberHash, idNumberLast4: input.idNumber.slice(-4), provider: deps.provider.name };

  const takenByOther = await db.kycCheck.findFirst({ where: { idNumberHash, status: "VERIFIED", userId: { not: user.id } }, select: { id: true } });
  if (takenByOther) {
    await record({ ...base, status: "REJECTED", failureReason: "This number is already verified on another account" });
    return { status: "REJECTED" as const, reason: "This number is already verified on another account. Contact support if it's yours." };
  }

  let lookup;
  try {
    lookup = await deps.provider.lookup({ idType: input.idType, idNumber: input.idNumber, fullName: user.name ?? "", reference: `${profile.id}-${now.getTime()}` });
  } catch (err) {
    if (err instanceof KycProviderError) throw new AppError("provider_unavailable", "We couldn't check that just now. Please try again.", 502);
    throw err;
  }
  if (lookup.status === "not_found") {
    await record({ ...base, providerRef: lookup.providerRef, status: "REJECTED", failureReason: `No ${input.idType} record for that number` });
    return { status: "REJECTED" as const, reason: `We couldn't find a ${input.idType} with that number. Check it and try again.` };
  }
  if (lookup.status === "found" && namesMatch(user.name ?? "", lookup.nameOnRecord)) {
    const ok = await record({ ...base, providerRef: lookup.providerRef, status: "VERIFIED", matchedName: lookup.nameOnRecord, verifiedAt: now });
    if (ok) return { status: "VERIFIED" as const, reason: null };
    return { status: "REJECTED" as const, reason: "This number is already verified on another account. Contact support if it's yours." };
  }
  // Can't be settled automatically: the provider can't say, or the name is different. An admin decides.
  await record({
    ...base,
    providerRef: lookup.providerRef,
    status: "PENDING",
    matchedName: lookup.status === "found" ? lookup.nameOnRecord : null,
    failureReason: lookup.status === "found" ? "The name on the record is different from the account's" : null,
  });
  return { status: "PENDING" as const, reason: null };

  /** Saves the check and the supplier's status together. False if the number was verified elsewhere meanwhile. */
  async function record(data: Prisma.KycCheckUncheckedCreateInput) {
    try {
      await db.$transaction([
        db.kycCheck.create({ data }),
        db.supplierProfile.update({ where: { id: profile!.id }, data: { kycStatus: data.status } }),
      ]);
      return true;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        await db.$transaction([
          db.kycCheck.create({ data: { ...data, status: "REJECTED", verifiedAt: null, failureReason: "This number is already verified on another account" } }),
          db.supplierProfile.update({ where: { id: profile!.id }, data: { kycStatus: "REJECTED" } }),
        ]);
        return false;
      }
      throw err;
    }
  }
}

// ───────────────────────────── Admin ─────────────────────────────

export async function pendingKycChecks(db: DbLike) {
  return db.kycCheck.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "asc" },
    take: 50,
    select: {
      id: true,
      idType: true,
      idNumberLast4: true,
      matchedName: true,
      failureReason: true,
      provider: true,
      createdAt: true,
      user: { select: { id: true, name: true, phone: true, supplierProfile: { select: { businessName: true } } } },
    },
  });
}

export const kycDecisionInput = z.object({ decision: z.enum(["approve", "reject"]), reason: z.string().trim().max(200).optional() }).strict();

export async function decideKyc(db: Db, adminId: string, checkId: string, raw: z.input<typeof kycDecisionInput>, now = new Date()) {
  const input = kycDecisionInput.parse(raw);
  if (input.decision === "reject" && (!input.reason || input.reason.length < 3)) {
    throw new AppError("validation_failed", "Say why, for the supplier", 422, { fields: { reason: "Say why, for the supplier" } });
  }
  try {
    return await db.$transaction(async (tx) => {
      const check = await tx.kycCheck.findUnique({ where: { id: checkId }, select: { id: true, userId: true, status: true, matchedName: true, user: { select: { name: true } } } });
      if (!check) throw new AppError("not_found", "Check not found", 404);
      if (check.status !== "PENDING") throw new AppError("conflict", "This check has already been decided.", 409);
      const status = input.decision === "approve" ? ("VERIFIED" as const) : ("REJECTED" as const);
      await tx.kycCheck.update({
        where: { id: check.id },
        data: {
          status,
          verifiedAt: status === "VERIFIED" ? now : null,
          failureReason: status === "REJECTED" ? input.reason : null,
          // The name the admin approved is the one supplier payouts are checked against (D72): the record's name if
          // the provider found one, else the name on the account when the admin looked.
          ...(status === "VERIFIED" ? { matchedName: check.matchedName ?? check.user.name } : {}),
        },
      });
      await tx.supplierProfile.updateMany({ where: { userId: check.userId }, data: { kycStatus: status } });
      await audit(tx, adminId, `kyc.${input.decision}`, { type: "KycCheck", id: check.id }, input.reason ? { reason: input.reason } : undefined);
      return { status, userId: check.userId };
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new AppError("conflict", "This number is already verified on another account.", 409);
    }
    throw err;
  }
}
