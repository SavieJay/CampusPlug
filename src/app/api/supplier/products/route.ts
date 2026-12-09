import { NextResponse } from "next/server";
import { z } from "zod";
import { createProduct, supplierForUser, type ProductInput } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";

/** Creates a product as a draft; the client then uploads photos and publishes it. */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  // Shape is validated by createProduct with the product schema (errors come back per field).
  const input = await readJson(request, z.record(z.string(), z.unknown()), 64_000);
  const product = await createProduct(db, supplier, input as ProductInput);
  return NextResponse.json({ ok: true, product }, { status: 201 });
});
