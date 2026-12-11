import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { expectNoHorizontalScroll, randomLocalPhone, readOtp, signIn, toE164 } from "./helpers";

const ADMIN = "08000000001";
const TUNDE = "08000000004"; // supplier of the power bank (PWRBNK) in Ada's demo store

async function readCodeFrom(request: APIRequestContext, phoneE164: string, pattern: RegExp): Promise<string> {
  let code: string | null = null;
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/dev/outbox?phone=${encodeURIComponent(phoneE164)}`);
        const body = (await res.json()) as { message: { body: string; otpCode?: string } | null };
        code = body.message && pattern.test(body.message.body) ? (body.message.otpCode ?? null) : null;
        return code;
      },
      { timeout: 10_000 },
    )
    .toMatch(/^\d{6}$/);
  return code!;
}

async function signedIn(browser: Browser, phone: string, next: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, phone, next);
  await expect(page).toHaveURL(new RegExp(`${next}$`));
  return page;
}

test.describe("Milestone 6: trust and admin", () => {
  test("a buyer reports a problem, the admin refunds part of it, and the buyer gets it back and rates the order", async ({ page: buyer, browser }) => {
    test.setTimeout(150_000);

    // 1. A buyer orders the power bank for pickup and pays (test mode).
    await buyer.goto("/s/ada-snacks/p/PWRBNK");
    await buyer.getByText("Black", { exact: true }).click();
    await buyer.getByRole("button", { name: "Order now" }).click();
    await buyer.getByLabel("Pick it up at a pickup point").check();
    await buyer.getByLabel("Pickup point", { exact: true }).selectOption({ index: 1 });
    await buyer.getByLabel("Your name").fill("Ngozi Buyer");
    const buyerPhone = randomLocalPhone();
    await buyer.getByLabel("Phone number").fill(buyerPhone);
    await buyer.getByRole("button", { name: /confirm my phone/i }).click();
    await buyer.getByLabel("6-digit code").fill(await readOtp(buyer.request, toE164(buyerPhone)));
    await buyer.getByRole("button", { name: /place order/i }).click();
    await buyer.getByRole("button", { name: "Pretend to pay (test mode)" }).click();
    await expect(buyer.getByTestId("order-status")).toHaveText("Paid", { timeout: 15_000 });
    const orderCode = (await buyer.getByTestId("order-code").textContent())!.trim();
    const trackingUrl = buyer.url();

    // 2. Tunde hands it over but the buyer's code isn't used: he marks it delivered.
    const tunde = await signedIn(browser, TUNDE, "/supplier/orders");
    await tunde.getByRole("link", { name: new RegExp(orderCode) }).click();
    await tunde.getByRole("button", { name: "Accept order" }).click();
    await tunde.getByRole("button", { name: "It's at the pickup point" }).click();
    await tunde.getByRole("button", { name: "Delivered, but no code?" }).click();
    await tunde.getByRole("button", { name: "Mark as delivered" }).click();
    await expect(tunde.getByText("Delivered", { exact: true }).first()).toBeVisible();

    // 3. The buyer reports it: it arrived damaged. The money is held.
    await buyer.goto(trackingUrl);
    await buyer.getByRole("button", { name: "Report a problem" }).click();
    await buyer.getByLabel("What went wrong?").selectOption({ label: "It arrived damaged" });
    await buyer.getByLabel("Tell us what happened").fill("The casing is cracked and one port doesn't work.");
    await buyer.getByRole("button", { name: "Send report" }).click();
    await expect(buyer.getByTestId("order-status")).toHaveText("Under review");
    await expectNoHorizontalScroll(buyer);

    // 4. Tunde gives his side.
    await tunde.reload();
    await tunde.getByLabel("Your side").fill("It was fine when it left; happy to swap the cable.");
    await tunde.getByRole("button", { name: "Send my reply" }).click();
    await expect(tunde.getByRole("button", { name: "Update my reply" })).toBeVisible();

    // 5. The admin reads both sides and refunds ₦5,000.
    const admin = await signedIn(browser, ADMIN, "/admin/disputes");
    const card = admin.getByTestId(`dispute-${orderCode}`);
    await expect(card.getByText("The casing is cracked and one port doesn't work.")).toBeVisible();
    await expect(card.getByText("It was fine when it left; happy to swap the cable.")).toBeVisible();
    await expectNoHorizontalScroll(admin);
    await card.getByLabel(/Decision note/).fill("Cracked casing confirmed from the buyer's description.");
    await card.getByLabel(/Refund amount/).fill("5000");
    await card.getByRole("button", { name: "Refund part" }).click();
    await card.getByRole("button", { name: "Yes: Refund part" }).click();
    await expect(admin.getByTestId(`dispute-${orderCode}`)).toHaveCount(0);
    await admin.goto("/admin/disputes?show=closed");
    await expect(admin.getByTestId(`dispute-${orderCode}`).getByText(/^₦5,000 refunded\. Cracked casing confirmed/)).toBeVisible();

    // 6. The buyer gives a bank account, confirmed with a code to their phone, and the refund is sent.
    await buyer.reload();
    await expect(buyer.getByTestId("order-status")).toHaveText("Completed");
    const panel = buyer.getByTestId("refund-panel");
    await panel.getByRole("button", { name: "Get my ₦5,000 back" }).click();
    await panel.getByLabel("Bank", { exact: true }).selectOption({ label: "Access Bank" });
    await panel.getByLabel("Account number").fill("0123456789");
    await panel.getByRole("button", { name: "Check account" }).click();
    await expect(panel.getByTestId("resolved-account-name")).toHaveText("CAMPUSPLUG TEST ACCOUNT 6789");
    await panel.getByRole("button", { name: "Yes, send me a code" }).click();
    const code = await readCodeFrom(buyer.request, toE164(buyerPhone), /refund goes to/);
    await panel.getByLabel("Code from SMS").fill(code);
    await panel.getByRole("button", { name: "Send my ₦5,000" }).click();
    await expect(panel.getByText(/Sent to Access Bank ••••6789/)).toBeVisible();

    // 7. And rates it.
    await buyer.getByRole("radio", { name: "3 stars" }).click();
    await buyer.getByLabel("Anything to add? (optional)").fill("Sorted out fairly.");
    await buyer.getByRole("button", { name: "Send rating" }).click();
    await expect(buyer.getByText(/You rated this order ★★★☆☆/)).toBeVisible();
  });

  test("a reported listing reaches the moderation queue; other users can't open admin pages", async ({ page, browser }) => {
    test.setTimeout(90_000); // the admin's sign-in may wait out the code cooldown from the test above
    await page.goto("/s/ada-snacks/p/ZOBO6P");
    await page.getByRole("button", { name: "Report this product" }).click();
    await page.getByLabel("What's wrong?").selectOption({ index: 1 });
    await page.getByLabel("More details (optional)").fill("E2E check, please dismiss.");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByText("Thanks. We'll look into it.")).toBeVisible();

    const admin = await signedIn(browser, ADMIN, "/admin/moderation");
    const card = admin.getByTestId("report-product").filter({ hasText: "E2E check, please dismiss." });
    await expect(card).toBeVisible();
    await card.getByLabel("Note").fill("Test report");
    await card.getByRole("button", { name: "Dismiss" }).click();
    await expect(admin.getByTestId("report-product").filter({ hasText: "E2E check, please dismiss." })).toHaveCount(0);
    // The listing stays up.
    await page.reload();
    await expect(page.getByRole("button", { name: "Order now" })).toBeVisible();

    // Someone signed in without the admin role is sent away from /admin, and the admin API refuses them.
    const reseller = await (await browser.newContext()).newPage();
    await signIn(reseller, randomLocalPhone(), "/admin/refunds");
    await expect(reseller).toHaveURL(/\/(onboarding|dashboard)$/);
    await reseller.goto("/admin/refunds");
    await expect(reseller).not.toHaveURL(/\/admin/);
    const res = await reseller.request.post("/api/admin/reports", { data: { target: "product", id: "x", decision: "dismiss", note: "nope" }, headers: { origin: new URL(reseller.url()).origin } });
    expect(res.status()).toBe(403);
  });
});
