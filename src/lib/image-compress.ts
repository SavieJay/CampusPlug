/**
 * Shrinks a photo on the phone before it's uploaded, so a 4 MB camera photo costs ~150 KB of data on
 * 3G. Output is WebP (JPEG on browsers that can't encode WebP) at most `maxBytes`, longest side at most
 * `maxSide`. The server re-checks and re-encodes everything, so this is about saving data, not trust.
 */

export const CLIENT_IMAGE_TARGET = { maxSide: 1280, maxBytes: 200 * 1024 } as const;

const QUALITIES = [0.82, 0.72, 0.62, 0.52];
const SCALE_STEPS = 3;

/** Size that fits inside a `maxSide` square, keeping the aspect ratio and never enlarging. */
export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  if (width <= 0 || height <= 0) throw new Error("image has no size");
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

type Source = { image: CanvasImageSource; width: number; height: number; close(): void };

async function decode(file: Blob): Promise<Source> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Fall through to <img>, which can decode some formats createImageBitmap can't (e.g. HEIC on iOS).
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { image: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function compressImage(file: Blob, target: { maxSide: number; maxBytes: number } = CLIENT_IMAGE_TARGET): Promise<Blob> {
  const source = await decode(file);
  try {
    let { width, height } = fitWithin(source.width, source.height, target.maxSide);
    const canvas = document.createElement("canvas");
    let smallest: Blob | null = null;

    for (let step = 0; step < SCALE_STEPS; step++) {
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas unavailable");
      ctx.fillStyle = "#fff"; // transparent PNGs become white, not black, as JPEG
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source.image, 0, 0, width, height);

      for (const q of QUALITIES) {
        let blob = await toBlob(canvas, "image/webp", q);
        // Older Safari silently returns PNG for unsupported types.
        if (!blob || blob.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", q);
        if (!blob) continue;
        if (!smallest || blob.size < smallest.size) smallest = blob;
        if (blob.size <= target.maxBytes) return blob;
      }
      ({ width, height } = fitWithin(width, height, Math.round(Math.max(width, height) * 0.75)));
    }
    if (smallest) return smallest;
    throw new Error("could not compress image");
  } finally {
    source.close();
  }
}
