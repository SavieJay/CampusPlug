/**
 * Lighthouse mobile audit of the main pages (PLAN §6, milestone 7), written to docs/lighthouse/.
 *
 *   npm run build && npm run db:seed
 *   ALLOW_MOCK_PROVIDERS=true SMS_PROVIDER=mock npm run start -- -p 3100   (in another terminal)
 *   npm run lighthouse -- http://localhost:3100
 *
 * Mobile form factor with Lighthouse's default simulated throttling (slow 4G, 4× CPU). Each page runs three times
 * and the run with the median performance score is kept. Signed-in pages use a short-lived session for a demo
 * account, deleted afterwards. Tracking tokens are blanked out of the saved reports.
 */
import "dotenv/config";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import * as chromeLauncher from "chrome-launcher";
import type lighthouse from "lighthouse";
import { ReportGenerator } from "lighthouse/report/generator/report-generator.js";
import { createDbClient } from "../src/server/db";
import { createSession, SESSION_COOKIE } from "../src/server/auth/sessions";

type Result = NonNullable<Awaited<ReturnType<typeof lighthouse>>>["lhr"];

const BASE = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
const OUT = path.resolve(import.meta.dirname, "../docs/lighthouse");
const RUNS = 3;
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"] as const;
const LIGHTHOUSE_CLI = path.join(path.dirname(createRequire(import.meta.url).resolve("lighthouse/package.json")), "cli/index.js");

/**
 * One Lighthouse run, in its own Node process: Lighthouse sends some of its functions to the page as source,
 * and running it under tsx would add helpers to them that don't exist in the page.
 */
async function audit(url: string, port: number, cookie?: string): Promise<Result> {
  const args = [
    LIGHTHOUSE_CLI,
    url,
    `--port=${port}`,
    "--output=json",
    "--output-path=stdout",
    "--quiet",
    `--only-categories=${CATEGORIES.join(",")}`,
    ...(cookie ? [`--extra-headers=${JSON.stringify({ Cookie: cookie })}`] : []),
  ];
  const { stdout } = await promisify(execFile)(process.execPath, args, { maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(stdout) as Result;
}

async function main() {
  const db = createDbClient();
  const sessions: string[] = [];
  const cookieFor = async (phone: string) => {
    const user = await db.user.findUniqueOrThrow({ where: { phone } });
    const s = await createSession(db, user.id, { userAgent: "lighthouse" });
    sessions.push(user.id);
    return `${SESSION_COOKIE}=${s.token}`;
  };

  // A real order for the tracking page: the newest on Ada's demo store.
  const order = await db.order.findFirst({ where: { storefront: { slug: "ada-snacks" } }, orderBy: { createdAt: "desc" }, select: { trackingToken: true } });

  const pages: { name: string; title: string; url: string; cookie?: string; note?: string }[] = [
    { name: "home", title: "Home", url: "/" },
    { name: "store", title: "Storefront", url: "/s/ada-snacks" },
    { name: "product", title: "Product page", url: "/s/ada-snacks/p/CHPS2X" },
    { name: "checkout", title: "Checkout", url: "/s/ada-snacks/p/CHPS2X/checkout", note: "noindex on purpose, so SEO's \"page is blocked from indexing\" fails" },
    ...(order ? [{ name: "tracking", title: "Order tracking", url: `/o/${order.trackingToken}`, note: "noindex on purpose (secret link)" }] : []),
    { name: "login", title: "Sign in", url: "/login" },
    { name: "catalogue", title: "Reseller catalogue (signed in)", url: "/reseller/catalogue", cookie: await cookieFor("+2348000000005") },
    { name: "supplier", title: "Supplier dashboard (signed in)", url: "/supplier", cookie: await cookieFor("+2348000000002") },
  ];

  const chrome = await chromeLauncher.launch({
    chromePath: process.env.CHROME_PATH ?? process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    chromeFlags: ["--headless=new", "--no-sandbox"],
  });
  const rows: string[] = [];
  try {
    await mkdir(OUT, { recursive: true });
    for (const page of pages) {
      // Warm the server first so a cold start isn't measured.
      await fetch(BASE + page.url, { headers: page.cookie ? { cookie: page.cookie } : {} });
      const runs: Result[] = [];
      for (let i = 0; i < RUNS; i++) {
        runs.push(await audit(BASE + page.url, chrome.port, page.cookie));
      }
      runs.sort((a, b) => (a.categories.performance?.score ?? 0) - (b.categories.performance?.score ?? 0));
      const lhr = runs[Math.floor(runs.length / 2)]!;
      const scores = CATEGORIES.map((c) => Math.round((lhr.categories[c]?.score ?? 0) * 100));
      const metric = (id: string) => lhr.audits[id]?.displayValue ?? "–";
      let html: string = ReportGenerator.generateReportHtml(lhr);
      if (order) html = html.replaceAll(order.trackingToken, "TRACKING-TOKEN");
      await writeFile(path.join(OUT, `${page.name}.html`), html);
      const label = page.url.startsWith("/o/") ? "/o/&lt;token&gt;" : page.url;
      rows.push(
        `| [${page.title}](${page.name}.html) \`${label}\` | ${scores.join(" | ")} | ${metric("first-contentful-paint")} | ${metric("largest-contentful-paint")} | ${metric("total-blocking-time")} | ${metric("cumulative-layout-shift")} |${page.note ? ` ${page.note}` : ""}`,
      );
      console.info(page.name, scores.join(" "));
    }
  } finally {
    await chrome.kill();
    await db.session.deleteMany({ where: { userId: { in: sessions }, userAgent: "lighthouse" } });
    await db.$disconnect();
  }

  const date = new Date().toISOString().slice(0, 10);
  const lhVersion = (await import("lighthouse/package.json", { with: { type: "json" } })).default.version;
  await writeFile(
    path.join(OUT, "README.md"),
    `# Lighthouse report (mobile)

Run on ${date} with Lighthouse ${lhVersion}: mobile form factor, simulated slow 4G and 4× CPU slowdown, against a production
build on mock providers with the demo data. Each page ran ${RUNS} times; the median run (by performance) is kept. Regenerate
with \`npm run lighthouse\` (see \`scripts/lighthouse.ts\`).

| Page | Performance | Accessibility | Best practices | SEO | FCP | LCP | TBT | CLS | Notes |
|---|---|---|---|---|---|---|---|---|---|
${rows.join("\n")}

The target is 90+ in every category (PLAN §6). Exceptions, on purpose:
- **SEO on checkout and tracking pages:** they are \`noindex\` (a checkout has nothing to index; a tracking link is secret, D44),
  which Lighthouse counts as a failed SEO check.
- **Meta description on store and product pages:** Next.js streams page metadata after the first paint for ordinary browsers
  (faster on 3G). Link-preview bots and crawlers that don't run JavaScript (WhatsApp, Facebook, X, Telegram, LinkedIn, Slack,
  Bing and others) get it in \`<head>\`, and Googlebot runs JavaScript. Current Lighthouse no longer sends the
  \`Chrome-Lighthouse\` token Next.js looks for, so it audits the streamed page and misses the description.
`,
  );
  console.info(`Wrote ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
