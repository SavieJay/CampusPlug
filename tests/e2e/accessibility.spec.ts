import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { randomLocalPhone, readOtp, signIn, toE164 } from "./helpers";

/**
 * Milestone 7: WCAG 2.1 A/AA checks (axe-core) on every kind of page at 360px, public and signed in. Any violation
 * fails, with the rule and the offending elements in the message.
 */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function expectAccessible(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("main")).not.toHaveAttribute("aria-busy", "true");
  await page.waitForLoadState("networkidle");
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const report = violations.map((v) => `${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join("\n    ")}`);
  expect(report, `${path}\n${report.join("\n")}`).toEqual([]);
}

async function signedIn(browser: Browser, phone: string, next: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, phone, next);
  await expect(page).toHaveURL(new RegExp(`${next}$`));
  return page;
}

test.describe("Milestone 7: accessibility", () => {
  test("public pages", async ({ page }) => {
    for (const path of ["/", "/login", "/s/ada-snacks", "/s/ada-snacks/p/CHPS2X", "/s/ada-snacks/p/CHPS2X/checkout", "/privacy", "/prohibited-items", "/offline", "/s/no-such-store"]) {
      await expectAccessible(page, path);
    }
  });

  test("an order's tracking page, in English and Pidgin", async ({ page }) => {
    await page.goto("/s/ada-snacks/p/ZOBO6P");
    await page.getByRole("button", { name: "Order now" }).click();
    await page.getByLabel("Pick it up at a pickup point").check();
    await page.getByLabel("Pickup point", { exact: true }).selectOption({ index: 1 });
    await page.getByLabel("Pay on delivery", { exact: false }).first().check();
    await page.getByLabel("Your name").fill("Ada11y Buyer");
    const phone = randomLocalPhone();
    await page.getByLabel("Phone number").fill(phone);
    await page.getByRole("button", { name: /confirm my phone/i }).click();
    await page.getByLabel("6-digit code").fill(await readOtp(page.request, toE164(phone)));
    await page.getByRole("button", { name: /place order/i }).click();
    await expect(page).toHaveURL(/\/o\/[A-Za-z0-9_-]{20,}$/);
    const tracking = new URL(page.url()).pathname;
    await expectAccessible(page, tracking);
    await page.context().addCookies([{ name: "cp_locale", value: "pcm", url: page.url() }]);
    await expectAccessible(page, tracking);
    await expectAccessible(page, "/s/ada-snacks/p/ZOBO6P");
  });

  test("signed-in pages: reseller, supplier, admin", async ({ browser }) => {
    test.setTimeout(150_000);
    const ada = await signedIn(browser, "08000000005", "/reseller");
    for (const path of ["/dashboard", "/reseller", "/reseller/catalogue", "/reseller/orders", "/reseller/settings", "/payouts", "/account"]) await expectAccessible(ada, path);
    await ada.goto("/reseller/catalogue");
    const catalogueItem = await ada.getByRole("link", { name: /Plantain chips/ }).first().getAttribute("href");
    if (catalogueItem) await expectAccessible(ada, catalogueItem);

    const titi = await signedIn(browser, "08000000002", "/supplier");
    for (const path of ["/supplier", "/supplier/orders", "/supplier/products/new", "/supplier/delivery", "/supplier/verify", "/payouts"]) await expectAccessible(titi, path);

    const admin = await signedIn(browser, "08000000001", "/admin");
    for (const path of ["/admin", "/admin/disputes", "/admin/refunds", "/admin/moderation", "/admin/verification", "/admin/payouts", "/admin/users?q=ada", "/admin/campuses", "/admin/settings"]) {
      await expectAccessible(admin, path);
    }
  });
});
