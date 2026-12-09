import sharp from "sharp";
import { AppError } from "@/server/errors";

/**
 * Server-side processing for uploaded product photos. Phones compress to WebP before uploading
 * (src/lib/image-compress.ts), but the server never trusts that: it checks the real file type from
 * its first bytes, decodes it with limits, fixes rotation, strips all metadata (EXIF GPS included) and
 * re-encodes a main image and a thumbnail.
 */

export const IMAGE_RULES = {
  /** Largest upload accepted. Phones send ~200 KB; this leaves room for browsers that can't compress. */
  maxUploadBytes: 2 * 1024 * 1024,
  maxInputPixels: 40_000_000,
  minSide: 200,
  mainMaxSide: 1080,
  mainMaxBytes: 200 * 1024,
  thumbMaxSide: 360,
  maxImagesPerProduct: 6,
} as const;

export type ImageKind = "jpeg" | "png" | "webp" | "heic" | "gif" | "unknown";

/** Detects the image format from its magic bytes; the declared Content-Type is ignored. */
export function sniffImageType(bytes: Uint8Array): ImageKind {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return "png";
  }
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (b.length >= 12 && ascii(4, 8) === "ftyp" && /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(ascii(8, 12))) return "heic";
  if (b.length >= 6 && (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a")) return "gif";
  return "unknown";
}

export type ProcessedImage = {
  main: { data: Buffer; width: number; height: number; bytes: number };
  thumb: { data: Buffer; width: number; height: number; bytes: number };
};

async function encodeWithin(input: Buffer, maxSide: number, maxBytes: number, qualities: number[]) {
  let side = maxSide;
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const quality of qualities) {
      const { data, info } = await sharp(input)
        .resize({ width: side, height: side, fit: "inside", withoutEnlargement: true })
        .webp({ quality, effort: 4 })
        .toBuffer({ resolveWithObject: true });
      if (data.length <= maxBytes) return { data, width: info.width, height: info.height, bytes: data.length };
    }
    side = Math.round(side * 0.8);
  }
  throw new AppError("image_too_detailed", "This photo couldn't be made small enough. Try a simpler or closer photo.", 422);
}

export async function processProductImage(bytes: Uint8Array): Promise<ProcessedImage> {
  if (bytes.length === 0) throw new AppError("image_empty", "The photo was empty. Please try again.", 400);
  if (bytes.length > IMAGE_RULES.maxUploadBytes) throw new AppError("image_too_large", "Photos must be 2 MB or less.", 413);

  const kind = sniffImageType(bytes);
  if (kind === "heic") {
    throw new AppError("image_heic", "iPhone HEIC photos can't be read here. Change Camera > Formats to 'Most Compatible', or take a screenshot of the photo.", 415);
  }
  if (kind !== "jpeg" && kind !== "png" && kind !== "webp") {
    throw new AppError("image_type", "Upload a JPG, PNG or WebP photo.", 415);
  }

  let normalised: Buffer;
  try {
    // rotate() applies the EXIF orientation; sharp drops all metadata on output unless asked to keep it.
    const img = sharp(bytes, { limitInputPixels: IMAGE_RULES.maxInputPixels, failOn: "error", animated: false }).rotate();
    const meta = await img.metadata();
    const w = meta.autoOrient?.width ?? meta.width ?? 0;
    const h = meta.autoOrient?.height ?? meta.height ?? 0;
    if (Math.min(w, h) < IMAGE_RULES.minSide) {
      throw new AppError("image_too_small", `Photos must be at least ${IMAGE_RULES.minSide}×${IMAGE_RULES.minSide} pixels.`, 422);
    }
    // Flatten transparency onto white so PNG cut-outs look right as WebP thumbnails.
    normalised = await img.flatten({ background: "#ffffff" }).toColourspace("srgb").png({ compressionLevel: 1 }).toBuffer();
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("image_unreadable", "This photo couldn't be read. Try another one.", 422);
  }

  const [main, thumb] = await Promise.all([
    encodeWithin(normalised, IMAGE_RULES.mainMaxSide, IMAGE_RULES.mainMaxBytes, [80, 70, 60, 50]),
    encodeWithin(normalised, IMAGE_RULES.thumbMaxSide, 40 * 1024, [70, 60, 50]),
  ]);
  return { main, thumb };
}

/**
 * Reads a request body into memory, refusing anything over `maxBytes` without buffering it all.
 * Route handlers have no default body limit, so uploads must go through this.
 */
export async function readBodyLimited(request: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(request.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > maxBytes) throw new AppError("payload_too_large", "Photos must be 2 MB or less.", 413);
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new AppError("payload_too_large", "Photos must be 2 MB or less.", 413);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
