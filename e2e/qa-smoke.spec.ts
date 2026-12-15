/**
 * Browser smoke tests — SURVEM-PS-06 P-06 (§8 AC-04, AC-09).
 *
 * The QA/QC journey in a real browser: create a project and a
 * dataset (declaring its CRS through the dataset form's
 * selector), add points through the point form — including a
 * duplicate pair at identical coordinates — then use the QA/QC
 * panel: evaluate with the default parameters and see the
 * pass-with-warnings verdict with its context, the skipped
 * checks declared (never counted as passed), and the
 * duplicate-proximity issue; save the run and see it in the
 * saved-runs list; view it, resolve its issue with a note;
 * reload and prove both the run record and the resolution
 * persisted (AC-04).
 *
 * The second test is the AC-09 real-browser check: the same
 * evaluation through the panel, timed and logged. The bar is
 * "stays responsive, no UI freeze" — the page must stay
 * drivable throughout (Playwright's own actions would time out
 * on a frozen main thread), and the run must complete inside a
 * generous bound. The measured numbers go in
 * docs/PS-06-QA-BENCHMARK.md; the 1k/5k/10k/50k numbers are
 * data-layer only (scripts/benchmark-qa.ts) — the panel has no
 * bulk entry path for 50,000 points.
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

/** Two stations 100 m apart plus a duplicate of the first. */
async function createPoints(page: Page): Promise<void> {
  await createPoint(page, "A1", "500000", "1000000");
  await createPoint(page, "A2", "500100", "1000000");
  await createPoint(page, "A1-DUP", "500000", "1000000");
}

test("QA/QC panel works end to end in the browser (AC-04)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E QA Metro");
  await createDataset(page, projectId, "E2E qa A");
  await createPoints(page);

  // Evaluate with defaults: the duplicate pair is a warning,
  // checks with nothing to examine are skipped with reasons —
  // never counted as passed (invariant 6).
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "QA/QC" }).click();
  await expect(
    page.getByRole("heading", { name: "QA/QC", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Evaluate QA/QC" }).click();
  await expect(
    page.getByText("QA result — verdict: Pass with warnings"),
  ).toBeVisible();
  await expect(
    page.getByText(/CRS EPSG:22992 • computed on dataset v\d+/),
  ).toBeVisible();
  await expect(page.getByText(/Examined: 3 points/)).toBeVisible();
  await expect(
    page.getByText(/skipped checks were not counted as passed/),
  ).toBeVisible();
  await expect(
    page.getByText("Duplicate proximity — Warning"),
  ).toBeVisible();
  await expect(
    page.getByText(/Affected: point A1, point A1-DUP/),
  ).toBeVisible();

  // Save the run: it appears in the saved-runs list (AC-04).
  await page.getByLabel("QA run name").fill("QA-01");
  await page.getByRole("button", { name: "Save QA run" }).click();
  await expect(page.getByText(/Saved as QA-01/)).toBeVisible();
  await expect(
    page.getByText(/QA-01 — verdict: Pass with warnings/),
  ).toBeVisible();

  // View it, filter to warnings (the duplicate issue), and
  // resolve it with a note (D-59).
  await page.getByRole("button", { name: "View QA run" }).click();
  await expect(page.getByText("Stored issues")).toBeVisible();
  await page.getByLabel("Issue severity filter").selectOption("warning");
  await expect(
    page.getByText(/Duplicate proximity — Warning • Open/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Resolve issue" }).click();
  await page
    .getByLabel("Resolution note")
    .fill("duplicate confirmed, will archive");
  await page
    .getByRole("button", { name: "Confirm resolution" })
    .click();
  await expect(
    page.getByText(/Duplicate proximity — Warning • Resolved/),
  ).toBeVisible();
  await expect(
    page.getByText(/duplicate confirmed, will archive/),
  ).toBeVisible();

  // Reload: the run record and the resolution both persist.
  await page.reload();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(
    page.getByRole("cell", { name: "A1-DUP", exact: true }),
  ).toBeVisible();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "QA/QC" }).click();
  await expect(
    page.getByText(/QA-01 — verdict: Pass with warnings/),
  ).toBeVisible();
  await page.getByRole("button", { name: "View QA run" }).click();
  await expect(
    page.getByText(/Duplicate proximity — Warning • Resolved/),
  ).toBeVisible();
});

test("QA evaluation stays responsive in the browser (AC-09)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E QA Responsive");
  await createDataset(page, projectId, "E2E qa square");
  await createPoints(page);

  const runStart = Date.now();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "QA/QC" }).click();
  await page.getByRole("button", { name: "Evaluate QA/QC" }).click();
  await expect(
    page.getByText("QA result — verdict: Pass with warnings"),
  ).toBeVisible();
  await expect(
    page.getByText("Duplicate proximity — Warning"),
  ).toBeVisible();
  const runMs = Date.now() - runStart;
  // The run itself is milliseconds; the bound is only the
  // anti-freeze bar — the page must have stayed drivable.
  expect(runMs).toBeLessThan(30_000);

  // The numbers are the evidence: log them for the benchmark doc.
  // eslint-disable-next-line no-console
  console.log(`AC-09 browser QA (3 points): run=${runMs}ms`);
});
