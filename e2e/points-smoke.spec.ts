/**
 * Browser smoke test — SURVEM-PS-02 P-07 (§8 AC-01/AC-04, E2E method),
 * with the CRS selector (closes the P-07 headline gap).
 *
 * The points journey (§3.2) in a real browser: create a project and a
 * dataset — declaring its CRS through the dataset form's CRS selector
 * — create a point and see it in the table, create an observation
 * for it, archive the point; then switching datasets replaces the
 * points list and a reload leaves no residue (AC-04, closing the
 * PS-01 F-12 gap for points — there the reload was proved in jsdom
 * only).
 *
 * The CRS used to be seeded directly into IndexedDB because no UI
 * exposed it; since the CRS selector landed, the journey declares it
 * through the form, so a browser user can now do the whole journey
 * with no direct IndexedDB manipulation.
 */
import { expect, test, type Page } from "@playwright/test";

function datasetIdFromUrl(url: string): string {
  const match = /\/datasets\/([0-9a-f-]+)$/.exec(url);
  if (match === null) {
    throw new Error(`no dataset id in URL: ${url}`);
  }
  return match[1];
}

async function createProject(page: Page, name: string): Promise<string> {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "SURVEM" }),
  ).toBeVisible({ timeout: 30_000 });
  await page.getByRole("link", { name: "Go to Projects" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page.getByLabel("Project name").fill(name);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);
  await expect(
    page.getByRole("heading", { name }),
  ).toBeVisible();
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
): Promise<string> {
  await page.goto(`/projects/${projectId}/datasets`);
  await expect(
    page.getByRole("heading", { name: "Datasets" }),
  ).toBeVisible();
  await page.getByLabel("Dataset name").fill(name);
  // Declare the CRS through the dataset form's selector — the whole
  // journey is a user path now (the P-07 headline gap is closed).
  await page.getByLabel("CRS").selectOption("EPSG:22992");
  await page.getByRole("button", { name: "Create dataset" }).click();
  await page.getByRole("link", { name }).click();
  await expect(page).toHaveURL(
    /\/projects\/[0-9a-f-]+\/datasets\/[0-9a-f-]+$/,
  );
  return datasetIdFromUrl(page.url());
}

async function createPoint(
  page: Page,
  code: string,
  easting: string,
  northing: string,
): Promise<void> {
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Easting", { exact: true }).fill(easting);
  await page.getByLabel("Northing", { exact: true }).fill(northing);
  await page.getByRole("button", { name: "Add point" }).click();
  await expect(
    page.getByRole("cell", { name: code, exact: true }),
  ).toBeVisible();
}

test("points journey works in the browser (AC-01)", async ({ page }) => {
  const projectId = await createProject(page, "E2E Points Metro");
  await createDataset(page, projectId, "E2E field A");

  // The CRS was declared through the dataset form; the point form
  // shows its name, not just the id (D-06).
  await expect(
    page.getByText("CRS: EPSG:22992 — Egypt 1907 / Red Belt"),
  ).toBeVisible();

  await createPoint(page, "P-001", "500000", "1000000");

  // Select the point: the observations section scopes to it.
  await page
    .getByRole("button", { name: "Select point P-001" })
    .click();
  await expect(
    page.getByText("Showing observations for point P-001."),
  ).toBeVisible();

  // The target code is pre-filled from the selection.
  await expect(page.getByLabel("Target code", { exact: true })).toHaveValue("P-001");
  await page.getByLabel("Instrument").fill("TS-014");
  await page
    .getByLabel(/Values \(name=value pairs/)
    .fill("hzAngle=123.456, vAngle=89.123, slopeDist=45.67");
  await page.getByRole("button", { name: "Add observation" }).click();
  await expect(page.getByText("TS-014")).toBeVisible();
  await expect(
    page.getByText("hzAngle=123.456, vAngle=89.123, slopeDist=45.67"),
  ).toBeVisible();

  // Archive the point: it leaves the active list, and "Show archived"
  // brings it back.
  await page
    .getByRole("button", { name: "Archive point P-001" })
    .click();
  await expect(
    page.getByText("No points yet in this dataset."),
  ).toBeVisible();
  // Exact: the Map panel's "Show archived points on map"
  // checkbox (PS-08) also matches the substring label.
  await page.getByLabel("Show archived", { exact: true }).check();
  await expect(
    page.getByRole("cell", { name: "P-001", exact: true }),
  ).toBeVisible();
});

test("switching datasets replaces the points list and survives reload (AC-04)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Points Switch");
  const datasetAId = await createDataset(page, projectId, "E2E switch A");
  await expect(
    page.getByRole("heading", { name: "E2E switch A" }),
  ).toBeVisible();
  await createPoint(page, "P-001", "500000", "1000000");
  await page
    .getByRole("button", { name: "Select point P-001" })
    .click();
  await expect(
    page.getByText("Showing observations for point P-001."),
  ).toBeVisible();

  // Second dataset, no points in it.
  const datasetBId = await createDataset(page, projectId, "E2E switch B");
  await expect(
    page.getByRole("heading", { name: "E2E switch B" }),
  ).toBeVisible();
  await expect(
    page.getByText("No points yet in this dataset."),
  ).toBeVisible();

  // Switch back to A with the switcher: the list is replaced and the
  // selection is cleared (AC-04).
  await page.getByLabel("Dataset").selectOption({ value: datasetAId });
  await expect(
    page.getByRole("cell", { name: "P-001", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Showing observations for this dataset."),
  ).toBeVisible();

  // Reload on B's own URL: B's empty list, no selection residue
  // from A (selectedPointId is not persisted).
  await page.goto(
    `/projects/${projectId}/datasets/${datasetBId}`,
  );
  await expect(
    page.getByText("No points yet in this dataset."),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "E2E switch B" }),
  ).toBeVisible();
  await expect(
    page.getByText("No points yet in this dataset."),
  ).toBeVisible();
  await expect(
    page.getByText("Showing observations for this dataset."),
  ).toBeVisible();
});
