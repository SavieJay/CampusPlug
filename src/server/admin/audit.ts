import type { Prisma } from "@/generated/prisma/client";
import type { DbLike } from "@/server/db";

/** Every admin action is written down: who, what, to which record, and the details (DECISIONS D66). */
export async function audit(db: DbLike, actorUserId: string, action: string, entity: { type: string; id: string | null }, meta?: Prisma.InputJsonValue) {
  await db.auditLog.create({ data: { actorUserId, action, entityType: entity.type, entityId: entity.id, meta: meta ?? undefined } });
}
