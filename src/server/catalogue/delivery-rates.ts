import { z } from "zod";
import { parseNairaInput, type Kobo } from "@/lib/money";
import { AppError } from "@/server/errors";
import type { Db, DbLike } from "@/server/db";

/**
 * Suppliers arrange every delivery and set what they charge for it (DECISIONS D20). A rate is offered
 * to buyers on one campus by one method; with no active rate, that method isn't offered there.
 */

export type DeliveryMethod = "PICKUP_POINT" | "CAMPUS_DELIVERY" | "SUPPLIER_ARRANGED";

export const DELIVERY_METHOD_LABEL: Record<DeliveryMethod, string> = {
  PICKUP_POINT: "Pickup point",
  CAMPUS_DELIVERY: "Delivery to hostel or department",
  SUPPLIER_ARRANGED: "Delivery to another campus or off campus",
};

/** Highest delivery fee a supplier can charge (₦20,000). Keeps typos from turning into huge charges. */
export const MAX_DELIVERY_FEE_KOBO: Kobo = 2_000_000;

/** Pickup-point and campus-delivery rates for the supplier's home campus, pre-filled from the campus's suggested fees. */
export async function ensureDefaultDeliveryRates(db: DbLike, supplierId: string, campusId: string): Promise<void> {
  const existing = await db.supplierDeliveryRate.count({ where: { supplierId } });
  if (existing > 0) return;
  const campus = await db.campus.findUniqueOrThrow({
    where: { id: campusId },
    select: { defaultPickupFeeKobo: true, defaultDeliveryFeeKobo: true },
  });
  await db.supplierDeliveryRate.createMany({
    data: [
      { supplierId, campusId, method: "PICKUP_POINT", feeKobo: campus.defaultPickupFeeKobo },
      { supplierId, campusId, method: "CAMPUS_DELIVERY", feeKobo: campus.defaultDeliveryFeeKobo },
    ],
    skipDuplicates: true,
  });
}

const nairaFee = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const kobo = parseNairaInput(v === "" ? "0" : v);
    if (kobo === null) {
      ctx.addIssue({ code: "custom", message: "Enter an amount in naira, e.g. 200" });
      return z.NEVER;
    }
    if (kobo > MAX_DELIVERY_FEE_KOBO) {
      ctx.addIssue({ code: "custom", message: "Delivery fees can't be more than ₦20,000" });
      return z.NEVER;
    }
    return kobo;
  });

const rateInput = z.object({
  campusId: z.string().min(1).max(40),
  method: z.enum(["PICKUP_POINT", "CAMPUS_DELIVERY", "SUPPLIER_ARRANGED"]),
  fee: nairaFee,
  isActive: z.boolean(),
  note: z.string().trim().max(120).optional().transform((v) => v || null),
});

export const deliveryRatesSchema = z
  .object({ rates: z.array(rateInput).max(60) })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.rates.forEach((r, i) => {
      const key = `${r.campusId}:${r.method}`;
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["rates", i, "method"], message: "Listed twice" });
      seen.add(key);
    });
  });

export type DeliveryRatesInput = z.input<typeof deliveryRatesSchema>;

/**
 * Replaces the supplier's delivery rates with the submitted list. Rates left out are deleted; past orders
 * keep their own fee snapshot, so this never changes what an existing order costs.
 */
export async function saveDeliveryRates(db: Db, supplierId: string, raw: DeliveryRatesInput) {
  const input = deliveryRatesSchema.parse(raw);
  const campusIds = [...new Set(input.rates.map((r) => r.campusId))];
  const campuses = await db.campus.count({ where: { id: { in: campusIds }, isActive: true } });
  if (campuses !== campusIds.length) throw new AppError("invalid_campus", "Choose campuses from the list");
  if (!input.rates.some((r) => r.isActive)) {
    throw new AppError("no_delivery_option", "Offer at least one way for buyers to get their order", 422);
  }

  const keep = input.rates.map((r) => ({ campusId: r.campusId, method: r.method }));
  await db.$transaction(async (tx) => {
    await tx.supplierDeliveryRate.deleteMany({ where: { supplierId, NOT: { OR: keep } } });
    for (const r of input.rates) {
      await tx.supplierDeliveryRate.upsert({
        where: { supplierId_campusId_method: { supplierId, campusId: r.campusId, method: r.method } },
        update: { feeKobo: r.fee, isActive: r.isActive, note: r.note },
        create: { supplierId, campusId: r.campusId, method: r.method, feeKobo: r.fee, isActive: r.isActive, note: r.note },
      });
    }
  });
}

/** Delivery options a buyer on `campusId` can choose for this supplier, cheapest first. */
export function deliveryOptionsFor(db: DbLike, supplierId: string, campusId: string) {
  return db.supplierDeliveryRate.findMany({
    where: { supplierId, campusId, isActive: true },
    select: { method: true, feeKobo: true, note: true },
    orderBy: { feeKobo: "asc" },
  });
}
