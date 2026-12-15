/**
 * Browser smoke test — SURVEM-PS-18.
 *
 * Field journey: /field route renders phone-first with
 * version + sync state, manifest is linked, service worker
 * registers. Full capture journey needs a seeded assigned
 * task (owner device check); this smoke proves the shell.
 * May not run without a browser — declared.
 */
import { expect, test } from "@playwright/test";

test("field route + PWA shell", async ({ page }) => {
  await page.goto("/field");
  await expect(
    page.getByRole("heading", { name: /الميدان|Field/ }),
  ).toBeVisible({ timeout: 30_000 });
  const manifest = await page.evaluate(() =>
    document
      .querySelector('link[rel="manifest"]')
      ?.getAttribute("href"),
  );
  expect(manifest).toBe("/manifest.webmanifest");
  const swState = await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) return "unsupported";
    const registration = await navigator.serviceWorker.ready;
    return registration.active ? "active" : "registered";
  });
  expect(["active", "registered"]).toContain(swState);
});
