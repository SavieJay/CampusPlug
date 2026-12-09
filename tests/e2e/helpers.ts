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
  await expect(page.getByText(/we sent a code to/i)).toBeVisible();
  const code = await readOtp(page.request, toE164(localPhone));
  await page.getByLabel(/6-digit code/i).fill(code);
  await page.getByRole("button", { name: /verify and continue/i }).click();
}

/** Fails if the page scrolls sideways at the current viewport width. */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "page should not scroll horizontally").toBeLessThanOrEqual(0);
}
