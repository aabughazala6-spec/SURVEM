/**
 * Browser smoke tests — SURVEM-PS-04 P-06 (§8 AC-01/AC-02/AC-04, AC-09).
 *
 * The COGO journey in a real browser: create a project and a
 * dataset (declaring its CRS through the dataset form's selector),
 * add points through the point form, then use the COGO panel —
 * run inverse and see the result with its context, run forward
 * and save the result as a derived point, and see it in the
 * points table with a reload proving persistence (AC-01/AC-02/
 * AC-04).
 *
 * The second test is the AC-09 real-browser check: a polygon run
 * over the 100×100 square through the panel, timed and logged.
 * The bar is "stays responsive, no UI freeze" — the page must
 * stay drivable throughout (Playwright's own actions would time
 * out on a frozen main thread), and the run must complete inside
 * a generous bound. The measured numbers go in
 * docs/PS-04-COGO-BENCHMARK.md; the 50k-vertex numbers are
 * data-layer only (scripts/benchmark-cogo.ts) — the panel is one
 * operation at a time (D-36), so there is no bulk UI path to
 * drive 50k vertices through.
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
  await expect(page.getByRole("heading", { name })).toBeVisible();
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
  await expect(page.getByRole("heading", { name: "Datasets" })).toBeVisible();
  await page.getByLabel("Dataset name").fill(name);
  await page.getByLabel("CRS").selectOption("EPSG:22992");
  await page.getByRole("button", { name: "Create dataset" }).click();
  // Exact match: the breadcrumb also links the project name, and a
  // dataset named like the project would otherwise collide with it.
  await page.getByRole("link", { name, exact: true }).click();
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

test("COGO panel works end to end in the browser (AC-01/AC-02/AC-04)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E COGO Metro");
  await createDataset(page, projectId, "E2E cogo A");

  // 3-4-5 triangle: P1 -> P2 is 5 m at azimuth atan2(3, 4).
  await createPoint(page, "P1", "500000", "1000000");
  await createPoint(page, "P2", "500003", "1000004");

  // Inverse (the default function): distance, azimuth, and the
  // result context (CRS, dataset version, units) — AC-01/AC-02.
  // Exact match: the dataset title ("E2E cogo A") also contains
  // "cogo" and would otherwise collide with the panel heading.
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Compute" }).click();
  await expect(
    page.getByRole("heading", { name: "COGO", exact: true }),
  ).toBeVisible();
  // Exact match: the Traverse panel's "Leg N from/to point" labels
  // (PS-05 P-04) also contain "From point" / "To point".
  await page.getByLabel("From point", { exact: true }).fill("P1");
  await page.getByLabel("To point", { exact: true }).fill("P2");
  await page.getByRole("button", { name: "Run COGO" }).click();
  await expect(
    page.getByRole("heading", { name: "Result — inverse" }),
  ).toBeVisible();
  await expect(page.getByText("Horizontal distance: 5.000 m")).toBeVisible();
  await expect(page.getByText("Azimuth: 36.8699°")).toBeVisible();
  await expect(page.getByText(/CRS EPSG:22992 • dataset v\d+/)).toBeVisible();
  await expect(
    page.getByText(/Displayed values are rounded/),
  ).toBeVisible();

  // Forward from P1, 100 m at 45° — then save as a derived point.
  await page.getByLabel("COGO function").selectOption("forward");
  await page.getByLabel("From point", { exact: true }).fill("P1");
  await page.getByLabel("Azimuth (°)").fill("45");
  // Exact match: traverse leg labels contain "distance (m)".
  await page.getByLabel("Distance (m)", { exact: true }).fill("100");
  await page.getByRole("button", { name: "Run COGO" }).click();
  await expect(
    page.getByRole("heading", { name: "Result — forward" }),
  ).toBeVisible();
  await expect(page.getByText("Easting: 500070.711 m")).toBeVisible();
  await expect(page.getByText("Northing: 1000070.711 m")).toBeVisible();

  // Save: the derived point appears in the table and survives a
  // reload (AC-04).
  await page.getByLabel("Derived point code").fill("C-01");
  await page.getByRole("button", { name: "Save derived point" }).click();
  await expect(
    page.getByText("Saved as C-01 (origin: derived)"),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "C-01", exact: true }),
  ).toBeVisible();
  await page.reload();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(
    page.getByRole("cell", { name: "C-01", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "P1", exact: true }),
  ).toBeVisible();
});

test("polygon run stays responsive in the browser (AC-09)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E COGO Responsive");
  await createDataset(page, projectId, "E2E cogo poly");

  // 100×100 square: P1/P3/P4/P5.
  await createPoint(page, "P1", "500000", "1000000");
  await createPoint(page, "P3", "500100", "1000000");
  await createPoint(page, "P4", "500100", "1000100");
  await createPoint(page, "P5", "500000", "1000100");

  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Compute" }).click();
  await page.getByLabel("COGO function").selectOption("polygon");
  // Exact match: once the 4th vertex exists, the "Remove vertex N"
  // buttons also contain "Vertex N" in their accessible names.
  await page.getByLabel("Vertex 1", { exact: true }).fill("P1");
  await page.getByLabel("Vertex 2", { exact: true }).fill("P3");
  await page.getByLabel("Vertex 3", { exact: true }).fill("P4");
  await page.getByRole("button", { name: "Add vertex" }).click();
  await page.getByLabel("Vertex 4", { exact: true }).fill("P5");

  const runStart = Date.now();
  await page.getByRole("button", { name: "Run COGO" }).click();
  await expect(
    page.getByRole("heading", { name: "Result — polygon" }),
  ).toBeVisible();
  await expect(page.getByText("Area: 10000.000 m²")).toBeVisible();
  await expect(page.getByText("Perimeter: 400.000 m")).toBeVisible();
  await expect(page.getByText("Easting: 500050.000 m")).toBeVisible();
  await expect(page.getByText("Northing: 1000050.000 m")).toBeVisible();
  const runMs = Date.now() - runStart;
  // The run itself is milliseconds; the bound is only the
  // anti-freeze bar — the page must have stayed drivable.
  expect(runMs).toBeLessThan(30_000);

  // The numbers are the evidence: log them for the benchmark doc.
  // eslint-disable-next-line no-console
  console.log(`AC-09 browser polygon (4 vertices): run=${runMs}ms`);
});
