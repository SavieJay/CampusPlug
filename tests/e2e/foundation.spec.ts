import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, randomLocalPhone, readOtp, signIn, toE164 } from "./helpers";

test.describe("Milestone 1: foundation", () => {
  test("public pages fit a 360px screen", async ({ page }) => {
    for (const path of ["/", "/login", "/privacy", "/prohibited-items", "/s/ada-snacks", "/offline"]) {
      await page.goto(path);
      await expect(page.locator("main")).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
  });

  test("new user signs up with a phone OTP, becomes a reseller and opens their store", async ({ page }) => {
    const phone = randomLocalPhone();
    const slug = `e2e-${Date.now().toString(36)}`;

    await signIn(page, phone);
    await expect(page).toHaveURL(/\/onboarding$/);

    await page.getByLabel("Your name").fill("Chidi Okeke");
    await page.getByLabel("Your campus").selectOption({ label: "UNILAG · University of Lagos" });
    await page.getByLabel(/I want to resell/i).check();
    await page.getByLabel("Store name").fill("Chidi Gadgets");
    await page.getByLabel("Store link").fill(slug);
    await page.getByLabel(/I have read the privacy notice/i).check();
    await expectNoHorizontalScroll(page);
    await page.getByRole("button", { name: /finish setup/i }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Hi Chidi" })).toBeVisible();
    await page.getByRole("link", { name: /my store/i }).click();
    await expect(page.getByRole("heading", { name: "Chidi Gadgets" })).toBeVisible();
    const wa = page.getByRole("link", { name: /share on whatsapp/i });
    await expect(wa).toHaveAttribute("href", new RegExp(`^https://wa\\.me/\\?text=.*${slug}`));
    await expectNoHorizontalScroll(page);

    await page.goto(`/s/${slug}`);
    await expect(page.getByRole("heading", { name: "Chidi Gadgets" })).toBeVisible();
    await expect(page.getByText(/no products yet/i)).toBeVisible();
  });

  test("onboarding requires consent", async ({ page }) => {
    await signIn(page, randomLocalPhone());
    await expect(page).toHaveURL(/\/onboarding$/);
    await page.getByLabel("Your name").fill("No Consent");
    await page.getByLabel("Your campus").selectOption({ index: 1 });
    await page.getByRole("button", { name: /finish setup/i }).click();
    await expect(page.getByText(/accept the privacy notice/i)).toBeVisible();
    await expect(page).toHaveURL(/\/onboarding$/);
  });

  test("a wrong code is rejected with attempts left", async ({ page }) => {
    const phone = randomLocalPhone();
    await page.goto("/login");
    await page.getByLabel(/phone number/i).fill(phone);
    await page.getByRole("button", { name: /send code/i }).click();
    const code = await readOtp(page.request, toE164(phone));
    const wrong = code === "000000" ? "111111" : "000000";
    await page.getByLabel(/6-digit code/i).fill(wrong);
    await page.getByRole("button", { name: /verify and continue/i }).click();
    await expect(page.getByText(/not correct\. 4 attempts left/i)).toBeVisible();
  });

  test("a new supplier gets the supplier dashboard; other role areas are protected", async ({ page }) => {
    // Fresh numbers every run: fixed demo numbers would hit the OTP resend cooldown on quick re-runs.
    await signIn(page, randomLocalPhone());
    await page.getByLabel("Your name").fill("Titi Supplier");
    await page.getByLabel("Your campus").selectOption({ label: "UI · University of Ibadan" });
    await page.getByLabel(/I have stock to sell/i).check();
    await page.getByLabel("Business name").fill("Titi Wholesale Ibadan");
    await page.getByLabel(/I have read the privacy notice/i).check();
    await page.getByRole("button", { name: /finish setup/i }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.getByRole("link", { name: /supplier dashboard/i }).click();
    await expect(page.getByRole("heading", { name: "Titi Wholesale Ibadan" })).toBeVisible();
    await expect(page.getByText(/verify your identity \(BVN or NIN\)/i)).toBeVisible();
    await expect(page.getByText(/haven't listed any products yet/i)).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Without the admin or reseller role, those areas send the user back with an explanation.
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/dashboard\?need=admin$/);
    await expect(page.getByText(/you need to set up admin access first/i)).toBeVisible();
    await page.goto("/reseller");
    await expect(page).toHaveURL(/\/dashboard\?need=reseller$/);
    await expect(page.getByRole("link", { name: /set it up now/i })).toHaveAttribute("href", "/onboarding?add=reseller");
  });

  test("signed-out visitors are sent to sign in", async ({ page }) => {
    await page.goto("/reseller");
    await expect(page).toHaveURL(/\/login\?next=%2Freseller$/);
  });

  test("APIs reject unauthenticated and cross-site requests", async ({ request, baseURL }) => {
    const unauth = await request.post("/api/account/onboarding", { data: {}, headers: { Origin: baseURL! } });
    expect(unauth.status()).toBe(401);
    const cross = await request.post("/api/auth/otp/request", { data: { phone: "08031234567" }, headers: { Origin: "https://evil.example" } });
    expect(cross.status()).toBe(403);
    const del = await request.delete("/api/account", { data: { confirm: "DELETE" }, headers: { Origin: baseURL! } });
    expect(del.status()).toBe(401);
  });

  test("buyer-facing storefront shows selling prices only", async ({ page }) => {
    await page.goto("/s/ada-snacks");
    await expect(page.getByRole("heading", { name: "Ada's Snacks Plug" })).toBeVisible();
    await expect(page.getByText("₦12,000")).toBeVisible(); // noodles: ₦11,500 base + ₦500 margin
    await expect(page.getByText("₦11,500")).toHaveCount(0);
  });

  test("app is installable: manifest, icons and service worker", async ({ page, request }) => {
    const manifest = await (await request.get("/manifest.webmanifest")).json();
    expect(manifest).toMatchObject({ name: "CampusPlug", display: "standalone", start_url: expect.stringMatching(/^\/dashboard/) });
    for (const icon of manifest.icons) expect((await request.get(icon.src)).ok()).toBe(true);
    expect(manifest.icons.some((i: { purpose: string }) => i.purpose === "maskable")).toBe(true);

    await page.goto("/");
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
    const swActive = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return !!reg.active;
    });
    expect(swActive).toBe(true);
  });

  test("Pidgin can be switched on from the footer", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Pidgin" }).click();
    await expect(page.getByRole("heading", { name: "Enter or open account" })).toBeVisible();
    await page.getByRole("button", { name: "English" }).click();
    await expect(page.getByRole("heading", { name: "Sign in or create an account" })).toBeVisible();
  });

  test("a user can delete their account", async ({ page }) => {
    const phone = randomLocalPhone();
    await signIn(page, phone);
    await page.getByLabel("Your name").fill("Temp User");
    await page.getByLabel("Your campus").selectOption({ index: 2 });
    await page.getByLabel(/I have read the privacy notice/i).check();
    await page.getByRole("button", { name: /finish setup/i }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.goto("/account");
    await page.getByLabel(/type delete to confirm/i).fill("DELETE");
    await page.getByRole("button", { name: /delete my account/i }).click();
    await expect(page).toHaveURL(/\/\?deleted=1$/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });
});
