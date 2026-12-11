import { connection } from "next/server";
import { env } from "@/lib/env";
import { shareCardFileName } from "@/lib/share";
import { db } from "@/server/db";
import { publicProduct } from "@/server/storefront/public";
import { cachedShareCard, readCoverPhoto, renderShareCard, shareCardKey } from "@/server/storefront/share-card";

/**
 * The product's share card: a ≤100 KB square JPEG for WhatsApp chats, Status and link previews.
 * Rendered when what's on it changes (price, title, photo, store), cached in memory and by browsers
 * and CDNs for 5 minutes, with an ETag so repeat fetches cost a few bytes. `?download=1` saves it.
 */
export async function GET(request: Request, ctx: RouteContext<"/s/[slug]/p/[code]/card">) {
  await connection();
  const { slug, code } = await ctx.params;
  const product = await publicProduct(db, slug, code);
  if (!product?.available) return new Response("Not found", { status: 404 });

  const input = {
    title: product.title,
    priceKobo: product.priceKobo,
    priceVaries: product.priceVaries,
    storeName: product.store.name,
    campus: product.deliveryCampus,
    link: `${new URL(env().APP_URL).host}/s/${slug}/p/${code}`,
    payOnDelivery: product.payOnDelivery,
    soldOut: product.soldOut,
  };
  const key = shareCardKey(input, product.cover?.url ?? null);
  const headers: Record<string, string> = {
    "Content-Type": "image/jpeg",
    "Cache-Control": "public, max-age=300, stale-while-revalidate=86400",
    ETag: `"${key}"`,
    "X-Content-Type-Options": "nosniff",
  };
  if (new URL(request.url).searchParams.get("download") === "1") {
    headers["Content-Disposition"] = `attachment; filename="${shareCardFileName(code)}"`;
  }
  if (request.headers.get("if-none-match") === `"${key}"`) return new Response(null, { status: 304, headers });

  const data = await cachedShareCard(key, async () => (await renderShareCard({ ...input, photo: await readCoverPhoto(product.cover) })).data);
  return new Response(new Uint8Array(data), { headers: { ...headers, "Content-Length": String(data.byteLength) } });
}
