/**
 * Browser smoke tests — SURVEM-PS-03 P-07 (§8 AC-01/AC-02, AC-09).
 *
 * The import journey in a real browser: create a project and a
 * dataset (declaring its CRS through the dataset form's selector),
 * run the 4-step wizard — pick a CSV, declare the file CRS,
 * check the auto-detected mapping, preview with exact counters
 * (nothing written before the explicit confirmation), confirm,
 * and see the imported points in the dataset table with a reload
 * proving persistence (AC-01/AC-02).
 *
 * The second test is the AC-09 real-browser check: a 1,000-row
 * import end to end, with the preview and commit phases timed and
 * logged. The bar is "stays responsive, no UI freeze" — the page
 * must stay drivable throughout (Playwright's own actions would
 * time out on a frozen main thread), and the phases must complete
 * inside generous bounds. The measured numbers go in
 * docs/PS-03-IMPORT-BENCHMARK.md; the data-layer benchmark at
 * 1k/5k/10k/50k is scripts/benchmark.ts.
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

function counter(page: Page, label: string) {
  return page.locator(`div:has(> dt:text-is("${label}")) > dd`);
}

async function runWizardToPreview(
  page: Page,
  fileName: string,
  csv: string,
): Promise<void> {
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Import & Export" }).click();
  await page.getByRole("button", { name: "Start import" }).click();
  await expect(
    page.getByRole("heading", { name: "Step 1 of 4: File" }),
  ).toBeVisible();
  await page.setInputFiles('input[type="file"]', {
    name: fileName,
    buffer: Buffer.from(csv, "utf-8"),
    mimeType: "text/csv",
  });
  await expect(page.getByText(new RegExp(`${fileName} — .* data rows`))).toBeVisible();
  await page.getByLabel("File CRS").selectOption("EPSG:22992");
  await page.getByRole("button", { name: "Continue to mapping" }).click();
  await expect(
    page.getByRole("heading", { name: "Step 2 of 4: Map columns" }),
  ).toBeVisible();
  // The mapping was auto-detected from the header names (§4.2).
  await expect(page.locator("#mapping-easting")).toHaveValue(
    "header:easting",
  );
  await expect(page.locator("#mapping-northing")).toHaveValue(
    "header:northing",
  );
  await page.getByRole("button", { name: "Run preview" }).click();
  await expect(
    page.getByRole("heading", { name: "Step 3 of 4: Preview" }),
  ).toBeVisible();
}

test("import wizard works end to end in the browser (AC-01/AC-02)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Import Metro");
  await createDataset(page, projectId, "E2E import A");

  const csv =
    "code,easting,northing\n" +
    "IMP-A,500000,1000000\n" +
    "IMP-B,500100,1000100\n" +
    "IMP-C,abc,1000200\n";
  await runWizardToPreview(page, "points.csv", csv);

  // Exact counters before any write (AC-02): 3 rows, 2 accepted,
  // 1 rejected — and the points table is still empty.
  await expect(counter(page, "Total rows")).toHaveText("3");
  await expect(counter(page, "Accepted")).toHaveText("2");
  await expect(counter(page, "Rejected")).toHaveText("1");
  await expect(
    page.getByText("no points are written until you confirm."),
  ).toBeVisible();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(
    page.getByText("No points yet in this dataset."),
  ).toBeVisible();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Import & Export" }).click();

  // Confirm: the report shows the committed session (AC-01).
  await page.getByRole("button", { name: "Import 2 points" }).click();
  await expect(
    page.getByRole("heading", { name: "Step 4 of 4: Report" }),
  ).toBeVisible();
  await expect(page.getByText("points.csv — committed")).toBeVisible();
  await expect(counter(page, "Accepted")).toHaveText("2");

  // The imported points are visible in the dataset table, the
  // rejected row is not — and a reload keeps them (AC-01).
  await page.getByRole("link", { name: "View points in the table" }).click();
  await expect(
    page.getByRole("cell", { name: "IMP-A", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "IMP-B", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "IMP-C", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("cell", { name: "IMP-A", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "IMP-B", exact: true }),
  ).toBeVisible();
});

test("1,000-row import stays responsive in the browser (AC-09)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Import 1k");
  await createDataset(page, projectId, "E2E import 1k rows");

  const rows = ["code,easting,northing"];
  for (let i = 0; i < 1000; i += 1) {
    const code = `K-${String(i + 1).padStart(6, "0")}`;
    const easting = 100_000 + (i % 800_000);
    const northing = 1_000_000 + (i % 900_000);
    rows.push(`${code},${easting},${northing}`);
  }
  const csv = `${rows.join("\n")}\n`;

  const pickStart = Date.now();
  await runWizardToPreview(page, "thousand.csv", csv);
  const previewMs = Date.now() - pickStart;
  // The whole pick + mapping + preview phase must finish without
  // the page freezing: Playwright's actions above would have timed
  // out on a frozen main thread.
  expect(previewMs).toBeLessThan(30_000);

  await expect(counter(page, "Total rows")).toHaveText("1000");
  await expect(counter(page, "Accepted")).toHaveText("1000");
  await expect(counter(page, "Rejected")).toHaveText("0");

  const commitStart = Date.now();
  await page.getByRole("button", { name: "Import 1000 points" }).click();
  await expect(
    page.getByRole("heading", { name: "Step 4 of 4: Report" }),
  ).toBeVisible();
  const commitMs = Date.now() - commitStart;
  expect(commitMs).toBeLessThan(60_000);

  // The numbers are the evidence: log them for the benchmark doc.
  // eslint-disable-next-line no-console
  console.log(
    `AC-09 browser 1k: pick+mapping+preview=${previewMs}ms commit=${commitMs}ms`,
  );

  await expect(page.getByText("thousand.csv — committed")).toBeVisible();
  await page.getByRole("link", { name: "View points in the table" }).click();
  await expect(
    page.getByRole("cell", { name: "K-000001", exact: true }),
  ).toBeVisible();
  // The table pages 100/page (§6.4): the last row is on page 10.
  for (let p = 0; p < 9; p += 1) {
    // exact: Next 15's dev-tools button ("Open Next.js Dev Tools")
    // also matches the substring name "Next".
    await page.getByRole("button", { name: "Next", exact: true }).click();
  }
  await expect(
    page.getByRole("cell", { name: "K-001000", exact: true }),
  ).toBeVisible();
});
