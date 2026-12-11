import { afterAll, describe, expect, it } from "vitest";
import { adminOverview, applyAsRunner, decideRunner, saveBoostPlan, saveCampus, savePlace, updatePlatformConfig, userAction } from "@/server/admin/admin";
import { browseCatalogue } from "@/server/catalogue/browse";
import { createDbClient } from "@/server/db";
import { endPauses } from "@/server/jobs";
import { checkoutContext } from "@/server/orders/checkout";
import { orderForTracking } from "@/server/orders/tracking";
import { MockPaymentGateway } from "@/server/providers/payments/mock";
import { MockKycProvider } from "@/server/providers/kyc/mock";
import { publicProduct, publicStorefront } from "@/server/storefront/public";
import { decideKyc, KYC_CHECKS_PER_DAY, kycNumberHash, submitKyc, type KycDeps } from "@/server/trust/kyc";
import { decideListing, decideReports, fileReport, REPORTS_PER_HOUR, reinstateStore } from "@/server/trust/moderation";
import { setShopPause } from "@/server/trust/pause";
import { rateOrder, RATING_WINDOW_DAYS } from "@/server/trust/ratings";
import { createSupplier, createUser, uniqueSuffix } from "../support/factories";
import { orderKit } from "../support/orders";

const db = createDbClient();
const secret = process.env.AUTH_SECRET!;
const kit = orderKit(db, new MockPaymentGateway(secret), secret);
const { shop } = kit;
const kyc: KycDeps = { db, provider: new MockKycProvider(), secret };
const DAY = 86_400_000;
afterAll(() => db.$disconnect());

async function newAdmin() {
  const u = await createUser(db, { name: "Ada Admin" });
  return db.user.update({ where: { id: u.id }, data: { roles: ["ADMIN"] } });
}

/** A random 11-digit number that doesn't end in one of the mock's special endings. */
function idNumber(ending = "") {
  const digits = `3${Date.now()}${Math.floor(Math.random() * 1e6)}`.slice(-11).replace(/(0000|1111|2222)$/, "3456");
  return ending ? `${digits.slice(0, 11 - ending.length)}${ending}` : digits;
}

describe("ratings (D61)", () => {
  it("one rating per completed order counts for the store and the supplier", async () => {
    const s = await shop();
    const { order } = await kit.completed(s);
    await rateOrder(db, order.trackingToken, { stars: 4, comment: "Fresh and crunchy" });
    const ratings = await db.rating.findMany({ where: { orderId: order.id } });
    expect(ratings.map((r) => [r.targetType, r.stars, r.comment]).sort()).toEqual([
      ["RESELLER", 4, "Fresh and crunchy"],
      ["SUPPLIER", 4, "Fresh and crunchy"],
    ]);
    expect(await db.supplierProfile.findUniqueOrThrow({ where: { id: s.supplier.id } })).toMatchObject({ ratingSum: 4, ratingCount: 1 });
    expect(await db.resellerProfile.findUniqueOrThrow({ where: { id: s.reseller.id } })).toMatchObject({ ratingSum: 4, ratingCount: 1 });
    // Twice is refused and counts nothing more.
    await expect(rateOrder(db, order.trackingToken, { stars: 1 })).rejects.toMatchObject({ status: 409, code: "already_rated" });
    expect(await db.supplierProfile.findUniqueOrThrow({ where: { id: s.supplier.id } })).toMatchObject({ ratingSum: 4, ratingCount: 1 });
    const tracked = await orderForTracking(db, order.trackingToken, secret);
    expect(tracked?.rating).toMatchObject({ canRate: false, rated: { stars: 4 } });

    // The store page shows it.
    const store = await publicStorefront(db, s.store.slug);
    expect(store?.rating).toEqual({ average: 4, count: 1 });
  });

  it("not before completion, nor after the window", async () => {
    const s = await shop();
    const { order } = await kit.delivered(s);
    await expect(rateOrder(db, order.trackingToken, { stars: 5 })).rejects.toMatchObject({ status: 409 });
    const done = await kit.completed(s);
    const later = new Date(done.order.completedAt!.getTime() + (RATING_WINDOW_DAYS + 1) * DAY);
    await expect(rateOrder(db, done.order.trackingToken, { stars: 5 }, later)).rejects.toMatchObject({ code: "rating_window_closed" });
    await expect(rateOrder(db, done.order.trackingToken, { stars: 6 })).rejects.toThrow();
  });
});

describe("supplier verification (D65)", () => {
  async function supplierNamed(name: string) {
    const { user } = await createSupplier(db);
    return db.user.update({ where: { id: user.id }, data: { name } });
  }

  it("a matching record verifies at once; only a hash and the last 4 digits are kept", async () => {
    const u = await supplierNamed("Titi Adebayo");
    const number = idNumber();
    expect(await submitKyc(kyc, u, { idType: "BVN", idNumber: number })).toEqual({ status: "VERIFIED", reason: null });
    expect((await db.supplierProfile.findUniqueOrThrow({ where: { userId: u.id } })).kycStatus).toBe("VERIFIED");
    const check = await db.kycCheck.findFirstOrThrow({ where: { userId: u.id } });
    expect(check).toMatchObject({ status: "VERIFIED", idNumberLast4: number.slice(-4), idNumberHash: kycNumberHash(secret, "BVN", number), matchedName: "TITI ADEBAYO" });
    expect(JSON.stringify(check)).not.toContain(number);
    await expect(submitKyc(kyc, u, { idType: "BVN", idNumber: number })).rejects.toMatchObject({ status: 409 });

    // The same number can't verify a second account.
    const other = await supplierNamed("Titi Adebayo");
    expect(await submitKyc(kyc, other, { idType: "BVN", idNumber: number })).toMatchObject({ status: "REJECTED", reason: expect.stringMatching(/another account/) });
  });

  it("a different name or an unsure provider goes to an admin; no record is rejected", async () => {
    const admin = await newAdmin();
    const mismatch = await supplierNamed("Titi Adebayo");
    expect(await submitKyc(kyc, mismatch, { idType: "NIN", idNumber: idNumber("1111") })).toEqual({ status: "PENDING", reason: null });
    const pending = await db.kycCheck.findFirstOrThrow({ where: { userId: mismatch.id } });
    expect(pending).toMatchObject({ status: "PENDING", matchedName: "CHUKWUEMEKA OBI" });
    await expect(submitKyc(kyc, mismatch, { idType: "NIN", idNumber: idNumber() })).rejects.toMatchObject({ status: 409 });
    await expect(decideKyc(db, admin.id, pending.id, { decision: "reject" })).rejects.toMatchObject({ status: 422 });
    await decideKyc(db, admin.id, pending.id, { decision: "reject", reason: "Name doesn't match the account" });
    expect((await db.supplierProfile.findUniqueOrThrow({ where: { userId: mismatch.id } })).kycStatus).toBe("REJECTED");
    await expect(decideKyc(db, admin.id, pending.id, { decision: "approve" })).rejects.toMatchObject({ status: 409 });

    const manual = await supplierNamed("Kemi Okafor");
    expect((await submitKyc(kyc, manual, { idType: "BVN", idNumber: idNumber("2222") })).status).toBe("PENDING");
    const check = await db.kycCheck.findFirstOrThrow({ where: { userId: manual.id } });
    await decideKyc(db, admin.id, check.id, { decision: "approve" });
    expect((await db.supplierProfile.findUniqueOrThrow({ where: { userId: manual.id } })).kycStatus).toBe("VERIFIED");
    expect(await db.auditLog.count({ where: { actorUserId: admin.id, action: { in: ["kyc.approve", "kyc.reject"] } } })).toBe(2);

    const none = await supplierNamed("Tunde Bello");
    expect(await submitKyc(kyc, none, { idType: "BVN", idNumber: idNumber("0000") })).toMatchObject({ status: "REJECTED" });
  });

  it(`at most ${KYC_CHECKS_PER_DAY} checks a day; resellers can't`, async () => {
    const u = await supplierNamed("Tunde Bello");
    for (let i = 0; i < KYC_CHECKS_PER_DAY; i++) await submitKyc(kyc, u, { idType: "BVN", idNumber: idNumber("0000") });
    await expect(submitKyc(kyc, u, { idType: "BVN", idNumber: idNumber() })).rejects.toMatchObject({ status: 429 });
    const reseller = await createUser(db);
    await expect(submitKyc(kyc, reseller, { idType: "BVN", idNumber: idNumber() })).rejects.toMatchObject({ status: 403 });
  });
});

describe("reports and moderation (D63)", () => {
  it("anyone can report a listing; repeats from the same person are folded, and it's rate limited", async () => {
    const s = await shop();
    const deps = { db, secret };
    const ip = `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    const first = await fileReport(deps, { userId: null, phone: null, ip }, { store: s.store.slug, code: s.code, reason: "COUNTERFEIT" });
    expect(first.duplicate).toBe(false);
    expect(await fileReport(deps, { userId: null, phone: null, ip }, { store: s.store.slug, code: s.code, reason: "SCAM" })).toEqual({ id: first.id, duplicate: true });
    const row = await db.report.findUniqueOrThrow({ where: { id: first.id } });
    expect(row).toMatchObject({ productId: s.product.id, storefrontId: null, status: "OPEN" });
    expect(row.reporterIpHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.reporterIpHash).not.toContain(ip);

    await expect(fileReport(deps, { userId: null, phone: null, ip }, { store: s.store.slug, code: "ZZZZ9999", reason: "SCAM" })).rejects.toMatchObject({ status: 404 });
    // Report the store itself, then hit the hourly limit.
    await fileReport(deps, { userId: null, phone: null, ip }, { store: s.store.slug, reason: "OFFENSIVE" });
    for (let i = 2; i < REPORTS_PER_HOUR; i++) {
      const other = await shop();
      await fileReport(deps, { userId: null, phone: null, ip }, { store: other.store.slug, reason: "OTHER" });
    }
    await expect(fileReport(deps, { userId: null, phone: null, ip }, { store: s.store.slug, reason: "DRUGS", details: "again" })).rejects.toMatchObject({ status: 429 });
  });

  it("removing a listing closes its reports and takes it out of the store and the catalogue", async () => {
    const s = await shop();
    const admin = await newAdmin();
    const reporter = await createUser(db);
    await fileReport({ db, secret }, { userId: reporter.id, phone: reporter.phone, ip: null }, { store: s.store.slug, code: s.code, reason: "EXAM_MATERIALS" });
    await fileReport({ db, secret }, { userId: null, phone: null, ip: "10.1.2.3" }, { store: s.store.slug, code: s.code, reason: "EXAM_MATERIALS" });
    const { closed } = await decideReports(db, admin.id, { target: "product", id: s.product.id, decision: "remove_product", note: "Exam questions aren't allowed" });
    expect(closed).toBe(2);
    expect(await db.product.findUniqueOrThrow({ where: { id: s.product.id } })).toMatchObject({ status: "REMOVED", moderationNote: "Exam questions aren't allowed" });
    expect(await db.report.count({ where: { productId: s.product.id, status: "ACTIONED", handledById: admin.id } })).toBe(2);
    expect(await publicProduct(db, s.store.slug, s.code)).toMatchObject({ available: false });
    expect(await checkoutContext(db, s.store.slug, s.code)).toBeNull();
    // Only a product can be removed; only a store taken down.
    await expect(decideReports(db, admin.id, { target: "store", id: s.store.id, decision: "remove_product", note: "nope" })).rejects.toMatchObject({ status: 422 });
  });

  it("taking a store down hides it and stops checkout until it's reinstated", async () => {
    const s = await shop();
    const admin = await newAdmin();
    await fileReport({ db, secret }, { userId: null, phone: null, ip: "10.4.5.6" }, { store: s.store.slug, reason: "SCAM" });
    expect(await publicStorefront(db, s.store.slug)).not.toBeNull();
    await decideReports(db, admin.id, { target: "store", id: s.store.id, decision: "suspend_store", note: "Taking payment outside the app" });
    expect(await db.storefront.findUniqueOrThrow({ where: { id: s.store.id } })).toMatchObject({ suspendedAt: expect.any(Date), suspendedReason: "Taking payment outside the app" });
    expect(await publicStorefront(db, s.store.slug)).toBeNull();
    expect(await publicProduct(db, s.store.slug, s.code)).toBeNull();
    expect(await checkoutContext(db, s.store.slug, s.code)).toBeNull();
    await expect(kit.placed(s)).rejects.toMatchObject({ status: 404 });

    await reinstateStore(db, admin.id, s.store.id);
    expect(await publicStorefront(db, s.store.slug)).not.toBeNull();
    await expect(reinstateStore(db, admin.id, s.store.id)).rejects.toMatchObject({ status: 404 });
    expect(await db.auditLog.count({ where: { actorUserId: admin.id, action: { in: ["report.suspend_store", "store.reinstated"] } } })).toBe(2);
  });

  it("dismissing closes the reports and changes nothing else", async () => {
    const s = await shop();
    const admin = await newAdmin();
    await fileReport({ db, secret }, { userId: null, phone: null, ip: "10.7.7.7" }, { store: s.store.slug, code: s.code, reason: "OTHER" });
    await decideReports(db, admin.id, { target: "product", id: s.product.id, decision: "dismiss", note: "Normal snacks" });
    expect((await db.product.findUniqueOrThrow({ where: { id: s.product.id } })).status).toBe("ACTIVE");
    expect(await db.report.findFirstOrThrow({ where: { productId: s.product.id } })).toMatchObject({ status: "DISMISSED", actionNote: "Dismissed: Normal snacks" });
  });

  it("listings held for review are approved or rejected with a note", async () => {
    const s = await shop();
    const admin = await newAdmin();
    await db.product.update({ where: { id: s.product.id }, data: { status: "PENDING_REVIEW" } });
    await expect(decideListing(db, admin.id, s.product.id, { decision: "reject" })).rejects.toMatchObject({ status: 422 });
    expect(await decideListing(db, admin.id, s.product.id, { decision: "approve" })).toEqual({ status: "ACTIVE" });
    await expect(decideListing(db, admin.id, s.product.id, { decision: "approve" })).rejects.toMatchObject({ status: 409 });
    await db.product.update({ where: { id: s.product.id }, data: { status: "PENDING_REVIEW" } });
    await decideListing(db, admin.id, s.product.id, { decision: "reject", note: "Photos show a different product" });
    expect(await db.product.findUniqueOrThrow({ where: { id: s.product.id } })).toMatchObject({ status: "REMOVED", moderationNote: "Photos show a different product" });
  });
});

describe("store pause (D64)", () => {
  it("a supplier pauses until a date; their products leave the catalogue and the job reopens the shop", async () => {
    const s = await shop();
    const now = new Date("2026-12-11T10:00:00Z");
    await expect(setShopPause(db, s.supplierUser.id, { isPaused: true, reopenOn: "2026-12-11" }, now)).rejects.toMatchObject({ status: 422 });
    await expect(setShopPause(db, s.supplierUser.id, { isPaused: true, reopenOn: "2027-06-01" }, now)).rejects.toMatchObject({ status: 422 });
    const set = await setShopPause(db, s.supplierUser.id, { isPaused: true, pauseMessage: "Back after exams", reopenOn: "2026-12-20" }, now);
    expect(set.pausedUntil?.toISOString()).toBe("2026-12-19T23:00:00.000Z");
    expect(await db.supplierProfile.findUniqueOrThrow({ where: { id: s.supplier.id } })).toMatchObject({ isPaused: true, pauseMessage: "Back after exams" });
    const listed = await browseCatalogue(db, {
      query: { q: s.product.title, categoryId: null, campusId: null, payOnDelivery: false, sort: "newest", page: 1 },
      storefrontId: s.store.id,
    });
    expect(listed.items.map((i) => i.id)).not.toContain(s.product.id);

    expect(await endPauses(db, new Date("2026-12-19T22:59:00Z"))).toBeGreaterThanOrEqual(0);
    expect((await db.supplierProfile.findUniqueOrThrow({ where: { id: s.supplier.id } })).isPaused).toBe(true);
    await endPauses(db, new Date("2026-12-19T23:00:00Z"));
    expect(await db.supplierProfile.findUniqueOrThrow({ where: { id: s.supplier.id } })).toMatchObject({ isPaused: false, pausedUntil: null, pauseMessage: null });

    // Paused with no date stays paused until switched back.
    await setShopPause(db, s.supplierUser.id, { isPaused: true, reopenOn: "" }, now);
    await endPauses(db, new Date("2030-01-01T00:00:00Z"));
    expect((await db.supplierProfile.findUniqueOrThrow({ where: { id: s.supplier.id } })).isPaused).toBe(true);
    await setShopPause(db, s.supplierUser.id, { isPaused: false }, now);
    expect((await db.supplierProfile.findUniqueOrThrow({ where: { id: s.supplier.id } })).isPaused).toBe(false);

    await expect(setShopPause(db, s.user.id, { isPaused: true })).rejects.toMatchObject({ status: 403 });
  });
});

describe("admin actions (D66)", () => {
  it("settings changes are audited and only what changed is recorded", async () => {
    const admin = await newAdmin();
    const before = await db.platformConfig.findUniqueOrThrow({ where: { id: 1 } });
    const form = (over: Record<string, unknown> = {}) => ({
      platformFeePercent: String(before.platformFeeBps / 100),
      minPayout: String(before.minPayoutKobo / 100),
      autoCompleteHours: before.autoCompleteHours,
      acceptTimeoutHours: before.acceptTimeoutHours,
      disputeWindowHours: before.disputeWindowHours,
      paymentTimeoutMinutes: before.paymentTimeoutMinutes,
      maxOrder: String(before.maxOrderKobo / 100),
      podEnabled: before.podEnabled,
      podMaxOrder: String(before.podMaxOrderKobo / 100),
      podTrustedMinOrders: before.podTrustedMinOrders,
      podMaxSupplierDebt: String(before.podMaxSupplierDebtKobo / 100),
      boostSlotsPerPage: before.boostSlotsPerPage,
      ...over,
    });
    try {
      expect(await updatePlatformConfig(db, admin.id, form())).toEqual({ changed: 0 });
      expect(await updatePlatformConfig(db, admin.id, form({ disputeWindowHours: 72, platformFeePercent: "7.5" }))).toMatchObject({ changed: 2 });
      expect(await db.platformConfig.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject({ disputeWindowHours: 72, platformFeeBps: 750 });
      const log = await db.auditLog.findFirstOrThrow({ where: { actorUserId: admin.id, action: "config.update" } });
      expect(log.meta).toEqual({ disputeWindowHours: { from: before.disputeWindowHours, to: 72 }, platformFeeBps: { from: before.platformFeeBps, to: 750 } });
      await expect(updatePlatformConfig(db, admin.id, form({ platformFeePercent: "101" }))).rejects.toThrow();
      await expect(updatePlatformConfig(db, admin.id, { ...form(), extra: 1 })).rejects.toThrow();
    } finally {
      await updatePlatformConfig(db, admin.id, form());
    }
  });

  it("boost plans, campuses and places are created and edited, never deleted", async () => {
    const admin = await newAdmin();
    const plan = await saveBoostPlan(db, admin.id, null, { name: `Weekend ${uniqueSuffix()}`, durationHours: 48, price: "1,500", isActive: false, sortOrder: 99 });
    await saveBoostPlan(db, admin.id, plan.id, { name: "Weekend boost", durationHours: 72, price: "2000", isActive: false, sortOrder: 99 });
    expect(await db.boostPlan.findUniqueOrThrow({ where: { id: plan.id } })).toMatchObject({ durationHours: 72, priceKobo: 200_000 });
    await expect(saveBoostPlan(db, admin.id, "nope", { name: "X plan", durationHours: 1, price: "1", isActive: false, sortOrder: 0 })).rejects.toMatchObject({ status: 404 });

    const short = `T${uniqueSuffix()}`.slice(0, 12);
    const campus = await saveCampus(db, admin.id, null, { name: "Test University", shortName: short, city: "Ibadan", state: "Oyo", isActive: false, defaultPickupFee: "0", defaultDeliveryFee: "300" });
    expect(await db.campus.findUniqueOrThrow({ where: { id: campus.id } })).toMatchObject({ slug: short.toLowerCase(), defaultDeliveryFeeKobo: 30_000, isActive: false });
    const hostel = await savePlace(db, admin.id, campus.id, null, { kind: "hostel", name: "Queens Hall", isActive: true });
    await expect(savePlace(db, admin.id, campus.id, null, { kind: "hostel", name: "Queens Hall", isActive: true })).rejects.toMatchObject({ status: 422 });
    await savePlace(db, admin.id, campus.id, hostel.id, { kind: "hostel", name: "Queens Hall", isActive: false });
    expect((await db.hostel.findUniqueOrThrow({ where: { id: hostel.id } })).isActive).toBe(false);
    expect(await db.auditLog.count({ where: { actorUserId: admin.id } })).toBe(5);

    // Leave the shared test database's reference data as seeded (other files count plans and campuses).
    await db.boostPlan.delete({ where: { id: plan.id } });
    await db.hostel.delete({ where: { id: hostel.id } });
    await db.campus.delete({ where: { id: campus.id } });
  });

  it("suspending a user signs them out; admins and yourself can't be suspended here", async () => {
    const admin = await newAdmin();
    const other = await newAdmin();
    const u = await createUser(db);
    await db.session.create({ data: { userId: u.id, tokenHash: `t${uniqueSuffix()}`, expiresAt: new Date(Date.now() + DAY) } });
    await expect(userAction(db, admin.id, u.id, { action: "suspend" })).rejects.toMatchObject({ status: 422 });
    await userAction(db, admin.id, u.id, { action: "suspend", reason: "Scamming buyers" });
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).status).toBe("SUSPENDED");
    expect(await db.session.count({ where: { userId: u.id } })).toBe(0);
    await userAction(db, admin.id, u.id, { action: "reactivate" });
    await userAction(db, admin.id, u.id, { action: "verify_student" });
    expect(await db.user.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({ status: "ACTIVE", isVerifiedStudent: true });
    await expect(userAction(db, admin.id, other.id, { action: "suspend", reason: "Testing" })).rejects.toMatchObject({ status: 409 });
    await expect(userAction(db, admin.id, admin.id, { action: "verify_student" })).rejects.toMatchObject({ status: 409 });
  });

  it("runner applications: approval gives the RUNNER role", async () => {
    const admin = await newAdmin();
    const u = await createUser(db);
    expect(await applyAsRunner(db, u)).toEqual({ status: "pending" });
    expect(await applyAsRunner(db, u)).toEqual({ status: "pending" });
    const profile = await db.runnerProfile.findUniqueOrThrow({ where: { userId: u.id } });
    await decideRunner(db, admin.id, profile.id, { decision: "approve" });
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).roles).toContain("RUNNER");
    expect(await applyAsRunner(db, u)).toEqual({ status: "approved" });
    await expect(decideRunner(db, admin.id, profile.id, { decision: "reject" })).rejects.toMatchObject({ status: 409 });

    const v = await createUser(db);
    await applyAsRunner(db, v);
    await decideRunner(db, admin.id, (await db.runnerProfile.findUniqueOrThrow({ where: { userId: v.id } })).id, { decision: "reject" });
    expect(await db.runnerProfile.findUnique({ where: { userId: v.id } })).toBeNull();
  });

  it("the overview counts GMV from completed orders", async () => {
    const s = await shop();
    const before = await adminOverview(db);
    await kit.completed(s);
    const after = await adminOverview(db);
    expect(after.gmv.allTime.gmvKobo - before.gmv.allTime.gmvKobo).toBe(450_000);
    expect(after.gmv.allTime.orders - before.gmv.allTime.orders).toBe(1);
  });
});
