import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";

/**
 * The share card a reseller posts to WhatsApp Status or Instagram, also used as the link preview
 * (og:image): product photo, title, selling price and "Order now". 800×1000 (4:5, Instagram's
 * portrait size), JPEG, at most 100 KB so it's cheap to download and send on 3G.
 */

export const CARD = { width: 800, height: 1000, photo: 800, maxBytes: 100 * 1024 } as const;

type Font = { name: string; data: ArrayBuffer; weight: 400 | 700; style: "normal" };
let fontsPromise: Promise<Font[]> | undefined;

/** Noto Sans subsets that include ₦; the font bundled with next/og doesn't (assets/fonts/README.md). */
function loadFonts(): Promise<Font[]> {
  fontsPromise ??= Promise.all(
    (
      [
        ["NotoSans-Regular.subset.ttf", 400],
        ["NotoSans-Bold.subset.ttf", 700],
      ] as const
    ).map(async ([file, weight]) => {
      const buf = await readFile(join(process.cwd(), "assets", "fonts", file));
      const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      return { name: "Noto Sans", data, weight, style: "normal" as const };
    }),
  );
  return fontsPromise;
}

/** Keeps titles to two lines on the card. */
export function cardTitle(title: string, max = 56): string {
  const t = title.trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:-]+$/, "")}…`;
}

export type CardInput = {
  title: string;
  /** e.g. "₦2,800" or "From ₦2,800". */
  priceLabel: string;
  storeName: string;
  /** e.g. "campusplug.ng/s/ada-snacks". */
  shortUrl: string;
  photo: Uint8Array | null;
};

export async function renderShareCard(input: CardInput): Promise<Buffer> {
  const [fonts, photoUri] = await Promise.all([
    loadFonts(),
    input.photo
      ? sharp(input.photo)
          .resize(CARD.photo, CARD.photo, { fit: "cover", position: "attention" })
          .jpeg({ quality: 82 })
          .toBuffer()
          .then((b) => `data:image/jpeg;base64,${b.toString("base64")}`)
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  const png = await new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", backgroundColor: "#0b5d3b", fontFamily: "Noto Sans" }}>
        <div style={{ width: CARD.photo, height: CARD.photo, display: "flex", position: "relative", backgroundColor: "#e7e5e4" }}>
          {photoUri ? (
            // eslint-disable-next-line @next/next/no-img-element -- rendered by Satori, not the browser
            <img src={photoUri} width={CARD.photo} height={CARD.photo} alt="" style={{ objectFit: "cover" }} />
          ) : (
            <div style={{ display: "flex", width: "100%", height: "100%", alignItems: "center", justifyContent: "center", fontSize: 44, color: "#57534e", padding: 60, textAlign: "center" }}>
              {cardTitle(input.title, 80)}
            </div>
          )}
          <div
            style={{
              position: "absolute",
              top: 24,
              left: 24,
              display: "flex",
              backgroundColor: "rgba(0,0,0,0.55)",
              color: "#ffffff",
              fontSize: 24,
              fontWeight: 700,
              padding: "8px 16px",
              borderRadius: 999,
            }}
          >
            {input.storeName}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", flexGrow: 1, padding: "20px 28px 18px", color: "#ffffff", justifyContent: "space-between" }}>
          <div style={{ display: "flex", fontSize: 30, fontWeight: 700, lineHeight: 1.2 }}>{cardTitle(input.title)}</div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", fontSize: 50, fontWeight: 700, color: "#fde047", lineHeight: 1.05 }}>{input.priceLabel}</div>
              <div style={{ display: "flex", fontSize: 20, color: "rgba(255,255,255,0.85)", marginTop: 4 }}>{input.shortUrl}</div>
            </div>
            <div style={{ display: "flex", backgroundColor: "#ffffff", color: "#0b5d3b", fontSize: 28, fontWeight: 700, padding: "14px 26px", borderRadius: 999 }}>
              Order now
            </div>
          </div>
        </div>
      </div>
    ),
    { width: CARD.width, height: CARD.height, fonts },
  ).arrayBuffer();

  // Satori renders PNG (~1 MB with a photo); JPEG at stepped quality brings it under 100 KB.
  for (const quality of [80, 72, 64, 56, 48]) {
    const jpg = await sharp(Buffer.from(png)).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (jpg.byteLength <= CARD.maxBytes) return jpg;
  }
  return sharp(Buffer.from(png)).resize(640, 800).jpeg({ quality: 60, mozjpeg: true }).toBuffer();
}
