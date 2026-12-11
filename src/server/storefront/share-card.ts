import "server-only";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { createElement as h, type ReactNode } from "react";
import sharp from "sharp";
import { env } from "@/lib/env";
import { formatNaira } from "@/lib/money";
import { localStorageIfActive } from "@/server/providers/storage";

/**
 * Product share cards: a square JPEG with the photo, name, price and link, for WhatsApp chats and Status
 * and as the link preview (og:image). Always ≤100 KB, so it's cheap to send on 3G and well inside
 * WhatsApp's preview limit (DECISIONS D35).
 *
 * Text is laid out by Satori (next/og) with its bundled font, so rendering needs no system fonts. Satori
 * downloads glyphs its font lacks (emoji, other scripts) from the internet; the card's text is limited
 * to characters the font has, so rendering never makes a network request. The naira sign isn't in the
 * font either, so it's drawn as a vector.
 */

export const SHARE_CARD = {
  size: 1080,
  maxBytes: 100 * 1024,
  photoHeight: 620,
} as const;

const BRAND = "#0b8050";
const BRAND_DARK = "#075c3a";
const ACCENT = "#fbb440";
const INK = "#1c1917";
const MUTED = "#57534e";

export type ShareCardInput = {
  title: string;
  priceKobo: number;
  /** Options have different prices: shows "from ₦X". */
  priceVaries: boolean;
  storeName: string;
  campus: string | null;
  /** Shown at the bottom, without the scheme, e.g. "campusplug.ng/s/ada-snacks/p/NDL4KC". */
  link: string;
  payOnDelivery: boolean;
  soldOut: boolean;
  /** Cover photo bytes (any format sharp reads), or null for a plain card. */
  photo: Uint8Array | null;
};

/**
 * Characters the bundled font (Geist) can draw, found by rendering each one with network access off.
 * Satori can't position combining marks (they drift after the letter), so accents are only kept when
 * they compose into one character the font has: Yoruba "ṣọ̀kọ̀tọ̀" is drawn as "sọkọtọ", and Hausa ɓ ɗ ƙ ƴ
 * as b d k y, the way many people type them. Emoji and other scripts are dropped. Tested by rendering
 * Nigerian-language text with network access disabled.
 */
const CARD_SAFE =
  /^[\u0020-\u007e\u00a0-\u00ac\u00ae-\u0113\u0116-\u012b\u012e-\u0137\u0139-\u013e\u0141-\u0148\u014a-\u014d\u0150-\u017e\u018f\u0192\u01a0\u01a1\u01af\u01b0\u01cd\u01ce\u01e4-\u01e9\u0218-\u021b\u0259\u1e20\u1e21\u1e80-\u1e85\u1e9e\u1ea0-\u1ef9\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2032\u2033\u2039\u203a\u20ac]$/u;

/** Letters the font lacks that have no accented form to fall back from. */
const PLAIN_LETTER: Record<string, string> = {
  "\u0181": "B", "\u0253": "b", "\u018a": "D", "\u0257": "d", "\u0198": "K", "\u0199": "k", "\u01b3": "Y", "\u01b4": "y",
  "\u0190": "E", "\u025b": "e", "\u0186": "O", "\u0254": "o", "\u20a6": "N",
};

/** One letter and its accents → the most accented single character the font can draw, or "". */
function drawableCluster(cluster: string): string {
  const composed = cluster.normalize("NFC");
  if ([...composed].length === 1) {
    if (CARD_SAFE.test(composed)) return composed;
    if (composed in PLAIN_LETTER) return PLAIN_LETTER[composed]!;
  }
  const [base = "", ...marks] = [...cluster.normalize("NFD")];
  let current = CARD_SAFE.test(base) ? base : (PLAIN_LETTER[base] ?? (/\s/.test(base) ? " " : ""));
  if (current === "" || current === " ") return current;
  for (const mark of marks) {
    const candidate = (current + mark).normalize("NFC");
    if ([...candidate].length === 1 && CARD_SAFE.test(candidate)) current = candidate;
  }
  return current;
}

/** Card-safe text: every character drawable by the bundled font (see above), spaces collapsed, shortened with "…". */
export function cardText(input: string, maxLength = 200): string {
  const clusters = input.normalize("NFC").match(/\P{M}\p{M}*|\p{M}+/gu) ?? [];
  const collapsed = clusters.map(drawableCluster).join("").replace(/\s+/g, " ").trim();
  const chars = [...collapsed];
  return chars.length > maxLength ? `${chars.slice(0, maxLength - 1).join("").trimEnd()}…` : collapsed;
}

/** The naira sign as a vector glyph sized to sit beside text of `size` px. */
function nairaSign(size: number, color: string) {
  const w = Math.round(size * 0.62);
  const hgt = Math.round(size * 0.74);
  return h(
    "svg",
    { width: w, height: hgt, viewBox: "0 0 62 74", style: { marginRight: Math.round(size * 0.04), marginTop: Math.round(size * 0.04) } },
    h("path", { d: "M14 70V4l34 66V4", fill: "none", stroke: color, strokeWidth: 9, strokeLinejoin: "round", strokeLinecap: "round" }),
    h("path", { d: "M3 30h56M3 46h56", fill: "none", stroke: color, strokeWidth: 6, strokeLinecap: "round" }),
  );
}

function price(kobo: number, size: number, color: string) {
  const digits = formatNaira(kobo).replace("₦", "");
  return h("div", { style: { display: "flex", alignItems: "center", fontSize: size, color, lineHeight: 1 } }, nairaSign(size, color), digits);
}

function badge(text: string, background: string, color: string): ReactNode {
  return h(
    "div",
    { style: { display: "flex", padding: "10px 22px", borderRadius: 999, background, color, fontSize: 28, marginRight: 14 } },
    text,
  );
}

function logo() {
  return h(
    "div",
    { style: { display: "flex", alignItems: "center", padding: "12px 22px", borderRadius: 999, background: "rgba(255,255,255,0.94)" } },
    h(
      "svg",
      { width: 40, height: 40, viewBox: "0 0 32 32", style: { marginRight: 10 } },
      h("rect", { width: 32, height: 32, rx: 9, fill: BRAND }),
      h("path", { d: "M12 7v5M20 7v5", stroke: "#fff", strokeWidth: 2.6, strokeLinecap: "round" }),
      h("path", { d: "M9 12h14v4a7 7 0 0 1-14 0v-4Z", fill: ACCENT }),
      h("path", { d: "M16 23v3", stroke: "#fff", strokeWidth: 2.6, strokeLinecap: "round" }),
    ),
    h("div", { style: { display: "flex", fontSize: 30, color: BRAND_DARK } }, "Campus", h("span", { style: { color: "#c47d0e" } }, "Plug")),
  );
}

async function photoDataUrl(photo: Uint8Array | null): Promise<string | null> {
  if (!photo) return null;
  try {
    const jpeg = await sharp(photo, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(SHARE_CARD.size, SHARE_CARD.photoHeight, { fit: "cover", position: "attention" })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 86 })
      .toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  } catch {
    return null; // unreadable photo: plain card
  }
}

function cardElement(input: ShareCardInput, photo: string | null) {
  const { size, photoHeight } = SHARE_CARD;
  const title = cardText(input.title, 72);
  const store = cardText(input.storeName, 40);
  const campus = input.campus ? cardText(input.campus, 30) : "";
  const link = cardText(input.link, 60);
  const badges: ReactNode[] = [];
  if (input.soldOut) badges.push(badge("Sold out", "#e7e5e4", INK));
  else if (input.payOnDelivery) badges.push(badge("Pay on delivery", "#fef3c7", "#92400e"));
  if (campus) badges.push(badge(`Delivered on ${campus}`, "#e6f4ee", BRAND_DARK));

  return h(
    "div",
    { style: { width: size, height: size, display: "flex", flexDirection: "column", background: "#ffffff" } },
    h(
      "div",
      { style: { position: "relative", display: "flex", width: size, height: photoHeight, background: "#e7e5e4" } },
      photo ? h("img", { src: photo, width: size, height: photoHeight, style: { width: size, height: photoHeight, objectFit: "cover" } }) : null,
      h("div", { style: { position: "absolute", top: 32, left: 32, display: "flex" } }, logo()),
    ),
    h(
      "div",
      { style: { display: "flex", flexDirection: "column", flexGrow: 1, padding: "34px 48px 0 48px" } },
      h("div", { style: { display: "flex", fontSize: 46, lineHeight: 1.18, color: INK, maxHeight: 112, overflow: "hidden" } }, title),
      h(
        "div",
        { style: { display: "flex", alignItems: "flex-end", marginTop: 22 } },
        input.priceVaries ? h("div", { style: { display: "flex", fontSize: 34, color: MUTED, marginRight: 14, marginBottom: 8 } }, "from") : null,
        price(input.priceKobo, 88, BRAND),
      ),
      h("div", { style: { display: "flex", marginTop: 24 } }, ...badges),
    ),
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          height: 112,
          padding: "0 48px",
          background: BRAND,
          color: "#ffffff",
        },
      },
      h("div", { style: { display: "flex", fontSize: 30, lineHeight: 1.2 } }, `Order from ${store}`),
      h("div", { style: { display: "flex", fontSize: 26, lineHeight: 1.3, color: "#d1fae5" } }, link),
    ),
  );
}

/** Renders the card and compresses it to ≤100 KB, stepping JPEG quality, then size, down until it fits. */
export async function renderShareCard(input: ShareCardInput): Promise<{ data: Buffer; width: number; height: number; quality: number }> {
  const photo = await photoDataUrl(input.photo);
  const response = new ImageResponse(cardElement(input, photo), { width: SHARE_CARD.size, height: SHARE_CARD.size });
  const png = Buffer.from(await response.arrayBuffer());

  for (const width of [SHARE_CARD.size, 900, 720, 540]) {
    for (const quality of [80, 72, 64, 56, 48, 40]) {
      const data = await sharp(png)
        .resize(width, width)
        .jpeg({ quality, mozjpeg: true, chromaSubsampling: "4:2:0" })
        .toBuffer();
      if (data.byteLength <= SHARE_CARD.maxBytes) return { data, width, height: width, quality };
    }
  }
  throw new Error("share card could not be compressed under the size limit");
}

// ───────────────────────────── Photos and caching ─────────────────────────────

const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

async function fetchCapped(url: string): Promise<Uint8Array | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: "error" });
  if (!res.ok) return null;
  if (Number(res.headers.get("content-length") ?? 0) > MAX_PHOTO_BYTES) return null;
  const data = new Uint8Array(await res.arrayBuffer());
  return data.byteLength <= MAX_PHOTO_BYTES ? data : null;
}

/**
 * The cover photo's bytes, wherever it's stored: local disk, a seed file under public/, or the S3 bucket's
 * public URL. URLs come from our own database (written by the storage provider), never from a request.
 * Returns null on any failure so the card falls back to a plain one.
 */
export async function readCoverPhoto(cover: { url: string; storageKey: string } | null): Promise<Uint8Array | null> {
  if (!cover) return null;
  try {
    const local = localStorageIfActive();
    if (local && cover.storageKey.startsWith("products/") && cover.url.startsWith("/media/")) return await local.read(cover.storageKey);
    if (/^\/seed\/[a-z0-9-]+\.webp$/.test(cover.url)) {
      const file = await readFile(join(process.cwd(), "public", cover.url)).catch(() => null);
      return file ?? (await fetchCapped(new URL(cover.url, env().APP_URL).toString()));
    }
    if (cover.url.startsWith("https://")) return await fetchCapped(cover.url);
    return null;
  } catch {
    return null;
  }
}

/** Cards are rebuilt only when what's on them changes: the key covers every input, the photo by its URL. */
export function shareCardKey(input: Omit<ShareCardInput, "photo">, photoUrl: string | null): string {
  return createHash("sha256")
    .update(JSON.stringify({ v: 1, ...input, photoUrl }))
    .digest("base64url")
    .slice(0, 32);
}

const MAX_CACHED_CARDS = 64;
const cache = new Map<string, Buffer>();

/** A small in-process LRU of rendered cards, so a link shared to a busy group is rendered once. */
export async function cachedShareCard(key: string, render: () => Promise<Buffer>): Promise<Buffer> {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const data = await render();
  cache.set(key, data);
  if (cache.size > MAX_CACHED_CARDS) cache.delete(cache.keys().next().value!);
  return data;
}
