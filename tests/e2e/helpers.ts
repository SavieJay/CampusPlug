import { expect, type APIRequestContext, type Page } from "@playwright/test";

export function randomLocalPhone(): string {
  // 0809 range, written the way students type it.
  return `0809${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`;
}

export function toE164(local: string): string {
  return `+234${local.replace(/\s/g, "").slice(1)}`;
}

/** Reads the latest OTP sent to a phone from the mock SMS outbox. */
export async function readOtp(request: APIRequestContext, phoneE164: string): Promise<string> {
  let code: string | null = null;
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/dev/outbox?phone=${encodeURIComponent(phoneE164)}`);
        code = (await res.json()).code;
        return code;
      },
      { timeout: 10_000 },
    )
    .toMatch(/^\d{6}$/);
  return code!;
}

/** Signs in through the real UI: phone → SMS code → verify. */
export async function signIn(page: Page, localPhone: string, next?: string) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  await page.getByLabel(/phone number/i).fill(localPhone);
  await page.getByRole("button", { name: /send code/i }).click();
  // The demo accounts sign in in several specs: if the last code was under a minute ago, wait it out.
  const sent = page.getByText(/we sent a code to/i);
  const cooldown = page.getByText(/Too many codes requested\. Try again in \d+s/);
  await expect(sent.or(cooldown)).toBeVisible();
  if (await cooldown.isVisible()) {
    const seconds = Number((await cooldown.textContent())!.match(/(\d+)s/)![1]);
    expect(seconds, "only the resend cooldown is waited out").toBeLessThanOrEqual(60);
    await page.waitForTimeout((seconds + 1) * 1000);
    await page.getByRole("button", { name: /send code/i }).click();
  }
  await expect(sent).toBeVisible();
  const code = await readOtp(page.request, toE164(localPhone));
  await page.getByLabel(/6-digit code/i).fill(code);
  await page.getByRole("button", { name: /verify and continue/i }).click();
}

/** Fails if the page scrolls sideways at the current viewport width. */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "page should not scroll horizontally").toBeLessThanOrEqual(0);
}

/** Signs up a brand-new supplier through onboarding and lands on the supplier dashboard. */
export async function signUpSupplier(page: Page, businessName: string, campusLabel = "UNILAG · University of Lagos") {
  await signIn(page, randomLocalPhone());
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("Your name").fill("E2E Supplier");
  await page.getByLabel("Your campus").selectOption({ label: campusLabel });
  await page.getByLabel(/I have stock to sell/i).check();
  await page.getByLabel("Business name").fill(businessName);
  await page.getByLabel(/I have read the privacy notice/i).check();
  await page.getByRole("button", { name: /finish setup/i }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/supplier");
  await expect(page.getByRole("heading", { name: businessName })).toBeVisible();
}

/**
 * A phone-camera-sized JPEG (3000×2250, a few MB): big enough that it must be compressed on the
 * device before upload. Built with sharp so no binary fixture is committed.
 */
export async function cameraPhoto(): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const sharp = (await import("sharp")).default;
  const width = 3000;
  const height = 2250;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const n = ((x * 7919 + y * 104729) % 97) - 48; // texture so the photo doesn't compress to nothing
      raw[i] = Math.max(0, Math.min(255, 200 - (y * 120) / height + n));
      raw[i + 1] = Math.max(0, Math.min(255, 120 + (x * 80) / width + n));
      raw[i + 2] = Math.max(0, Math.min(255, 60 + n));
    }
  }
  const buffer = await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
  return { name: "IMG_20261209_101500.jpg", mimeType: "image/jpeg", buffer };
}

/** Signs up a brand-new reseller through onboarding and lands on "My store". */
export async function signUpReseller(page: Page, storeName: string, slug: string, campusLabel = "UNILAG · University of Lagos") {
  await signIn(page, randomLocalPhone());
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("Your name").fill("E2E Reseller");
  await page.getByLabel("Your campus").selectOption({ label: campusLabel });
  await page.getByLabel(/I want to resell/i).check();
  await page.getByLabel("Store name").fill(storeName);
  await page.getByLabel("Store link").fill(slug);
  await page.getByLabel(/I have read the privacy notice/i).check();
  await page.getByRole("button", { name: /finish setup/i }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/reseller");
  await expect(page.getByRole("heading", { name: storeName })).toBeVisible();
}
