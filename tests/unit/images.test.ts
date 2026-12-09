import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { fitWithin } from "@/lib/image-compress";
import { AppError } from "@/server/errors";
import { IMAGE_RULES, processProductImage, readBodyLimited, sniffImageType } from "@/server/images/process";
import { LocalStorage } from "@/server/providers/storage";

/** A noisy photo-like JPEG (noise defeats compression, so it's a hard case for the size limit). */
async function noisyJpeg(width: number, height: number, opts: { orientation?: number } = {}) {
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919 + ((i / 3) | 0) * 104729) % 251;
  let img = sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 92 });
  img = img.withExif({ IFD0: { Artist: "SECRET-ARTIST-MARKER", Copyright: "SECRET-GPS-MARKER" } });
  if (opts.orientation) img = img.withMetadata({ orientation: opts.orientation });
  return img.toBuffer();
}

describe("image type sniffing", () => {
  it("reads the real type from magic bytes", async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: "#fff" } }).png().toBuffer();
    const webp = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#fff" } }).webp().toBuffer();
    expect(sniffImageType(await noisyJpeg(8, 8))).toBe("jpeg");
    expect(sniffImageType(png)).toBe("png");
    expect(sniffImageType(webp)).toBe("webp");
    expect(sniffImageType(Buffer.from("GIF89a....."))).toBe("gif");
    expect(sniffImageType(Buffer.from([0, 0, 0, 24, ...Buffer.from("ftypheic")]))).toBe("heic");
    expect(sniffImageType(Buffer.from("<svg xmlns=...>"))).toBe("unknown");
  });
});

describe("processProductImage", () => {
  it("makes a large camera photo into a ≤200 KB WebP and a small thumbnail", async () => {
    const input = await noisyJpeg(1800, 1350);
    expect(input.byteLength).toBeGreaterThan(IMAGE_RULES.mainMaxBytes * 4);
    expect(input.byteLength).toBeLessThanOrEqual(IMAGE_RULES.maxUploadBytes);
    const out = await processProductImage(input);
    expect(sniffImageType(out.main.data)).toBe("webp");
    expect(out.main.bytes).toBeLessThanOrEqual(IMAGE_RULES.mainMaxBytes);
    expect(Math.max(out.main.width, out.main.height)).toBeLessThanOrEqual(IMAGE_RULES.mainMaxSide);
    expect(Math.max(out.thumb.width, out.thumb.height)).toBeLessThanOrEqual(IMAGE_RULES.thumbMaxSide);
    expect(out.thumb.bytes).toBeLessThan(out.main.bytes);
  }, 30_000);

  it("strips all metadata, including EXIF location and names", async () => {
    const input = await noisyJpeg(800, 600);
    expect(input.includes("SECRET-GPS-MARKER")).toBe(true);
    const out = await processProductImage(input);
    expect(out.main.data.includes("SECRET-GPS-MARKER")).toBe(false);
    expect(out.main.data.includes("SECRET-ARTIST-MARKER")).toBe(false);
    expect((await sharp(out.main.data).metadata()).exif).toBeUndefined();
  });

  it("applies the phone's rotation so photos aren't sideways", async () => {
    const out = await processProductImage(await noisyJpeg(800, 400, { orientation: 6 }));
    expect(out.main.width).toBeLessThan(out.main.height);
  });

  it("does not enlarge small photos", async () => {
    const out = await processProductImage(await noisyJpeg(500, 400));
    expect([out.main.width, out.main.height]).toEqual([500, 400]);
  });

  it("refuses tiny, fake, HEIC and oversized uploads with clear messages", async () => {
    await expect(processProductImage(await noisyJpeg(150, 150))).rejects.toMatchObject({ code: "image_too_small" });
    await expect(processProductImage(Buffer.from("<svg onload=alert(1)>"))).rejects.toMatchObject({ code: "image_type" });
    await expect(processProductImage(Buffer.from([0, 0, 0, 24, ...Buffer.from("ftypheic"), 0, 0]))).rejects.toMatchObject({ code: "image_heic" });
    const truncated = (await noisyJpeg(800, 600)).subarray(0, 400);
    await expect(processProductImage(truncated)).rejects.toMatchObject({ code: "image_unreadable" });
    await expect(processProductImage(new Uint8Array(IMAGE_RULES.maxUploadBytes + 1))).rejects.toMatchObject({ code: "image_too_large" });
    await expect(processProductImage(new Uint8Array())).rejects.toBeInstanceOf(AppError);
  });
});

describe("readBodyLimited", () => {
  const req = (body: Uint8Array, headers: Record<string, string> = {}) =>
    new Request("http://x/upload", { method: "POST", body: new Blob([new Uint8Array(body)]), headers });

  it("reads bodies up to the limit", async () => {
    expect((await readBodyLimited(req(new Uint8Array(100)), 100)).byteLength).toBe(100);
  });

  it("refuses bigger bodies, whether or not Content-Length is honest", async () => {
    await expect(readBodyLimited(req(new Uint8Array(101)), 100)).rejects.toMatchObject({ code: "payload_too_large" });
    await expect(readBodyLimited(req(new Uint8Array(10), { "content-length": "5000" }), 100)).rejects.toMatchObject({ code: "payload_too_large" });
  });
});

describe("local storage", () => {
  const dirs: string[] = [];
  afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

  it("stores, reads and deletes by key, and serves from /media", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cp-store-"));
    dirs.push(dir);
    const s = new LocalStorage(dir);
    await s.put("products/abc123/f00d.webp", new Uint8Array([1, 2, 3]));
    expect([...(await s.read("products/abc123/f00d.webp"))!]).toEqual([1, 2, 3]);
    expect(s.publicUrl("products/abc123/f00d.webp")).toBe("/media/products/abc123/f00d.webp");
    await s.delete("products/abc123/f00d.webp");
    expect(await s.read("products/abc123/f00d.webp")).toBeNull();
  });

  it("rejects keys that could escape the upload folder or aren't WebP", () => {
    const s = new LocalStorage("/tmp/x");
    for (const key of ["../etc/passwd", "products/../../x.webp", "/abs.webp", "products/x.png", "products//x.webp", "Products/X.webp", "a b.webp"]) {
      expect(() => s.pathFor(key), key).toThrow();
    }
  });
});

describe("fitWithin (client-side compression sizing)", () => {
  it("scales the longest side down to the limit, keeping the shape", () => {
    expect(fitWithin(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 });
    expect(fitWithin(3000, 4000, 1280)).toEqual({ width: 960, height: 1280 });
    expect(fitWithin(800, 600, 1280)).toEqual({ width: 800, height: 600 });
    expect(() => fitWithin(0, 10, 100)).toThrow();
  });
});
