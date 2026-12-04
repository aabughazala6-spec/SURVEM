/**
 * Browser smoke test — SURVEM-PS-01 P-07 (§8 AC-01/AC-04, E2E method).
 *
 * The first-project journey (§3.2) in a real browser: the app boots,
 * the project list renders, creating a project lands on its overview,
 * and creating the first dataset shows it in the registry. This is
 * the only browser test: the rest of §8 is proved by the Vitest unit,
 * integration and component suites (see docs/ACCEPTANCE-PS-01.md).
 */
import { expect, test } from "@playwright/test";

test("first-project journey works in the browser", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "SURVEM" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Go to Projects" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(
    page.getByRole("heading", { name: "Projects" }),
  ).toBeVisible();

  await page.getByLabel("Project name").fill("E2E Metro Line");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);
  await expect(
    page.getByRole("heading", { name: "E2E Metro Line" }),
  ).toBeVisible();

  await page
    .getByRole("link", { name: "Open the Dataset Registry" })
    .click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+\/datasets$/);
  await expect(
    page.getByRole("heading", { name: "Datasets" }),
  ).toBeVisible();

  await page.getByLabel("Dataset name").fill("E2E field survey");
  await page.getByRole("button", { name: "Create dataset" }).click();
  // The name appears twice (switcher option and registry link); assert
  // on the registry row link.
  await expect(
    page.getByRole("link", { name: "E2E field survey" }),
  ).toBeVisible();
});
