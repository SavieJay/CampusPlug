import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, signUpReseller } from "./helpers";

test.describe("Milestone 3: reseller side", () => {
  test("a reseller finds a product, sets a profit, adds it to their store and shares it", async ({ page }) => {
    const slug = `e2e-${Date.now().toString(36)}`;
    await signUpReseller(page, "Bola Campus Plug", slug);
    await expect(page.getByText(/your store is empty/i)).toBeVisible();
    await expectNoHorizontalScroll(page);

    // The catalogue: the seeded boost leads the page, marked "Promoted".
    await page.getByRole("link", { name: "Find products to sell" }).click();
    await expect(page.getByRole("heading", { name: "Find products to sell" })).toBeVisible();
    const products = page.getByRole("list", { name: "Products" }).getByRole("listitem");
    await expect(products.first()).toContainText("Promoted");
    await expect(products.first()).toContainText("Rechargeable reading lamp");
    await expect(products.filter({ hasText: "Promoted" })).toHaveCount(1);
    await expectNoHorizontalScroll(page);

    // Search and filters narrow the list; a boost never brings in a product that doesn't match.
    await page.getByLabel("Search products").fill("plantain");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page).toHaveURL(/[?&]q=plantain/);
    await expect(products.filter({ hasText: "Rechargeable reading lamp" })).toHaveCount(0);
    await page.getByText("Filters and sort").click();
    await page.getByLabel("Pay on delivery only").check();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/[?&]pod=1/);
    const chips = products.filter({ hasText: "Plantain chips (pack of 10)" }).filter({ hasText: "Mama Titi Provisions" });
    await expect(chips).toHaveCount(1);
    await expect(chips).toContainText("Supplier price ₦2,500");
    await chips.getByRole("link").click();

    // The margin calculator: any profit, and what's left after the 10% fee.
    await expect(page.getByRole("heading", { name: "Plantain chips (pack of 10)" })).toBeVisible();
    const breakdown = page.getByLabel("Price breakdown");
    await page.getByLabel("Your profit (₦)").fill("300");
    await expect(breakdown).toContainText("Buyer pays₦2,800");
    await expect(breakdown).toContainText("Supplier gets₦2,500");
    await expect(breakdown).toContainText("−₦30");
    await expect(breakdown).toContainText("You keep per sale₦270");
    await page.getByRole("button", { name: "Percent (%)" }).click();
    await expect(page.getByLabel("Your profit (%)")).toHaveValue("12");
    await page.getByLabel("Your profit (%)").fill("10");
    await expect(breakdown).toContainText("Buyer pays₦2,750");
    await expect(breakdown).toContainText("You keep per sale₦225");
    await page.getByRole("button", { name: "Naira (₦)" }).click();
    await page.getByLabel("Your profit (₦)").fill("600000");
    await expect(page.getByText(/over the ₦500,000 limit for one order/)).toBeVisible();
    await page.getByLabel("Your profit (₦)").fill("300");
    await expectNoHorizontalScroll(page);

    await page.getByRole("button", { name: "Add to my store" }).click();
    await expect(page).toHaveURL(/\?notice=added$/);
    await expect(page.getByText("Added to your store. Share it below.")).toBeVisible();

    // Share: WhatsApp link with the product's own URL and selling price, and a picture under 100 KB.
    const wa = page.getByRole("link", { name: "Share on WhatsApp" });
    const message = decodeURIComponent((await wa.getAttribute("href"))!.replace("https://wa.me/?text=", ""));
    expect(message).toContain("Plantain chips (pack of 10)\n₦2,800, delivered on UNILAG campus.");
    const code = message.match(new RegExp(`/s/${slug}/p/([A-Z0-9]+)`))?.[1];
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    const card = await page.request.get(`/s/${slug}/p/${code}/card`);
    expect(card.status()).toBe(200);
    expect(card.headers()["content-type"]).toBe("image/jpeg");
    const jpeg = await card.body();
    expect(jpeg.byteLength).toBeLessThanOrEqual(100 * 1024);
    expect([...jpeg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    const again = await page.request.get(`/s/${slug}/p/${code}/card`, { headers: { "If-None-Match": card.headers()["etag"]! } });
    expect(again.status()).toBe(304);

    // What the buyer sees: the selling price only, never the supplier or their price.
    await page.getByRole("link", { name: "See it as a buyer" }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${slug}/p/${code}$`));
    await expect(page.getByRole("heading", { name: "Plantain chips (pack of 10)" })).toBeVisible();
    await expect(page.getByText("₦2,800").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Order now" })).toBeVisible();
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", new RegExp(`/s/${slug}/p/${code}/card$`));
    const buyerText = await page.locator("main").innerText();
    expect(buyerText).not.toContain("₦2,500");
    expect(buyerText).not.toContain("Mama Titi");
    await expectNoHorizontalScroll(page);

    await page.getByRole("link", { name: "← Bola Campus Plug" }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${slug}$`));
    const listed = page.getByRole("link", { name: /Plantain chips \(pack of 10\)/ });
    await expect(listed).toContainText("₦2,800");
    expect(await page.locator("main").innerText()).not.toContain("₦2,500");
    await expectNoHorizontalScroll(page);

    // My store: the product with its price and take-home, and a WhatsApp link for it.
    await page.goto("/reseller");
    await expect(page.getByText("Sells at ₦2,800 · you keep ₦270")).toBeVisible();
    const rowShare = await page.getByRole("link", { name: /^Share on WhatsApp\s*: Plantain chips \(pack of 10\)$/ }).getAttribute("href");
    expect(decodeURIComponent(rowShare!)).toContain(`/s/${slug}/p/${code}`);
    await expectNoHorizontalScroll(page);

    // A new price shows everywhere at once; the link stays the same.
    await page.getByRole("link", { name: "Edit price" }).click();
    await expect(page.getByLabel("Your profit (₦)")).toHaveValue("300");
    await page.getByLabel("Your profit (₦)").fill("400");
    await page.getByRole("button", { name: "Save new price" }).click();
    await expect(page.getByText(/^Price saved\./)).toBeVisible();
    await expect(page.getByLabel("Your profit (₦)")).toHaveValue("400");
    await page.goto(`/s/${slug}/p/${code}`);
    await expect(page.getByText("₦2,900").first()).toBeVisible();

    // Removed: the shared link now says so and points to the store.
    await page.goto("/reseller");
    await page.getByRole("button", { name: "Remove Plantain chips (pack of 10)" }).click();
    await page.getByRole("button", { name: "Yes, remove" }).click();
    await expect(page.getByText(/your store is empty/i)).toBeVisible();
    await page.goto(`/s/${slug}/p/${code}`);
    await expect(page.getByRole("heading", { name: "This product is no longer available" })).toBeVisible();
    await expect(page.getByRole("link", { name: "See what else Bola Campus Plug sells" })).toBeVisible();
  });

  test("a reseller renames and pauses their store", async ({ page }) => {
    const slug = `e2e-${Date.now().toString(36)}`;
    await signUpReseller(page, "Tolu Deals", slug);
    await page.getByRole("navigation", { name: "Reseller" }).getByRole("link", { name: "Settings" }).click();
    await expect(page.getByLabel("Store name")).toHaveValue("Tolu Deals");
    await page.getByLabel("Store name").fill("T");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Give your store a name")).toBeVisible();

    await page.getByLabel("Store name").fill("Tolu Deals UNILAG");
    await page.getByLabel("Tagline (optional)").fill("Snacks to your hostel");
    await page.getByLabel(/pause my store/i).check();
    await page.getByLabel("Message for buyers (optional)").fill("Back after exams on Monday");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Store settings saved.")).toBeVisible();
    await expectNoHorizontalScroll(page);

    await page.goto(`/s/${slug}`);
    await expect(page.getByRole("heading", { name: "Tolu Deals UNILAG" })).toBeVisible();
    await expect(page.getByText("Snacks to your hostel")).toBeVisible();
    await expect(page.getByText("Back after exams on Monday")).toBeVisible();

    await page.goto("/reseller");
    await expect(page.getByText(/your store is paused/i)).toBeVisible();
  });
});
