import { createHash } from "node:crypto";
import { connection } from "next/server";
import { env } from "@/lib/env";
import { formatNaira } from "@/lib/money";
import { db } from "@/server/db";
import { renderShareCard } from "@/server/share/card";
import { priceLabel, publicStoreItem, readProductImageBytes } from "@/server/storefront/public";

/**
 * The product's share card (WhatsApp Status / Instagram image and link preview). Generated on
 * request; the ETag changes whenever the item, product, price or photo changes, so phones and CDNs
 * revalidate cheaply instead of downloading it again.
 */
export async function GET(request: Request, ctx: RouteContext<"/s/[slug]/p/[code]/card.jpg">) {
  await connection();
  const { slug, code } = await ctx.params;
  const found = await publicStoreItem(db, slug, code);
  if (!found?.item) return new Response("Not found", { status: 404 });
  const { store, item } = found;

  const cover = item.images[0];
  const label = priceLabel(item, formatNaira);
  const etag = `"${createHash("sha256")
    .update(JSON.stringify({ v: 1, version: item.version, label, store: store.name, cover: cover?.storageKey }))
    .digest("base64url")
    .slice(0, 27)}"`;
  const headers = {
    "Content-Type": "image/jpeg",
    "Cache-Control": "public, max-age=600, stale-while-revalidate=86400",
    ETag: etag,
    "Content-Disposition": `inline; filename="campusplug-${item.code.toLowerCase()}.jpg"`,
    "X-Content-Type-Options": "nosniff",
  };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });

  const host = new URL(env().APP_URL).host;
  const jpg = await renderShareCard({
    title: item.title,
    priceLabel: label,
    storeName: store.name,
    shortUrl: `${host}/s/${store.slug}`,
    photo: cover ? await readProductImageBytes(cover) : null,
  });
  return new Response(new Uint8Array(jpg), { headers: { ...headers, "Content-Length": String(jpg.byteLength) } });
}
