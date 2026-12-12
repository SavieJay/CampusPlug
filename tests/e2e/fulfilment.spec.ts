import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { expectNoHorizontalScroll, randomLocalPhone, readOtp, signIn, toE164 } from "./helpers";

// Ada's demo store sells Mama Titi's plantain chips under code CHPS2X: ₦2,500 a pack + Ada's ₦300.
const PRODUCT = "/s/ada-snacks/p/CHPS2X";
const TITI = "08000000002"; // supplier, identity verified in the demo data
const ADA = "08000000005"; // reseller
const SEGUN = "08000000006"; // approved runner on UNILAG
const TUNDE = "08000000004"; // supplier of the power bank (PWRBNK)
const ADMIN = "08000000001";

/** Waits for the newest text to a phone that matches `pattern`, and returns the code it carries. */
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

/** Adds (or replaces) the payout account: name enquiry, then the SMS code to the user's own phone. */
async function addBankAccount(page: Page, phone: string, accountNumber = "0123456789") {
  const change = page.getByRole("button", { name: "Change account" });
  if (await change.isVisible()) await change.click();
  await page.getByLabel("Bank", { exact: true }).selectOption({ label: "Access Bank" });
  await page.getByLabel("Account number").fill(accountNumber);
  await page.getByRole("button", { name: "Check account" }).click();
  await expect(page.getByTestId("resolved-account-name")).toHaveText(`CAMPUSPLUG TEST ACCOUNT ${accountNumber.slice(-4)}`);
  await page.getByRole("button", { name: "Yes, send me a code" }).click();
  const code = await readCodeFrom(page.request, toE164(phone), /earnings are paid/);
  await page.getByLabel("Code from SMS").fill(code);
  await page.getByRole("button", { name: "Save bank account" }).click();
  await expect(page.getByText(`Access Bank · ••••${accountNumber.slice(-4)}`)).toBeVisible();
}

async function withdrawAll(page: Page, card: string) {
  const panel = page.locator("div", { has: page.getByRole("heading", { name: card }) }).filter({ has: page.getByRole("button", { name: "Withdraw" }) }).last();
  await expect(panel.getByLabel("Amount (₦)")).not.toHaveValue("");
  const amount = await panel.getByLabel("Amount (₦)").inputValue();
  await panel.getByRole("button", { name: "Withdraw" }).click();
  await expect(page.getByText(/sent to your bank\./)).toBeVisible();
  return Number(amount.replace(/,/g, ""));
}

test.describe("Milestone 5: fulfilment and payouts", () => {
  test("definition of done: buyer pays, supplier fills it, the runner hands over with the code, and supplier and reseller withdraw", async ({ page: buyer, browser }) => {
    test.setTimeout(120_000);

    // 1. A buyer orders 4 packs to their hostel and pays by transfer (test mode).
    await buyer.goto(PRODUCT);
    await buyer.getByText("Sweet", { exact: true }).click();
    await buyer.getByRole("button", { name: "Order now" }).click();
    await buyer.getByLabel("Quantity").selectOption("4");
    await buyer.getByLabel("Delivered to my hostel or department").check();
    await buyer.getByLabel("Hostel", { exact: true }).selectOption({ index: 1 });
    await buyer.getByLabel("Room or block").fill("Block A, room 12");
    await buyer.getByLabel("Your name").fill("Bola Buyer");
    const buyerPhone = randomLocalPhone();
    await buyer.getByLabel("Phone number").fill(buyerPhone);
    await buyer.getByRole("button", { name: /confirm my phone/i }).click();
    await buyer.getByLabel("6-digit code").fill(await readOtp(buyer.request, toE164(buyerPhone)));
    await buyer.getByRole("button", { name: /place order/i }).click();
    await expect(buyer).toHaveURL(/\/o\/[A-Za-z0-9_-]{20,}$/);
    await buyer.getByRole("button", { name: "Pretend to pay (test mode)" }).click();
    await expect(buyer.getByTestId("order-status")).toHaveText("Paid", { timeout: 15_000 });
    const orderCode = (await buyer.getByTestId("order-code").textContent())!.trim();
    const trackingUrl = buyer.url();

    // 2. Titi sees it in her orders, accepts it and gives it to Segun.
    const titi = await signedIn(browser, TITI, "/supplier/orders");
    await expect(titi.getByRole("navigation", { name: "Supplier" }).getByRole("link", { name: /Orders/ })).toBeVisible();
    await titi.getByRole("link", { name: new RegExp(orderCode) }).click();
    await expect(titi.getByRole("heading", { name: `Order ${orderCode}` })).toBeVisible();
    await expect(titi.getByText("Bola Buyer", { exact: true })).toBeVisible();
    await expectNoHorizontalScroll(titi);
    await titi.getByRole("button", { name: "Accept order" }).click();
    await expect(titi.getByText("Accepted by the seller").first()).toBeVisible();

    // The buyer gets the delivery code by SMS and on the tracking page.
    const deliveryCode = await readCodeFrom(buyer.request, toE164(buyerPhone), /your delivery code is/);
    await buyer.reload();
    await expect(buyer.getByTestId("delivery-code")).toHaveText(deliveryCode);

    await titi.getByLabel("Who's taking it?").selectOption({ label: "Segun Ajayi" });
    await titi.getByRole("button", { name: "Save runner" }).click();
    await expect(titi.getByText("Runner assigned: Segun Ajayi")).toBeVisible();
    await titi.getByRole("button", { name: "Out for delivery" }).click();
    await expect(titi.getByText("On its way").first()).toBeVisible();

    // 3. Segun delivers: a wrong code is refused, the buyer's code completes the order.
    const segun = await signedIn(browser, SEGUN, "/runner");
    const card = segun.getByRole("listitem").filter({ hasText: orderCode });
    await expect(card.getByText("Bola Buyer", { exact: true })).toBeVisible();
    await expectNoHorizontalScroll(segun);
    await card.getByLabel("Buyer's delivery code").fill(deliveryCode === "000000" ? "111111" : "000000");
    await card.getByRole("button", { name: "Complete handover" }).click();
    await expect(card.getByText(/That code isn't right\. 4 tries left/)).toBeVisible();
    await card.getByLabel("Buyer's delivery code").fill(deliveryCode);
    await card.getByRole("button", { name: "Complete handover" }).click();
    await expect(segun.getByRole("heading", { name: "Recently delivered" })).toBeVisible();
    await expect(segun.getByRole("listitem").filter({ hasText: orderCode }).getByText("Completed")).toBeVisible();

    await buyer.goto(trackingUrl);
    await expect(buyer.getByTestId("order-status")).toHaveText("Completed");
    await expect(buyer.getByTestId("delivery-code")).toHaveCount(0);

    // 4. Titi's earnings are in her balance; she adds her bank account. It isn't in the name she verified with (the
    //    demo data keeps none), so she asks for it to be approved; an admin approves it, and she withdraws (D72).
    //    A new account number each run, so it always needs approving.
    await titi.goto("/payouts");
    await expect(titi.getByRole("heading", { name: "Supplier earnings" })).toBeVisible();
    const titiAccount = `01${String(Math.floor(Math.random() * 1e8)).padStart(8, "0").slice(0, 6)}12`;
    await addBankAccount(titi, TITI, titiAccount);
    await titi.reload();
    const notice = titi.getByTestId("account-name-notice");
    await expect(notice).toContainText(`CAMPUSPLUG TEST ACCOUNT ${titiAccount.slice(-4)}`);
    await notice.getByLabel("About this account").fill("Mama Titi's Kitchen business account, CAC BN 1234567");
    await notice.getByRole("button", { name: "Ask CampusPlug to approve this account" }).click();
    await expect(titi.getByTestId("account-name-pending")).toBeVisible();

    const admin = await signedIn(browser, ADMIN, "/admin/verification");
    const review = admin.getByTestId("account-review").filter({ hasText: titiAccount });
    await expect(review).toContainText("Mama Titi's Kitchen business account");
    await review.getByRole("button", { name: "Approve account" }).click();
    await review.getByRole("button", { name: "Yes: Approve account" }).click();
    await expect(review).toHaveCount(0);

    await titi.reload();
    expect(await withdrawAll(titi, "Supplier earnings")).toBeGreaterThanOrEqual(10_000);
    await expect(titi.getByText("Paid", { exact: true }).first()).toBeVisible();
    await expect(titi.getByTestId("available-supplier")).toHaveText("₦0");
    await expectNoHorizontalScroll(titi);

    // 5. Ada sees the sale with her profit, and withdraws it too.
    const ada = await signedIn(browser, ADA, "/reseller/orders");
    const sale = ada.getByRole("listitem").filter({ hasText: orderCode });
    await expect(sale.getByText("Completed")).toBeVisible();
    await expect(sale.getByText(/You earned ₦1,080/)).toBeVisible();
    await ada.getByRole("navigation", { name: "Reseller" }).getByRole("link", { name: "Payouts" }).click();
    await expect(ada.getByRole("heading", { name: "Reseller profit" })).toBeVisible();
    await addBankAccount(ada, ADA);
    expect(await withdrawAll(ada, "Reseller profit")).toBeGreaterThanOrEqual(1_080);
    await expect(ada.getByTestId("available-reseller")).toHaveText("₦0");
  });

  test("a supplier declines a paid order: the buyer sees it refunded and the stock goes back", async ({ page: buyer, browser }) => {
    // Tunde's power bank, so Titi's sign-in code from the test above isn't on its resend cooldown.
    await buyer.goto("/s/ada-snacks/p/PWRBNK");
    await buyer.getByText("White", { exact: true }).click();
    await buyer.getByRole("button", { name: "Order now" }).click();
    await buyer.getByLabel("Pick it up at a pickup point").check();
    await buyer.getByLabel("Pickup point", { exact: true }).selectOption({ index: 1 });
    await buyer.getByLabel("Your name").fill("Femi Buyer");
    const buyerPhone = randomLocalPhone();
    await buyer.getByLabel("Phone number").fill(buyerPhone);
    await buyer.getByRole("button", { name: /confirm my phone/i }).click();
    await buyer.getByLabel("6-digit code").fill(await readOtp(buyer.request, toE164(buyerPhone)));
    await buyer.getByRole("button", { name: /place order/i }).click();
    await buyer.getByRole("button", { name: "Pretend to pay (test mode)" }).click();
    await expect(buyer.getByTestId("order-status")).toHaveText("Paid", { timeout: 15_000 });
    const orderCode = (await buyer.getByTestId("order-code").textContent())!.trim();
    const total = (await buyer.locator("div").filter({ has: buyer.locator("dt", { hasText: /^Total$/ }) }).last().locator("dd").textContent())!.trim();

    const tunde = await signedIn(browser, TUNDE, "/supplier/orders");
    await tunde.getByRole("link", { name: new RegExp(orderCode) }).click();
    await tunde.getByRole("button", { name: "I can't fill this order" }).click();
    await tunde.getByLabel(/Why not/).fill("Sold out of white ones");
    await tunde.getByRole("button", { name: "Decline and refund the buyer" }).click();
    await expect(tunde.getByText(/Refunded to the buyer: The seller couldn't take this order/)).toBeVisible();
    await expect(tunde.getByText("The stock went back to your product.")).toBeVisible();

    await buyer.reload();
    await expect(buyer.getByTestId("order-status")).toHaveText("Refunded");
    await expect(buyer.getByText(`${total} comes back to you`, { exact: false })).toBeVisible();
    await expect(buyer.getByTestId("refund-panel").getByRole("button", { name: `Get my ${total} back` })).toBeVisible();
    await expect(buyer.getByText("Sold out of white ones")).toBeVisible();
  });
});
