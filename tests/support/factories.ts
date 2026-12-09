import { randomInt } from "node:crypto";
import type { Db } from "../../src/server/db";
import type { NgPhone } from "../../src/lib/phone";

/** A random valid Nigerian number in the 0809 range, unique enough for one test run. */
export function randomPhone(): NgPhone {
  return `+234809${String(randomInt(0, 10_000_000)).padStart(7, "0")}`;
}

export async function anyCampus(db: Db) {
  return db.campus.findFirstOrThrow({ where: { slug: "unilag" } });
}

export async function createUser(db: Db, overrides: { phone?: NgPhone; name?: string; onboarded?: boolean } = {}) {
  const campus = await anyCampus(db);
  return db.user.create({
    data: {
      phone: overrides.phone ?? randomPhone(),
      name: overrides.name ?? "Test User",
      homeCampusId: campus.id,
      privacyConsentAt: overrides.onboarded === false ? null : new Date(),
      privacyConsentVersion: overrides.onboarded === false ? null : "test",
    },
  });
}
