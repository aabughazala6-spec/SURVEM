/**
 * Browser smoke tests — SURVEM-PS-05 P-06 (§8 AC-01/AC-04, AC-09).
 *
 * The traverse journey in a real browser: create a project and a
 * dataset (declaring its CRS through the dataset form's selector),
 * add the square's station points through the point form, then
 * use the Traverse panel — enter the closed 100×100 square,
 * evaluate and see zero misclosure with its context, save the
 * run (no version bump), apply it as adjusted points, and see
 * them in the points table with a reload proving persistence of
 * both the points and the applied run record (AC-01/AC-04).
 *
 * The second test is the AC-09 real-browser check: the same
 * square evaluated through the panel, timed and logged. The bar
 * is "stays responsive, no UI freeze" — the page must stay
 * drivable throughout (Playwright's own actions would time out
 * on a frozen main thread), and the run must complete inside a
 * generous bound. The measured numbers go in
 * docs/PS-05-TRAVERSE-BENCHMARK.md; the 100/1,000-leg numbers
 * are data-layer only (scripts/benchmark-traverse.ts) — the
 * panel is one traverse at a time (D-50), so there is no bulk
 * UI path to drive 1,000 legs through.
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

/** The 100×100 square stations, clockwise walk (interior right). */
async function createSquare(page: Page): Promise<void> {
  await createPoint(page, "S1", "500000", "1000000");
  await createPoint(page, "S2", "500000", "1000100");
  await createPoint(page, "S3", "500100", "1000100");
  await createPoint(page, "S4", "500100", "1000000");
}

/** Fill the closed-square traverse form (backsight S4, 90°, 100 m). */
async function fillSquareForm(page: Page): Promise<void> {
  await page.getByLabel("Start point").fill("S1");
  await page.getByLabel("Backsight point code").fill("S4");
  // Closed traverse: the closing point follows the start and its
  // input is disabled — assert the value instead of filling it
  // (Playwright fill waits forever on a disabled element).
  await expect(page.getByLabel("Closing point")).toHaveValue("S1");
  await page.getByRole("button", { name: "Add leg" }).click();
  await page.getByRole("button", { name: "Add leg" }).click();
  const legs: [string, string][] = [
    ["S1", "S2"],
    ["S2", "S3"],
    ["S3", "S4"],
    ["S4", "S1"],
  ];
  for (let index = 0; index < legs.length; index += 1) {
    const [from, to] = legs[index];
    const leg = index + 1;
    await page.getByLabel(`Leg ${leg} from point`).fill(from);
    await page.getByLabel(`Leg ${leg} to point`).fill(to);
    await page.getByLabel(`Leg ${leg} interior angle (°)`).fill("90");
    await page.getByLabel(`Leg ${leg} horizontal distance (m)`).fill("100");
  }
}

test("Traverse panel works end to end in the browser (AC-01/AC-04)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Traverse Metro");
  await createDataset(page, projectId, "E2E trav A");
  await createSquare(page);

  // Evaluate the closed square: zero misclosure, perfect
  // precision, result context (CRS, dataset version, method).
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Compute" }).click();
  await expect(
    page.getByRole("heading", { name: "Traverse", exact: true }),
  ).toBeVisible();
  await fillSquareForm(page);
  await page.getByRole("button", { name: "Evaluate closure" }).click();
  await expect(page.getByText("Result — traverse (closed)")).toBeVisible();
  await expect(page.getByText(/Angular misclosure: 0\.0″/)).toBeVisible();
  await expect(
    page.getByText(/Linear misclosure: 0\.000 m \(E 0\.000 m, N 0\.000 m\)/),
  ).toBeVisible();
  await expect(page.getByText(/Relative precision: 1:∞/)).toBeVisible();
  await expect(
    page.getByText(/CRS EPSG:22992 • dataset v\d+ • compass adjustment/),
  ).toBeVisible();
  await expect(
    page.getByText("Corrections and adjusted coordinates"),
  ).toBeVisible();

  // Save the run: it appears in the saved-runs list (AC-04).
  await page.getByLabel("Run name").fill("TR-01");
  await page.getByRole("button", { name: "Save run" }).click();
  await expect(page.getByText("Saved as TR-01")).toBeVisible();
  await expect(
    page.getByText(/TR-01 — traverse \(closed\) • computed/),
  ).toBeVisible();

  // Apply with the prefilled -ADJ codes: adjusted points land in
  // the table and survive a reload, as does the applied record.
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByLabel("Code for station S2")).toHaveValue("S2-ADJ");
  await expect(page.getByLabel("Code for station S3")).toHaveValue("S3-ADJ");
  await expect(page.getByLabel("Code for station S4")).toHaveValue("S4-ADJ");
  await page.getByRole("button", { name: "Apply adjusted points" }).click();
  await expect(
    page.getByText(
      /Applied 3 adjusted points: S2-ADJ, S3-ADJ, S4-ADJ — dataset v\d+/,
    ),
  ).toBeVisible();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(
    page.getByRole("cell", { name: "S2-ADJ", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("cell", { name: "S2-ADJ", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "S4-ADJ", exact: true }),
  ).toBeVisible();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Compute" }).click();
  await expect(
    page.getByText(/TR-01 — traverse \(closed\) • applied/),
  ).toBeVisible();
});

test("traverse evaluation stays responsive in the browser (AC-09)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Traverse Responsive");
  await createDataset(page, projectId, "E2E trav square");
  await createSquare(page);
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Compute" }).click();
  await fillSquareForm(page);

  const runStart = Date.now();
  await page.getByRole("button", { name: "Evaluate closure" }).click();
  await expect(page.getByText("Result — traverse (closed)")).toBeVisible();
  await expect(
    page.getByText(/Linear misclosure: 0\.000 m/),
  ).toBeVisible();
  const runMs = Date.now() - runStart;
  // The run itself is milliseconds; the bound is only the
  // anti-freeze bar — the page must have stayed drivable.
  expect(runMs).toBeLessThan(30_000);

  // The numbers are the evidence: log them for the benchmark doc.
  // eslint-disable-next-line no-console
  console.log(`AC-09 browser traverse (4 legs): run=${runMs}ms`);
});
