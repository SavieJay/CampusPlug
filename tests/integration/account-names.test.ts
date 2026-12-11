import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { requestOtp } from "@/server/auth/otp";
import { createDbClient } from "@/server/db";
import { userBalanceKobo } from "@/server/ledger/balances";
import { notifyAccountReview } from "@/server/orders/notify";
import { decideAccountReview, pendingAccountReviews, requestAccountReview } from "@/server/payouts/account-names";
import { payoutOverview, requestPayout, saveBankAccount } from "@/server/payouts/payouts";
import { MOCK_BANKS, MockPaymentGateway } from "@/server/providers/payments/mock";
import { latestMockMessageTo, MockSmsProvider } from "@/server/providers/sms/mock";
import { decideKyc } from "@/server/trust/kyc";
import { createUser } from "../support/factories";
import { orderKit } from "../support/orders";

/**
 * Supplier earnings go only to an account in the verified name, or one an admin approved (DECISIONS D72).
 * The mock bank's name enquiry answers with names the test chooses.
 */
class NamedBank extends MockPaymentGateway {
  names = new Map<string, string>();
  override async resolveAccount(bankCode: string, accountNumber: string) {
    const found = await super.resolveAccount(bankCode, accountNumber);
    return found && { accountName: this.names.get(accountNumber) ?? found.accountName };
  }
}

const db = createDbClient();
const secret = process.env.AUTH_SECRET!;
const gateway = new NamedBank(secret);
const sms = new MockSmsProvider(false);
const kit = orderKit(db, gateway, secret);
const pay = { db, gateway };
const BANK = MOCK_BANKS[0]!;
afterAll(() => db.$disconnect());

/** A supplier with ₦2,500 of earnings, verified as `verifiedName` (or with no name on record when null). */
async function supplier(verifiedName: string | null = "ADEBAYO TITILAYO GRACE") {
  const s = await kit.shop();
  await kit.completed(s);
  await db.supplierProfile.update({ where: { id: s.supplier.id }, data: { kycStatus: "VERIFIED" } });
  if (verifiedName) {
    await db.kycCheck.create({
      data: {
        userId: s.supplierUser.id,
        idType: "BVN",
        idNumberHash: randomBytes(16).toString("hex"),
        idNumberLast4: "1234",
        provider: "mock",
        status: "VERIFIED",
        matchedName: verifiedName,
        verifiedAt: new Date(),
      },
    });
  }
  return { s, user: { id: s.supplierUser.id, phone: s.supplierUser.phone, roles: ["SUPPLIER" as const] } };
}

async function saveAccount(user: { id: string; phone: string }, accountNumber: string, name: string) {
  gateway.names.set(accountNumber, name);
  let code = "";
  await db.otpChallenge.deleteMany({ where: { phone: user.phone, purpose: "BANK_ACCOUNT" } });
  await requestOtp({ db, sms, secret, generateCode: () => (code = "246810") }, { phone: user.phone, purpose: "BANK_ACCOUNT" });
  return saveBankAccount({ db, gateway, secret }, user, { bankCode: BANK.code, accountNumber, otpCode: code });
}

const supplierBalance = async (o: Awaited<ReturnType<typeof payoutOverview>>) => o.balances.find((b) => b.source === "SUPPLIER");

describe("supplier payout accounts (D72)", () => {
  it("an account in the verified name is paid; another name is held, and the withdrawal refused", async () => {
    const { user } = await supplier();
    await saveAccount(user, "0123450001", "TITI FOODS VENTURES");
    const held = await payoutOverview(db, user);
    expect((await supplierBalance(held))?.blocked).toBe("account_name");
    expect(held.accountName).toEqual({ ok: false, reason: "mismatch", verifiedName: "ADEBAYO TITILAYO GRACE", accountName: "TITI FOODS VENTURES", rejectReason: null });
    await expect(requestPayout(pay, user, { source: "SUPPLIER", amount: "1000" })).rejects.toMatchObject({ status: 409, code: "account_name_mismatch" });

    // Names in another order, with a middle name left out, still match (D65's rule).
    await saveAccount(user, "0123450002", "TITILAYO ADEBAYO");
    const fine = await payoutOverview(db, user);
    expect((await supplierBalance(fine))?.blocked).toBeNull();
    expect(fine.accountName).toBeNull();
    expect((await requestPayout(pay, user, { source: "SUPPLIER", amount: "2500" })).status).toBe("PAID");
  });

  it("a business account: the supplier asks, an admin turns it down or approves it, and the supplier is told", async () => {
    const { user } = await supplier();
    const admin = await createUser(db, { name: "Test Admin" });
    const account = await saveAccount(user, "0123450003", "TITI FOODS VENTURES");

    await expect(requestAccountReview(db, user.id, { note: "x" })).rejects.toThrow();
    expect(await requestAccountReview(db, user.id, { note: "My business account, CAC BN 1234567" })).toEqual({ status: "PENDING" });
    await expect(requestAccountReview(db, user.id, { note: "again" })).rejects.toMatchObject({ status: 409 });
    expect((await payoutOverview(db, user)).accountName?.reason).toBe("pending");
    expect((await pendingAccountReviews(db)).find((a) => a.id === account.id)).toMatchObject({
      accountName: "TITI FOODS VENTURES",
      verifiedName: "ADEBAYO TITILAYO GRACE",
      nameReviewRequest: "My business account, CAC BN 1234567",
    });

    // Turning it down needs a reason, which the supplier sees; they can ask again.
    await expect(decideAccountReview(db, admin.id, account.id, { decision: "reject" })).rejects.toMatchObject({ status: 422 });
    expect(await decideAccountReview(db, admin.id, account.id, { decision: "reject", reason: "The CAC record is in another name" })).toEqual({ status: "REJECTED", userId: user.id });
    await expect(decideAccountReview(db, admin.id, account.id, { decision: "approve" })).rejects.toMatchObject({ status: 409 });
    expect((await payoutOverview(db, user)).accountName).toMatchObject({ reason: "rejected", rejectReason: "The CAC record is in another name" });
    await expect(requestPayout(pay, user, { source: "SUPPLIER", amount: "1000" })).rejects.toMatchObject({ code: "account_name_mismatch" });

    await requestAccountReview(db, user.id, { note: "Here is the right CAC number: BN 7654321" });
    expect(await decideAccountReview(db, admin.id, account.id, { decision: "approve" })).toEqual({ status: "APPROVED", userId: user.id });
    await notifyAccountReview({ db, sms, appUrl: "https://app.test" }, user.id, "APPROVED");
    expect(latestMockMessageTo(user.phone)?.body).toMatch(/approved for supplier earnings/);
    expect((await pendingAccountReviews(db)).some((a) => a.id === account.id)).toBe(false);
    expect((await supplierBalance(await payoutOverview(db, user)))?.blocked).toBeNull();
    expect((await requestPayout(pay, user, { source: "SUPPLIER", amount: "2500" })).status).toBe("PAID");

    const log = await db.auditLog.findMany({ where: { entityType: "BankAccount", entityId: account.id }, orderBy: { createdAt: "asc" } });
    expect(log.map((l) => [l.action, l.actorUserId])).toEqual([
      ["bank_account.reject", admin.id],
      ["bank_account.approve", admin.id],
    ]);
  });

  it("an approval is for the name the admin saw: a new name from the bank needs approving again", async () => {
    const { user } = await supplier();
    const admin = await createUser(db, { name: "Test Admin" });
    const account = await saveAccount(user, "0123450004", "TITI FOODS VENTURES");
    await requestAccountReview(db, user.id, { note: "Business account" });
    await decideAccountReview(db, admin.id, account.id, { decision: "approve" });

    await saveAccount(user, "0123450004", "TITI FOODS VENTURES"); // saved again, same name: still approved
    expect((await payoutOverview(db, user)).accountName).toBeNull();
    await saveAccount(user, "0123450004", "SOMEONE ELSE ENTERPRISES");
    expect((await payoutOverview(db, user)).accountName).toMatchObject({ reason: "mismatch", accountName: "SOMEONE ELSE ENTERPRISES" });
    expect(await db.bankAccount.findUniqueOrThrow({ where: { id: account.id } })).toMatchObject({ nameReviewStatus: null, nameReviewedById: null });
  });

  it("with no name on record, every account needs an admin; unverified suppliers can't ask yet", async () => {
    const { user } = await supplier(null);
    await saveAccount(user, "0123450005", "ADEBAYO TITILAYO");
    expect((await payoutOverview(db, user)).accountName).toMatchObject({ reason: "mismatch", verifiedName: null });

    const unverified = await supplier(null);
    await db.supplierProfile.update({ where: { id: unverified.s.supplier.id }, data: { kycStatus: "NOT_STARTED" } });
    await saveAccount(unverified.user, "0123450006", "ANYONE");
    await expect(requestAccountReview(db, unverified.user.id, { note: "Business account" })).rejects.toMatchObject({ status: 409, code: "kyc_required" });
    // The identity step comes first on the payouts page.
    expect((await supplierBalance(await payoutOverview(db, unverified.user)))?.blocked).toBe("kyc");
  });

  it("reseller profit isn't affected", async () => {
    const s = await kit.shop();
    await kit.completed(s);
    const reseller = { id: s.user.id, phone: s.user.phone, roles: ["RESELLER" as const] };
    await saveAccount(reseller, "0123450007", "SOMEBODY ELSE");
    expect((await requestPayout(pay, reseller, { source: "RESELLER", amount: "1800" })).status).toBe("PAID");
    expect(await userBalanceKobo(db, reseller.id, "RESELLER_BALANCE")).toBe(0);
  });

  it("an admin's identity approval keeps the name they approved, for payouts", async () => {
    const { s, user } = await supplier(null);
    const admin = await createUser(db, { name: "Test Admin" });
    await db.supplierProfile.update({ where: { id: s.supplier.id }, data: { kycStatus: "PENDING" } });
    const check = await db.kycCheck.create({
      data: { userId: user.id, idType: "NIN", idNumberHash: randomBytes(16).toString("hex"), idNumberLast4: "9876", provider: "manual", status: "PENDING" },
    });
    await decideKyc(db, admin.id, check.id, { decision: "approve" });
    const name = (await db.user.findUniqueOrThrow({ where: { id: user.id } })).name;
    expect((await db.kycCheck.findUniqueOrThrow({ where: { id: check.id } })).matchedName).toBe(name);
  });
});
