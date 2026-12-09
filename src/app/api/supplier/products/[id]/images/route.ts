import { NextResponse } from "next/server";
import { z } from "zod";
import { addProductImage, reorderProductImages, supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { IMAGE_RULES, readBodyLimited } from "@/server/images/process";
import { storageProvider } from "@/server/providers/storage";

/** Uploads one photo. The body is the raw image bytes (the phone has already compressed it). */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/supplier/products/[id]/images">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  const { id } = await ctx.params;
  const type = request.headers.get("content-type") ?? "";
  if (!/^(image\/[a-z0-9.+-]+|application\/octet-stream)$/i.test(type.split(";")[0]!.trim())) {
    throw new AppError("image_type", "Upload a JPG, PNG or WebP photo.", 415);
  }
  const bytes = await readBodyLimited(request, IMAGE_RULES.maxUploadBytes);
  const image = await addProductImage(db, storageProvider(), supplier.id, id, bytes);
  return NextResponse.json({ ok: true, image }, { status: 201 });
});

const order = z.object({ ids: z.array(z.string().max(40)).min(1).max(IMAGE_RULES.maxImagesPerProduct) });

/** Reorders photos; the first one is the cover. */
export const PUT = handler(async (request: Request, ctx: RouteContext<"/api/supplier/products/[id]/images">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  const { id } = await ctx.params;
  const { ids } = await readJson(request, order);
  await reorderProductImages(db, supplier.id, id, ids);
  return NextResponse.json({ ok: true });
});
