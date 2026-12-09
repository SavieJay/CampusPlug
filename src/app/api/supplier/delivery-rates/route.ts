import { NextResponse } from "next/server";
import { z } from "zod";
import { saveDeliveryRates, type DeliveryRatesInput } from "@/server/catalogue/delivery-rates";
import { supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";

export const PUT = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  // Shape is validated by saveDeliveryRates.
  const input = await readJson(request, z.object({ rates: z.array(z.unknown()).max(60) }), 32_000);
  await saveDeliveryRates(db, supplier.id, input as DeliveryRatesInput);
  return NextResponse.json({ ok: true });
});
