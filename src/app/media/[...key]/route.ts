import { connection } from "next/server";
import { localStorageIfActive } from "@/server/providers/storage";
import { STORAGE_KEY_PATTERN } from "@/server/providers/storage/types";

/**
 * Serves product photos stored on local disk. Keys are random and never reused, so responses are
 * immutable and cached for a year by browsers and the service worker. With S3 storage, photos are
 * served from the bucket's public URL instead and this route returns 404.
 */
export async function GET(_request: Request, ctx: RouteContext<"/media/[...key]">) {
  await connection();
  const storage = localStorageIfActive();
  const key = (await ctx.params).key.join("/");
  if (!storage || !STORAGE_KEY_PATTERN.test(key)) return new Response("Not found", { status: 404 });
  const file = await storage.read(key);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(file.byteLength),
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
