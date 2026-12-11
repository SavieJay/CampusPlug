import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

/** Milestone 7: the reseller catalogue keeps working without data for pages already opened (DECISIONS D67). */
test("a reseller browses the catalogue offline; signing out deletes it from the phone", async ({ page, context }) => {
  test.setTimeout(90_000);
  await signIn(page, "08000000005", "/reseller/catalogue");
  await expect(page).toHaveURL(/\/reseller\/catalogue$/);
  // Wait for the service worker to take control, then load the pages through it once.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }));
  });
  await page.reload();
  const productLink = page.getByRole("link", { name: /Plantain chips/ }).first();
  const productHref = (await productLink.getAttribute("href"))!;
  await page.goto(productHref);
  await expect(page.getByRole("heading", { name: /Plantain chips/ })).toBeVisible();
  await expect(page.getByTestId("offline-notice")).toHaveCount(0);

  await context.setOffline(true);
  await page.goto("/reseller/catalogue");
  await expect(page.getByTestId("offline-notice")).toBeVisible();
  await expect(page.getByRole("link", { name: /Plantain chips/ }).first()).toBeVisible();
  await page.goto(productHref);
  await expect(page.getByRole("heading", { name: /Plantain chips/ })).toBeVisible();
  await expect(page.getByTestId("offline-notice")).toBeVisible();
  // A search never opened online: the offline page, not stale or wrong results.
  await page.goto("/reseller/catalogue?q=zzzz-not-cached");
  await expect(page.getByRole("heading", { name: /offline/i })).toBeVisible();
  // Other signed-in pages are never stored.
  await page.goto("/reseller/orders");
  await expect(page.getByRole("heading", { name: /offline/i })).toBeVisible();

  await context.setOffline(false);
  await page.goto("/account");
  await page.getByRole("button", { name: /sign out/i }).click();
  await expect(page).not.toHaveURL(/\/account$/);
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith("cp-catalogue")).length)).toBe(0);
});
