/**
 * Browser smoke test — SURVEM-PS-16 P-06.
 *
 * The surface journey in a real browser, following
 * `stakeout-smoke.spec.ts`: create a project and a dataset
 * (declared projected CRS), add a 3x3 grid of orthometric
 * points, compute the surface in the Surface panel (convex-
 * hull limitation declared), save it, query a height, and
 * reload proving the history persists.
 */
import { expect, test, type Page } from "@playwright/test";

async function createProject(page: Page, name: string): Promise<string> {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "SURVEM" }),
  ).toBeVisible({ timeout: 30_000 });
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
): Promise<void> {
  await page.goto(`/projects/${projectId}/datasets`);
  await expect(
    page.getByRole("heading", { name: "Datasets" }),
  ).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Dataset name").fill(name);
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
  northing: string,
  elevation: string,
): Promise<void> {
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page
    .getByLabel("Height kind", { exact: true })
    .selectOption("orthometric");
  await page.getByLabel("Easting", { exact: true }).fill(easting);
  await page.getByLabel("Northing", { exact: true }).fill(northing);
  await page
    .getByLabel("Elevation (m, optional)", { exact: true })
    .fill(elevation);
  await page.getByRole("button", { name: "Add point" }).click();
  await expect(
    page.getByRole("cell", { name: code, exact: true }),
  ).toBeVisible();
}

test("Surface panel works end to end in the browser (compute → save → query → reload)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Surface Metro");
  await createDataset(page, projectId, "E2E terrain");
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      await createPoint(
        page,
        `G${row}${col}`,
        String(615_000 + col * 10),
        String(810_000 + row * 10),
        String(100 + col),
      );
    }
  }

  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Terrain & Volumes" }).click();
  await expect(
    page.getByRole("heading", { name: "Terrain / Surface (TIN)" }),
  ).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page
    .getByRole("button", { name: "Open surface panel" })
    .click();
  await expect(
    page.getByRole("button", { name: "Close surface panel" }),
  ).toBeVisible();
  await page
    .getByRole("region", { name: "Terrain / Surface (TIN)" })
    .locator("select")
    .first()
    .selectOption("orthometric");
  await page.getByRole("button", { name: "Compute surface" }).click();
  await expect(
    page.getByText(/9 points used • 0 excluded • 8 triangles/),
  ).toBeVisible();
  await expect(page.getByText(/no breaklines or boundary/)).toBeVisible();

  await page.getByRole("button", { name: "Save surface" }).click();
  await expect(page.getByText(/9 points • 8 triangles/)).toBeVisible();

  await page.getByLabel("Easting (m)").fill("615010");
  await page.getByLabel("Northing (m)").fill("810010");
  await page.getByRole("button", { name: "Query" }).click();
  await expect(page.getByText(/Elevation 101\.000 m/)).toBeVisible();

  await page.reload();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Terrain & Volumes" }).click();
  await expect(
    page.getByRole("heading", { name: "Terrain / Surface (TIN)" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Open surface panel" })
    .click();
  await expect(page.getByText(/9 points • 8 triangles/)).toBeVisible();
});
