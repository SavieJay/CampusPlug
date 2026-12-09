/**
 * Generates committed static assets:
 *   public/icons/*.png       PWA icons (any + maskable) and Apple touch icon
 *   src/app/icon.svg         favicon
 *   public/seed/*.webp       placeholder photos for demo products (no third-party images or logos)
 * Run: npm run assets:generate
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { DEMO_PRODUCTS } from "../prisma/seed-data";

const root = join(__dirname, "..");
const BRAND = "#0b8050";
const ACCENT = "#fbb440";

function iconSvg(size: number, { maskable = false } = {}) {
  // Maskable icons keep the glyph inside the central 80% safe zone.
  const pad = maskable ? size * 0.2 : size * 0.12;
  const s = size - pad * 2;
  const u = s / 32;
  const g = (n: number) => pad + n * u;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${maskable ? 0 : size * 0.22}" fill="${BRAND}"/>
  <path d="M${g(12)} ${g(5)}v${7 * u}M${g(20)} ${g(5)}v${7 * u}" stroke="#fff" stroke-width="${3 * u}" stroke-linecap="round"/>
  <path d="M${g(8)} ${g(12)}h${16 * u}v${4 * u}a${8 * u} ${8 * u} 0 0 1 -${16 * u} 0z" fill="${ACCENT}"/>
  <path d="M${g(16)} ${g(24)}v${4 * u}" stroke="#fff" stroke-width="${3 * u}" stroke-linecap="round"/>
</svg>`;
}

function escapeXml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function wrap(text: string, max = 18): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > max && line) {
      lines.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

function productSvg(title: string, colour: string) {
  const lines = wrap(title.replace(/\s*\(.*\)$/, ""));
  const text = lines
    .map((l, i) => `<text x="300" y="${330 + i * 52 - (lines.length - 1) * 26}" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="44" font-weight="700" fill="#fff">${escapeXml(l)}</text>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${colour}"/><stop offset="1" stop-color="#111" stop-opacity="0.85"/></linearGradient></defs>
  <rect width="600" height="600" fill="url(#g)"/>
  <circle cx="300" cy="170" r="70" fill="#fff" fill-opacity="0.18"/>
  <text x="300" y="195" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="72" font-weight="700" fill="#fff">${escapeXml(title.charAt(0))}</text>
  ${text}
  <text x="300" y="560" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#fff" fill-opacity="0.7">Demo photo · CampusPlug</text>
</svg>`;
}

async function main() {
  const icons = join(root, "public/icons");
  const seed = join(root, "public/seed");
  mkdirSync(icons, { recursive: true });
  mkdirSync(seed, { recursive: true });

  for (const size of [192, 512]) {
    await sharp(Buffer.from(iconSvg(size))).png({ compressionLevel: 9 }).toFile(join(icons, `icon-${size}.png`));
  }
  await sharp(Buffer.from(iconSvg(512, { maskable: true }))).png({ compressionLevel: 9 }).toFile(join(icons, "maskable-512.png"));
  await sharp(Buffer.from(iconSvg(180, { maskable: true }))).png({ compressionLevel: 9 }).toFile(join(root, "src/app/apple-icon.png"));
  writeFileSync(join(root, "src/app/icon.svg"), iconSvg(32));

  for (const p of DEMO_PRODUCTS) {
    const out = join(seed, `${p.slug}.webp`);
    const info = await sharp(Buffer.from(productSvg(p.title, p.colour))).webp({ quality: 72 }).toFile(out);
    console.log(`seed/${p.slug}.webp ${Math.round(info.size / 1024)} KB`);
  }
  console.log("Assets generated.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
