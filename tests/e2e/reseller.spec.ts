import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, signUpReseller } from "./helpers";

test.describe("Milestone 3: reseller side", () => {
  test("a reseller finds a product, sets a profit, adds it to their store and shares it", async ({ page, browser }) => {
    const slug = await signUpReseller(page, "Bisi Bites");
    await page.getByRole("link", { name: "Find products", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Find products to sell" })).toBeVisible();

    // Boosted products come first, marked "Promoted"; the catalogue defaults to the reseller's campus.
    const products = page.getByRole("list", { name: "Products" });
    await expect(products.getByRole("listitem").first()).toContainText("Promoted");
    await expect(products).toContainText("UNILAG");
    await expectNoHorizontalScroll(page);

    // Search and filter.
    await page.getByRole("searchbox", { name: "Search products" }).fill("plantain");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page).toHaveURL(/q=plantain/);
    await expect(products.getByRole("listitem")).toHaveCount(1);
    await expect(products).toContainText("Supplier price ₦2,500");
    await products.getByRole("link", { name: /Plantain chips/ }).click();

    // The calculator: buyer price and take-home after the 10% fee, for a naira amount and a percentage.
    await expect(page.getByRole("heading", { name: "Plantain chips (pack of 10)" })).toBeVisible();
    const amount = page.getByLabel("Profit per item (₦)");
    await expect(amount).toHaveValue("300");
    const table = page.getByRole("table", { name: "Price and profit per item" });
    await expect(table).toContainText("₦2,800");
    await expect(table).toContainText("₦270");
    await page.getByText("Percentage (%)").click();
    await page.getByLabel("Profit (% of supplier price)").fill("40");
    await expect(table).toContainText("₦3,500"); // ₦2,500 + 40%
    await expect(table).toContainText("₦900"); // ₦1,000 profit − ₦100 fee
    await page.getByText("Naira amount (₦)").click();
    await page.getByLabel("Profit per item (₦)").fill("300");
    await expectNoHorizontalScroll(page);

    await page.getByRole("button", { name: "Add to my store" }).click();
    await expect(page.getByText("Added to your store. Share it below.")).toBeVisible();
    await expect(page.getByText("In your store", { exact: true })).toBeVisible();

    // Share tools: a WhatsApp message with the price and this store's product link.
    const wa = page.getByRole("link", { name: "WhatsApp" });
    const href = (await wa.getAttribute("href"))!;
    expect(href.startsWith("https://wa.me/?text=")).toBe(true);
    const message = decodeURIComponent(href.split("text=")[1]!);
    expect(message).toContain("Plantain chips (pack of 10) – ₦2,800");
    const productUrl = message.match(/https?:\/\/\S+\/s\/\S+\/p\/[A-Z0-9]{6}/)![0];
    expect(productUrl).toContain(`/s/${slug}/p/`);
    const path = new URL(productUrl).pathname;

    // The photo card: a JPEG under 100 KB that's also the link preview.
    const card = await page.request.get(`${path}/card.jpg`);
    expect(card.status()).toBe(200);
    expect(card.headers()["content-type"]).toBe("image/jpeg");
    expect((await card.body()).byteLength).toBeLessThan(100 * 1024);
    const again = await page.request.get(`${path}/card.jpg`, { headers: { "If-None-Match": card.headers()["etag"]! } });
    expect(again.status()).toBe(304);

    // What a buyer sees: the selling price only, with the card as the link preview.
    const buyer = await browser.newPage();
    await buyer.goto(path);
    await expect(buyer.getByRole("heading", { name: "Plantain chips (pack of 10)" })).toBeVisible();
    await expect(buyer.getByText("₦2,800").first()).toBeVisible();
    await expect(buyer.locator("body")).not.toContainText("₦2,500");
    await expect(buyer.locator("body")).not.toContainText(/supplier price|profit/i);
    await expect(buyer.locator('meta[property="og:image"]')).toHaveAttribute("content", new RegExp(`${path}/card\\.jpg$`));
    await expectNoHorizontalScroll(buyer);
    await buyer.goto(`/s/${slug}`);
    await expect(buyer.getByRole("link", { name: /Plantain chips/ })).toContainText("₦2,800");

    // My store: the product, what the reseller keeps, and store settings.
    await page.goto("/reseller/store");
    await expect(page.getByRole("heading", { name: "My store" })).toBeVisible();
    await expect(page.getByText(/Sells at ₦2,800 · you keep ₦270/)).toBeVisible();
    await expectNoHorizontalScroll(page);
    const newSlug = `${slug}-shop`;
    await page.getByLabel("Store name").fill("Bisi Bites & More");
    await page.getByLabel("Store link").fill(newSlug);
    await expect(page.getByText(/already shared with the old address will stop working/)).toBeVisible();
    await page.getByRole("button", { name: "Save store details" }).click();
    await expect(page.getByText("Store details saved.")).toBeVisible();
    await buyer.goto(`/s/${newSlug}`);
    await expect(buyer.getByRole("heading", { name: "Bisi Bites & More" })).toBeVisible();

    // Removing it from the store: old links say it's no longer available.
    await page.goto("/reseller/catalogue?q=plantain");
    await page.getByRole("list", { name: "Products" }).getByRole("link", { name: /Plantain chips/ }).click();
    await page.getByRole("button", { name: "Remove from my store" }).click();
    await expect(page.getByText("Removed from your store.")).toBeVisible();
    await buyer.goto(path.replace(`/s/${slug}/`, `/s/${newSlug}/`));
    await expect(buyer.getByRole("heading", { name: "This product is no longer available" })).toBeVisible();
  });

  test("catalogue filters: other campuses, category and price", async ({ page }) => {
    await signUpReseller(page, "Filter Test Store");
    await page.goto("/reseller/catalogue?campus=all&category=phones-gadgets&sort=price_asc");
    const products = page.getByRole("list", { name: "Products" });
    await expect(products.getByRole("link").first()).toBeVisible();
    const texts = await products.getByRole("listitem").allTextContents();
    expect(texts.every((t) => !/Plantain|noodles/i.test(t))).toBe(true);
    await page.goto("/reseller/catalogue?campus=all&min=100000");
    await expect(page.getByText("No products match.")).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});
