import { expect, test } from "@playwright/test";
import { cameraPhoto, expectNoHorizontalScroll, signUpSupplier } from "./helpers";

test.describe("Milestone 2: supplier side", () => {
  test("a supplier lists a product with a photo from their phone, then edits it", async ({ page }) => {
    const photo = await cameraPhoto();
    expect(photo.buffer.byteLength).toBeGreaterThan(1_000_000);

    await signUpSupplier(page, "Chioma Snacks Hub");
    await expect(page.getByText(/haven't listed any products yet/i)).toBeVisible();
    await page.getByRole("link", { name: "Add product" }).click();
    await expect(page.getByRole("heading", { name: "Add a product" })).toBeVisible();

    // Publishing without a photo is stopped on the phone.
    await page.getByRole("button", { name: "Publish product" }).click();
    await expect(page.getByText(/add at least one photo to publish/i).first()).toBeVisible();

    // The photo is compressed in the browser before upload.
    await page.getByLabel("Add photos").setInputFiles(photo);
    const sizeText = await page.getByText(/^\d+ KB$/).first().textContent();
    expect(Number(sizeText!.replace(/\D/g, ""))).toBeLessThanOrEqual(200);
    await expect(page.getByRole("img", { name: "Photo 1" })).toBeVisible();

    // Field errors come back from the server and are shown next to the fields.
    await page.getByRole("button", { name: "Publish product" }).click();
    await expect(page.getByText("Give your product a name")).toBeVisible();
    await expect(page.getByText("Enter your price")).toBeVisible();

    await page.getByLabel("Product name").fill("Plantain chips (pack of 10)");
    await page.getByLabel("Category").selectOption({ label: "Snacks & Drinks" });
    await page.getByLabel("Description").fill("Crunchy, lightly salted plantain chips. Fresh every week.");
    await page.getByLabel("Your price (₦)").fill("2500");
    await expect(page.getByText(/buyer pays ₦2,800 and you still get ₦2,500/)).toBeVisible();
    await page.getByLabel("How many do you have?").fill("40");
    await page.getByLabel("Smallest (₦)").fill("100");
    await page.getByLabel(/allow pay on delivery/i).check();
    await expectNoHorizontalScroll(page);

    const upload = page.waitForResponse((r) => r.url().includes("/images") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Publish product" }).click();
    const uploaded = await upload;
    expect(uploaded.status()).toBe(201);

    await expect(page).toHaveURL(/\/supplier\/products\/[a-z0-9]+\?notice=published$/);
    await expect(page.getByText(/your product is live/i)).toBeVisible();
    await expect(page.getByText("Live", { exact: true })).toBeVisible();

    // The stored photo is a WebP of at most 200 KB, served with a long cache.
    // getByRole skips the hidden "Add a product" page that Next.js keeps mounted for back navigation.
    const thumbSrc = await page.getByRole("img", { name: "Photo 1" }).getAttribute("src");
    expect(thumbSrc).toMatch(/^\/media\/products\/.+-thumb\.webp$/);
    const main = await page.request.get(thumbSrc!.replace("-thumb.webp", ".webp"));
    expect(main.headers()["content-type"]).toBe("image/webp");
    expect(main.headers()["cache-control"]).toContain("immutable");
    expect((await main.body()).byteLength).toBeLessThanOrEqual(200 * 1024);

    // Switch to options: two sizes, one with its own price.
    await page.getByRole("checkbox", { name: /comes in different sizes, colours or packs/i }).check();
    await page.getByRole("textbox", { name: "Option 1" }).fill("Small");
    await page.getByRole("spinbutton", { name: "Stock" }).first().fill("10");
    await page.getByRole("button", { name: "Add another option" }).click();
    await page.getByRole("textbox", { name: "Option 2" }).fill("Large");
    await page.getByRole("spinbutton", { name: "Stock" }).nth(1).fill("5");
    await page.getByRole("textbox", { name: "Different price? (₦, optional)" }).nth(1).fill("3000");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Changes saved.")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Option 2" })).toHaveValue("Large");
    await expect(page.getByRole("textbox", { name: "Different price? (₦, optional)" }).nth(1)).toHaveValue("3000");
    await expectNoHorizontalScroll(page);

    // Opening "Add product" again starts with an empty form, not the last product.
    await page.getByRole("link", { name: "← Your products" }).click();
    await page.getByRole("link", { name: "Add product" }).click();
    await expect(page.getByRole("textbox", { name: "Product name" })).toHaveValue("");
    await expect(page.getByRole("img", { name: "Photo 1" })).toHaveCount(0);
    await page.goBack();
    await page.goBack();

    // Back on the dashboard: live, with total stock across options.
    await page.getByRole("link", { name: "← Your products" }).click();
    const row = page.getByRole("link", { name: /Plantain chips \(pack of 10\)/ });
    await expect(row).toContainText("₦2,500 · 15 in stock");
    await expect(row).toContainText("Live");

    // Pause and delete.
    await row.click();
    await page.getByRole("button", { name: "Pause product" }).click();
    await expect(page.getByText(/^Paused\. Resellers and buyers/)).toBeVisible();
    await page.getByRole("button", { name: "Delete product" }).click();
    await page.getByRole("button", { name: "Yes, delete" }).click();
    await expect(page).toHaveURL(/\/supplier\?notice=removed$/);
    await expect(page.getByText("Product deleted.")).toBeVisible();
    await expect(page.getByRole("link", { name: /Plantain chips/ })).toHaveCount(0);
  });

  test("suppliers set their own delivery fees", async ({ page }) => {
    await signUpSupplier(page, "Gadget Corner UNILAG");
    // New suppliers start with the campus's suggested fees.
    await expect(page.getByText("Delivery to hostel or department · UNILAG")).toBeVisible();
    await page.getByRole("link", { name: "Edit" }).click();
    await expect(page.getByRole("heading", { name: "Delivery settings" })).toBeVisible();

    await page.getByLabel("Fee (₦)").nth(1).fill("350");
    await page.getByRole("button", { name: "Add a campus" }).click();
    await page.getByLabel("Campus", { exact: true }).selectOption({ label: "LASU · Lagos State University" });
    await page.getByLabel("Fee (₦)").nth(2).fill("abc");
    await page.getByRole("button", { name: "Save delivery settings" }).click();
    await expect(page.getByText("Enter an amount in naira, e.g. 200")).toBeVisible();

    await page.getByLabel("Fee (₦)").nth(2).fill("1500");
    await page.getByLabel("Note (optional)").nth(2).fill("Dispatch rider, next day");
    await page.getByRole("button", { name: "Save delivery settings" }).click();
    await expect(page.getByText("Delivery settings saved.")).toBeVisible();
    await expectNoHorizontalScroll(page);

    await page.getByRole("link", { name: "← Supplier dashboard" }).click();
    await expect(page.getByText(/hostel or department · UNILAG/)).toBeVisible();
    await expect(page.getByText("₦350")).toBeVisible();
    await expect(page.getByText(/another campus or off campus · LASU/)).toBeVisible();
    await expect(page.getByText("₦1,500")).toBeVisible();
  });

  test("a supplier can't open or change another supplier's product", async ({ browser }) => {
    const owner = await browser.newPage();
    await signUpSupplier(owner, "Owner Provisions");
    await owner.goto("/supplier/products/new");
    await owner.getByLabel("Product name").fill("Indomie carton");
    await owner.getByLabel("Category").selectOption({ label: "Provisions" });
    const categoryId = await owner.getByLabel("Category").inputValue();
    await owner.getByLabel("Description").fill("Carton of 40, chicken flavour.");
    await owner.getByLabel("Your price (₦)").fill("11500");
    await owner.getByLabel("How many do you have?").fill("5");
    await owner.getByRole("button", { name: "Save as draft" }).click();
    await expect(owner).toHaveURL(/\/supplier\/products\/([a-z0-9]+)\?notice=draft_saved$/);
    const productId = owner.url().match(/products\/([a-z0-9]+)/)![1];

    const other = await browser.newPage();
    await signUpSupplier(other, "Other Supplier");
    // The page streams, so the status is already sent; Next.js renders the not-found page (with noindex).
    await other.goto(`/supplier/products/${productId}`);
    await expect(other.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(other.getByText("Indomie carton")).toHaveCount(0);
    const valid = {
      title: "Hacked",
      description: "Trying to edit someone else's product.",
      categoryId,
      basePrice: "1",
      variants: [{ label: "Default", stock: 1 }],
    };
    const patch = await other.request.patch(`/api/supplier/products/${productId}`, {
      data: { ...valid, basePrice: "100" },
      headers: { Origin: new URL(other.url()).origin },
    });
    expect(patch.status()).toBe(404);
    const status = await other.request.post(`/api/supplier/products/${productId}/status`, {
      data: { action: "remove" },
      headers: { Origin: new URL(other.url()).origin },
    });
    expect(status.status()).toBe(404);

    // A non-supplier is refused outright.
    const anon = await browser.newPage();
    const anonRes = await anon.request.post(`/api/supplier/products/${productId}/status`, {
      data: { action: "remove" },
      headers: { Origin: "http://localhost:3100" },
    });
    expect(anonRes.status()).toBe(401);
    await owner.reload();
    await expect(owner.getByText("Draft", { exact: true })).toBeVisible();
  });
});
