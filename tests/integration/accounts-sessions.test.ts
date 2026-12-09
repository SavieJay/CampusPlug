import { afterAll, describe, expect, it } from "vitest";
import { completeOnboarding, deleteAccount, findOrCreateUserByPhone } from "@/server/auth/accounts";
import { createSession, revokeAllSessions, revokeSessionToken, SESSION_TTL_DAYS, validateSessionToken } from "@/server/auth/sessions";
import { sha256 } from "@/lib/crypto";
import { createDbClient } from "@/server/db";
import { AppError } from "@/server/errors";
import { anyCampus, createUser, randomPhone } from "../support/factories";

const db = createDbClient();
afterAll(() => db.$disconnect());

describe("sessions", () => {
  it("stores only a hash of the token and resolves the user", async () => {
    const user = await createUser(db);
    const { token, expiresAt } = await createSession(db, user.id);
    expect(await db.session.count({ where: { tokenHash: token } })).toBe(0);
    expect(await db.session.count({ where: { tokenHash: sha256(token) } })).toBe(1);
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan((SESSION_TTL_DAYS - 1) * 86_400_000);

    const result = await validateSessionToken(db, token);
    expect(result?.user.id).toBe(user.id);
  });

  it("rejects unknown, expired and revoked tokens", async () => {
    const user = await createUser(db);
    expect(await validateSessionToken(db, "x".repeat(43))).toBeNull();
    expect(await validateSessionToken(db, undefined)).toBeNull();

    const { token } = await createSession(db, user.id, { now: new Date(Date.now() - (SESSION_TTL_DAYS + 1) * 86_400_000) });
    expect(await validateSessionToken(db, token)).toBeNull();
    expect(await db.session.count({ where: { tokenHash: sha256(token) } })).toBe(0); // cleaned up

    const live = await createSession(db, user.id);
    await revokeSessionToken(db, live.token);
    expect(await validateSessionToken(db, live.token)).toBeNull();
  });

  it("rejects sessions of suspended users and supports sign-out everywhere", async () => {
    const user = await createUser(db);
    const a = await createSession(db, user.id);
    const b = await createSession(db, user.id);
    await db.user.update({ where: { id: user.id }, data: { status: "SUSPENDED" } });
    expect(await validateSessionToken(db, a.token)).toBeNull();
    await db.user.update({ where: { id: user.id }, data: { status: "ACTIVE" } });
    expect(await revokeAllSessions(db, user.id)).toBe(2);
    expect(await validateSessionToken(db, b.token)).toBeNull();
  });
});

describe("sign-up and onboarding", () => {
  it("creates the user on first login and reuses it after", async () => {
    const phone = randomPhone();
    const first = await findOrCreateUserByPhone(db, phone);
    const second = await findOrCreateUserByPhone(db, phone);
    expect(second.id).toBe(first.id);
    expect(first.privacyConsentAt).toBeNull();
  });

  it("records consent and grants supplier + reseller roles with their profiles", async () => {
    const user = await findOrCreateUserByPhone(db, randomPhone());
    const campus = await anyCampus(db);
    const slug = `store-${Date.now().toString(36)}`;
    const updated = await completeOnboarding(
      db,
      user.id,
      { name: "Ada Nwosu", homeCampusId: campus.id, consent: true, becomeSupplier: true, becomeReseller: true, businessName: "Ada Wholesale", storeName: "Ada Plug", storeSlug: slug },
      { consentVersion: "2026-12-09" },
    );
    expect(updated.roles.sort()).toEqual(["RESELLER", "SUPPLIER"]);
    const full = await db.user.findUniqueOrThrow({
      where: { id: user.id },
      include: { supplierProfile: true, resellerProfile: { include: { storefronts: true } } },
    });
    expect(full.privacyConsentVersion).toBe("2026-12-09");
    expect(full.supplierProfile?.businessName).toBe("Ada Wholesale");
    expect(full.resellerProfile?.storefronts[0]?.slug).toBe(slug);
  });

  it("requires consent and validates role details", async () => {
    const user = await findOrCreateUserByPhone(db, randomPhone());
    const campus = await anyCampus(db);
    await expect(
      completeOnboarding(db, user.id, { name: "Bola", homeCampusId: campus.id, consent: false as unknown as true }, { consentVersion: "v" }),
    ).rejects.toThrow();
    await expect(
      completeOnboarding(db, user.id, { name: "Bola", homeCampusId: campus.id, consent: true, becomeReseller: true, storeName: "Shop", storeSlug: "admin" }, { consentVersion: "v" }),
    ).rejects.toThrow(/reserved/);
  });

  it("rejects a store link that is already taken", async () => {
    const campus = await anyCampus(db);
    const slug = `taken-${Date.now().toString(36)}`;
    const a = await findOrCreateUserByPhone(db, randomPhone());
    const b = await findOrCreateUserByPhone(db, randomPhone());
    const input = { name: "Seller", homeCampusId: campus.id, consent: true as const, becomeReseller: true, storeName: "Shop", storeSlug: slug };
    await completeOnboarding(db, a.id, input, { consentVersion: "v" });
    await expect(completeOnboarding(db, b.id, input, { consentVersion: "v" })).rejects.toMatchObject({ code: "store_slug_taken" });
    // Nothing half-created for the second user.
    expect(await db.resellerProfile.count({ where: { userId: b.id } })).toBe(0);
  });
});

describe("account deletion (NDPA)", () => {
  it("anonymises personal data, closes stores and ends sessions", async () => {
    const phone = randomPhone();
    const user = await findOrCreateUserByPhone(db, phone);
    const campus = await anyCampus(db);
    const slug = `bye-${Date.now().toString(36)}`;
    await completeOnboarding(
      db,
      user.id,
      { name: "Leaving Soon", homeCampusId: campus.id, consent: true, becomeReseller: true, storeName: "Bye Store", storeSlug: slug },
      { consentVersion: "v" },
    );
    const { token } = await createSession(db, user.id);

    await deleteAccount(db, user.id);

    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.phone).toBe(`deleted:${user.id}`);
    expect(after.name).toBeNull();
    expect(after.status).toBe("DELETED");
    expect(after.roles).toEqual([]);
    expect(await validateSessionToken(db, token)).toBeNull();
    expect(await db.storefront.findUnique({ where: { slug } })).toBeNull();
    expect(await db.auditLog.count({ where: { entityId: user.id, action: "account.deleted" } })).toBe(1);

    // The same phone can sign up again as a brand-new account.
    const fresh = await findOrCreateUserByPhone(db, phone);
    expect(fresh.id).not.toBe(user.id);
  });

  it("refuses while the user is still owed money", async () => {
    const user = await createUser(db);
    const escrow = await db.ledgerAccount.upsert({
      where: { type_ownerKey: { type: "ESCROW", ownerKey: "platform" } },
      update: {},
      create: { type: "ESCROW", ownerKey: "platform" },
    });
    const balance = await db.ledgerAccount.create({ data: { type: "RESELLER_BALANCE", ownerKey: user.id, userId: user.id } });
    await db.ledgerTransaction.create({
      data: {
        type: "ESCROW_RELEASED",
        idempotencyKey: `test-release-${user.id}`,
        entries: { create: [{ accountId: escrow.id, amountKobo: 27_000 }, { accountId: balance.id, amountKobo: -27_000 }] },
      },
    });

    const err = await deleteAccount(db, user.id).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: "balance_not_settled", details: { owedKobo: 27_000 } });
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).status).toBe("ACTIVE");
  });
});
