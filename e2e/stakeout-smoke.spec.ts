/**
 * Browser smoke test — SURVEM-PS-15 P-06.
 *
 * The stakeout journey in a real browser, following
 * `leveling-smoke.spec.ts`: create a project, a design
 * dataset and an as-built dataset (same declared CRS), add
 * matched points (one within, one outside the default
 * tolerances), compute the comparison in the Stakeout panel,
 * see the unapproved-design declaration, save the run, and
 * reload proving the history persists.
 */
import { expect, test, type Page } from "@playwright/test";

async function createProject(page: Page, name: string): Promise<string> {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "SURVEM" }),
  ).toBeVisible({ timeout: 30_000 });
  // Direct navigation: a link click before hydration under
  // dev-server compile load is a no-op (P-07 m3 run).
  await page.goto("/projects");
  await expect(page).toHaveURL(/\/projects$/);
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Project name").fill(name);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/, {
    timeout: 30_000,
  });
  const match = /\/projects\/([0-9a-f-]+)$/.exec(page.url());
  if (match === null) {
    throw new Error(`no project id in URL: ${page.url()}`);
  }
  return match[1];
}

async function createDataset(
  page: Page,
  projectId: string,
  name: string,
  type: "design" | "as-built",
): Promise<void> {
  await page.goto(`/projects/${projectId}/datasets`);
  await expect(
    page.getByRole("heading", { name: "Datasets" }),
  ).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Dataset name").fill(name);
  await page.getByLabel("Type", { exact: true }).selectOption(type);
  await page.getByLabel("CRS").selectOption("EPSG:22992");
  await page.getByRole("button", { name: "Create dataset" }).click();
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page).toHaveURL(
    /\/projects\/[0-9a-f-]+\/datasets\/[0-9a-f-]+$/,
    { timeout: 30_000 },
  );
  await page.waitForLoadState("networkidle");
}

async function createPoint(
  page: Page,
  code: string,
  easting: string,
  elevation: string,
): Promise<void> {
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page
    .getByLabel("Height kind", { exact: true })
    .selectOption("orthometric");
  await page.getByLabel("Easting", { exact: true }).fill(easting);
  await page.getByLabel("Northing", { exact: true }).fill("1000000");
  await page
    .getByLabel("Elevation (m, optional)", { exact: true })
    .fill(elevation);
  await page.getByRole("button", { name: "Add point" }).click();
  await expect(
    page.getByRole("cell", { name: code, exact: true }),
  ).toBeVisible();
}

test("Stakeout panel works end to end in the browser (compute → save → reload)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Stakeout Metro");
  await createDataset(page, projectId, "E2E design", "design");
  await createPoint(page, "A1", "500000", "100");
  await createPoint(page, "A2", "500100", "100");

  await createDataset(page, projectId, "E2E asbuilt", "as-built");
  await createPoint(page, "A1", "500000.01", "100.005");
  await createPoint(page, "A2", "500100.09", "100");

  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Compute" }).click();
  await expect(
    page.getByRole("heading", { name: "Stakeout / As-Built" }),
  ).toBeVisible();
  // P-07 M1: panel is lazy — open it before computing.
  await page
    .getByRole("button", { name: "Open stakeout panel" })
    .click();
  await page
    .getByRole("button", { name: "Compute comparison" })
    .click();
  await expect(
    page.getByText(/Comparison preview \(not saved\)/),
  ).toBeVisible();
  await expect(page.getByText(/Design NOT approved/)).toBeVisible();

  await page.getByRole("button", { name: "Save stakeout run" }).click();
  await expect(page.getByText(/2 matched, 1 outside/)).toBeVisible();

  await page.reload();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Compute" }).click();
  await expect(
    page.getByRole("heading", { name: "Stakeout / As-Built" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Open stakeout panel" })
    .click();
  await expect(page.getByText(/2 matched, 1 outside/)).toBeVisible();
});
