/**
 * Grants the ADMIN role to a phone number (creating the user if needed). Admin is never self-service.
 *   npm run admin:grant -- 08031234567
 */
import "dotenv/config";
import { normalizeNgPhone } from "../src/lib/phone";
import { createDbClient } from "../src/server/db";

async function main() {
  const phone = normalizeNgPhone(process.argv[2] ?? "");
  if (!phone) {
    console.error("Usage: npm run admin:grant -- <Nigerian phone number>");
    process.exit(1);
  }
  const db = createDbClient();
  try {
    const existing = await db.user.findUnique({ where: { phone }, select: { id: true, roles: true } });
    const roles = Array.from(new Set([...(existing?.roles ?? []), "ADMIN" as const]));
    const user = await db.user.upsert({ where: { phone }, update: { roles }, create: { phone, roles } });
    await db.auditLog.create({ data: { action: "admin.granted", entityType: "User", entityId: user.id, meta: { via: "cli" } } });
    console.log(`${phone} is now an admin. They finish onboarding at first sign-in.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
