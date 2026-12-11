import { expect, test } from "@playwright/test";
import { cameraPhoto, expectNoHorizontalScroll, randomLocalPhone, readOtp, signUpSupplier, toE164 } from "./helpers";

// Ada's demo store sells Mama Titi's plantain chips (pay on delivery allowed) under code CHPS2X.
const PRODUCT = "/s/ada-snacks/p/CHPS2X";

test.describe("Milestone 4: checkout and payments", () => {
  test("a buyer orders by bank transfer, pays the virtual account (mock) and sees the order paid", async ({ page }) => {
    await page.goto(PRODUCT);
    await page.getByText("Salted", { exact: true }).click();
    await page.getByRole("button", { name: "Order now" }).click();
    await expect(page).toHaveURL(/\/checkout\?option=/);
    await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
    await expect(page.getByLabel("Option")).toHaveValue(/.+/);
    await expect(page.getByLabel("Option").locator("option:checked")).toContainText("Salted");
    await expectNoHorizontalScroll(page);

    await page.getByLabel("Quantity").selectOption("2");
    await page.getByLabel("Pick it up at a pickup point").check();
    await page.getByLabel("Pickup point", { exact: true }).selectOption({ index: 1 });
    await page.getByLabel("Your name").fill("Chidi Buyer");
    const phone = randomLocalPhone();
    await page.getByLabel("Phone number").fill(phone);
    await expect(page.getByLabel("Bank transfer")).toBeChecked();
    const total = (await page.getByLabel("Order total").locator("dd").last().textContent())!.trim();

    await page.getByRole("button", { name: /confirm my phone/i }).click();
    const code = await readOtp(page.request, toE164(phone));
    await page.getByLabel("6-digit code").fill(code);
    await page.getByRole("button", { name: /place order/i }).click();

    // The tracking page shows the account to pay into and the exact amount.
    await expect(page).toHaveURL(/\/o\/[A-Za-z0-9_-]{20,}$/);
    await expect(page.getByTestId("order-status")).toHaveText("Waiting for payment");
    await expect(page.getByTestId("pay-amount")).toHaveText(total);
    await expect(page.getByTestId("pay-account")).toHaveText(/^99\d{8}$/);
    await expect(page.getByRole("listitem").filter({ hasText: "2 × Plantain chips (pack of 10)" })).toBeVisible();
    await expect(page.getByText("Mama Titi")).toHaveCount(0); // the supplier stays hidden
    await expectNoHorizontalScroll(page);

    await page.getByRole("button", { name: "Pretend to pay (test mode)" }).click();
    await expect(page.getByTestId("order-status")).toHaveText("Paid", { timeout: 15_000 });
    await expect(page.getByText(/holding your money until you get your order/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "I've sent the money" })).toHaveCount(0);
  });

  test("a buyer orders with pay on delivery to their hostel", async ({ page }) => {
    await page.goto(PRODUCT);
    await page.getByRole("button", { name: "Order now" }).click();
    await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();

    await page.getByLabel("Delivered to my hostel or department").check();
    await page.getByLabel("Hostel", { exact: true }).selectOption({ index: 1 });
    await page.getByLabel("Room or block").fill("Block C, room 214");
    await page.getByLabel("Your name").fill("Amaka Buyer");
    const phone = randomLocalPhone();
    await page.getByLabel("Phone number").fill(phone);
    await page.getByLabel("Pay on delivery", { exact: false }).first().check();

    // A wrong code is refused without losing the form.
    await page.getByRole("button", { name: /confirm my phone/i }).click();
    const code = await readOtp(page.request, toE164(phone));
    await page.getByLabel("6-digit code").fill(code === "000000" ? "111111" : "000000");
    await page.getByRole("button", { name: /place order/i }).click();
    await expect(page.getByRole("alert").filter({ hasText: /not correct/ })).toBeVisible();
    await page.getByLabel("6-digit code").fill(code);
    await page.getByRole("button", { name: /place order/i }).click();

    await expect(page).toHaveURL(/\/o\//);
    await expect(page.getByTestId("order-status")).toHaveText("Order placed");
    await expect(page.getByText(/in cash when you get your order/i)).toBeVisible();
    await expect(page.getByText("Block C, room 214")).toBeVisible();
    await expect(page.getByText("Cash on delivery")).toBeVisible();
  });

  test("a supplier buys a boost by transfer and it goes live once paid", async ({ page }) => {
    // On UNIJOS so the boost never shows in other tests' UNILAG catalogue (the e2e database is shared).
    await signUpSupplier(page, "Boost Test Ventures", "UNIJOS · University of Jos");
    await page.getByRole("link", { name: "Add product" }).click();
    await page.getByLabel("Add photos").setInputFiles(await cameraPhoto());
    await expect(page.getByRole("img", { name: "Photo 1" })).toBeVisible();
    await page.getByLabel("Product name").fill("Foldable phone stand");
    await page.getByLabel("Category").selectOption({ index: 1 });
    await page.getByLabel("Description").fill("Aluminium phone stand for reading and video calls.");
    await page.getByLabel("Your price (₦)").fill("3500");
    await page.getByLabel("How many do you have?").fill("10");
    await page.getByRole("button", { name: "Publish product" }).click();
    await expect(page).toHaveURL(/notice=published$/);
    await expect(page.getByRole("heading", { name: "Boost this product" })).toBeVisible();
    await expectNoHorizontalScroll(page);

    await page.getByRole("button", { name: /^Boost for/ }).click();
    await expect(page).toHaveURL(/\/supplier\/boosts\//);
    await expect(page.getByTestId("pay-account")).toHaveText(/^99\d{8}$/);
    await page.getByRole("button", { name: "Pretend to pay (test mode)" }).click();
    await expect(page.getByText(/^Paid\. Your (product is boosted|boost starts)/)).toBeVisible({ timeout: 15_000 });
  });
});
