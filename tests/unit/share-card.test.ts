import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { CARD, cardTitle, renderShareCard } from "@/server/share/card";

/** Noisy photo: the hardest case for the 100 KB limit. */
async function noisyPhoto(w = 1080, h = 1080) {
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919 + ((i / 3) | 0) * 104729) % 251;
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).webp({ quality: 80 }).toBuffer();
}

describe("share card", () => {
  it("is an 800×1000 JPEG of at most 100 KB, even for a very detailed photo", async () => {
    const jpg = await renderShareCard({
      title: "Plantain chips (pack of 10), lightly salted, made fresh every week on campus",
      priceLabel: "₦2,800",
      storeName: "Ada's Snacks",
      shortUrl: "campusplug.ng/s/ada-snacks",
      photo: await noisyPhoto(),
    });
    if (process.env.CARD_OUT) await writeFile(process.env.CARD_OUT, jpg);
    const meta = await sharp(jpg).metadata();
    expect(meta.format).toBe("jpeg");
    expect([meta.width, meta.height]).toEqual([CARD.width, CARD.height]);
    expect(jpg.byteLength).toBeLessThanOrEqual(CARD.maxBytes);
  }, 30_000);

  it("works without a photo", async () => {
    const jpg = await renderShareCard({ title: "Zobo", priceLabel: "From ₦1,200", storeName: "Kemi", shortUrl: "campusplug.ng/s/kemi", photo: null });
    expect((await sharp(jpg).metadata()).format).toBe("jpeg");
  });

  it("shortens long titles at a word boundary", () => {
    expect(cardTitle("Short title")).toBe("Short title");
    const t = cardTitle("Plantain chips (pack of 10), lightly salted, made fresh every week on campus");
    expect(t.length).toBeLessThanOrEqual(56);
    expect(t.endsWith("…")).toBe(true);
    expect(t).not.toMatch(/,…$/);
  });
});
