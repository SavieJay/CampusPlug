import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cachedShareCard, cardText, renderShareCard, SHARE_CARD, shareCardKey, type ShareCardInput } from "@/server/storefront/share-card";

/** A 1080px photo full of fine texture: the hardest kind of picture to compress. */
async function noisyPhoto(width = 1080, height = 1080): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919 + ((i / 3) | 0) * 104729) % 251;
  return sharp(raw, { raw: { width, height, channels: 3 } }).webp({ quality: 90 }).toBuffer();
}

const base: Omit<ShareCardInput, "photo"> = {
  title: "Instant noodles, chicken flavour (carton of 40)",
  priceKobo: 1_200_000,
  priceVaries: false,
  storeName: "Ada's Snacks Plug",
  campus: "UNILAG",
  link: "campusplug.ng/s/ada-snacks/p/NDL4KC",
  payOnDelivery: true,
  soldOut: false,
};

// Satori fetches glyphs its font lacks from the internet. Cards must never trigger that. (next/og loads
// its own WebAssembly through data: URLs, which are let through.)
const realFetch = globalThis.fetch;
const networkCalls: string[] = [];
beforeEach(() => {
  networkCalls.length = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("data:")) return realFetch(input, init);
    networkCalls.push(url);
    throw new Error(`network access during card rendering: ${url}`);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("share card", () => {
  it("is a square JPEG of at most 100 KB, even for a hard-to-compress photo", async () => {
    const card = await renderShareCard({ ...base, photo: await noisyPhoto() });
    expect(card.data.byteLength).toBeLessThanOrEqual(SHARE_CARD.maxBytes);
    const meta = await sharp(card.data).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(meta.height);
    expect(meta.width).toBeGreaterThanOrEqual(720);
    expect(networkCalls).toEqual([]);
    if (process.env.CARD_PREVIEW_DIR) await writeFile(`${process.env.CARD_PREVIEW_DIR}/card-noisy.jpg`, card.data);
  });

  it("keeps full size for an ordinary product photo", async () => {
    const photo = await sharp("public/seed/plantain-chips.webp").toBuffer();
    const card = await renderShareCard({ ...base, title: "Plantain chips (pack of 10)", priceKobo: 280_000, priceVaries: true, photo });
    expect(card.width).toBe(SHARE_CARD.size);
    expect(card.data.byteLength).toBeLessThanOrEqual(SHARE_CARD.maxBytes);
    if (process.env.CARD_PREVIEW_DIR) await writeFile(`${process.env.CARD_PREVIEW_DIR}/card-seed.jpg`, card.data);
  });

  it("renders without a photo, and when the photo can't be read", async () => {
    const none = await renderShareCard({ ...base, photo: null });
    const broken = await renderShareCard({ ...base, photo: new Uint8Array([1, 2, 3, 4]) });
    for (const card of [none, broken]) {
      expect(card.data.byteLength).toBeLessThanOrEqual(SHARE_CARD.maxBytes);
      expect((await sharp(card.data).metadata()).format).toBe("jpeg");
    }
  });

  it("writes Nigerian-language text with letters the bundled font has, offline", async () => {
    // Accents that compose into one character the font has are kept (ẹ ọ ụ ị à é…); tone marks stacked on
    // top of those, and letters like ṣ ṅ, fall back to the nearest letter the font has.
    expect(cardText("Ẹ̀wà agoyin, ọ̀gẹ̀dẹ̀, ṣọ̀kọ̀tọ̀, Ṣadé")).toBe("Ẹwà agoyin, ọgẹdẹ, sọkọtọ, Sadé");
    expect(cardText("Ụlọ akwụkwọ ị ṅ Ṅ")).toBe("Ụlọ akwụkwọ ị n N");
    expect(cardText("Ɓaƙi ɗan ƴaƴa Ƙano")).toBe("Baki dan yaya Kano");
    expect(cardText("“Fresh” 50% off… — Ọlá's")).toBe("“Fresh” 50% off… — Ọlá's");
    const title = "Ẹ̀wà agoyin ṣọ̀kọ̀tọ̀ Ụlọ ṅ Ɓaƙi ɗan ƴaƴa";
    expect(cardText(title)).not.toMatch(/\p{M}/u); // no loose combining marks: Satori can't place them
    await renderShareCard({ ...base, title, storeName: "Ọlá's Ṣọ̀ọ̀bù", photo: null });
    expect(networkCalls).toEqual([]);
  });

  it("drops emoji and other characters the font can't draw, and spells ₦ as N", async () => {
    expect(cardText("🔥 Hot deal 🔥  zobo ₦500 每日")).toBe("Hot deal zobo N500");
    await renderShareCard({ ...base, title: "🔥 Hot deal 🔥 zobo ₦500 每日", storeName: "Ada 💚", photo: null });
    expect(networkCalls).toEqual([]);
  });

  it("shortens long text with an ellipsis", () => {
    expect(cardText("a".repeat(300), 10)).toBe(`${"a".repeat(9)}…`);
  });
});

describe("share card cache", () => {
  it("changes key when anything on the card changes", () => {
    const k = shareCardKey(base, "/seed/a.webp");
    expect(shareCardKey(base, "/seed/a.webp")).toBe(k);
    expect(shareCardKey({ ...base, priceKobo: base.priceKobo + 100 }, "/seed/a.webp")).not.toBe(k);
    expect(shareCardKey(base, "/seed/b.webp")).not.toBe(k);
    expect(shareCardKey({ ...base, soldOut: true }, "/seed/a.webp")).not.toBe(k);
  });

  it("renders each card once", async () => {
    const render = vi.fn(async () => Buffer.from("card"));
    await cachedShareCard("same-key-test", render);
    await cachedShareCard("same-key-test", render);
    expect(render).toHaveBeenCalledTimes(1);
  });
});
