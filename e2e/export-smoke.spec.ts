/**
 * Browser smoke tests — SURVEM-PS-07 P-06 (§8 AC-04, AC-09).
 *
 * The export journey in a real browser: create a project and a
 * dataset (declaring its CRS through the dataset form's
 * selector), add points through the point form, then use the
 * Export panel: preview with counts/context/file name and no
 * record written, generate and capture the actual browser
 * download (Playwright download event) — exact suggested file
 * name, BOM/CRLF content with the seeded points, and a SHA-256
 * over the downloaded bytes matching the short hash the panel
 * shows for the stored record — then reload and prove the
 * record persisted while generation is disarmed again (D-77).
 *
 * The second test is the AC-09 real-browser check: the same
 * preview → generate → download flow, timed and logged. The bar
 * is "stays responsive, no UI freeze" on this small fixture; the
 * 1k/5k/10k/50k numbers are data-layer only
 * (scripts/benchmark-export.ts) — the panel has no bulk entry
 * path for 50,000 points, so this does not claim 50k UI proof.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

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
): Promise<void> {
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

async function createPoints(page: Page): Promise<void> {
  await createPoint(page, "A1", "500000", "1000000");
  await createPoint(page, "A2", "500100", "1000000");
  await createPoint(page, "A3", "500100", "1000100");
}

test("Export panel previews, downloads, and records in the browser (AC-04)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Export Metro");
  await createDataset(page, projectId, "E2E export A");
  await createPoints(page);

  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Import & Export" }).click();
  await expect(
    page.getByRole("heading", { name: "Export", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("No export records yet.")).toBeVisible();
  const generate = page.getByRole("button", {
    name: "Generate and download export",
  });
  await expect(generate).toBeDisabled();

  // Preview: counts, CRS context, deterministic file name — and
  // still no record (D-77).
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Import & Export" }).click();
  await page.getByRole("button", { name: "Preview export" }).click();
  await expect(
    page.getByText("Export preview — ready to generate"),
  ).toBeVisible();
  await expect(
    page.getByText(/3 record\(s\) • CRS EPSG:22992/),
  ).toBeVisible();
  const previewText = await page
    .getByText(/File name: E2E-export-A-points-v\d+\.csv/)
    .textContent();
  const fileNameMatch =
    /File name: (E2E-export-A-points-v\d+\.csv)/.exec(previewText ?? "");
  if (fileNameMatch === null) {
    throw new Error(`no file name in preview text: ${previewText}`);
  }
  const fileName = fileNameMatch[1];
  await expect(page.getByText("No export records yet.")).toBeVisible();
  await expect(generate).toBeEnabled();

  // Generate: capture the real download and verify it against
  // the record the panel reports.
  const downloadPromise = page.waitForEvent("download");
  await generate.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(fileName);
  const downloadPath = await download.path();
  if (downloadPath === null) {
    throw new Error("download produced no local path");
  }
  const bytes = await readFile(downloadPath);
  // CSV/TXT carry a UTF-8 BOM and CRLF line endings (D-70).
  expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
  const content = bytes.toString("utf8");
  expect(content).toContain("code,easting,northing");
  expect(content).toContain("A1,500000,1000000");
  expect(content).toContain("A2,500100,1000000");
  expect(content).toContain("A3,500100,1000100");
  expect(content).toContain("\r\n");

  const success = page.getByText(
    new RegExp(`Exported ${fileName} — record written with SHA-256`),
  );
  await expect(success).toBeVisible();
  const successText = (await success.textContent()) ?? "";
  const shortHashMatch = /SHA-256 ([0-9a-f]{12})…/.exec(successText);
  if (shortHashMatch === null) {
    throw new Error(`no short hash in success text: ${successText}`);
  }
  const downloadedHash = createHash("sha256").update(bytes).digest("hex");
  expect(downloadedHash.startsWith(shortHashMatch[1])).toBe(true);

  // The records list carries the same file name and short hash.
  await expect(page.getByText(fileName, { exact: true })).toBeVisible();
  await expect(
    page.getByText(new RegExp(`SHA-256 ${shortHashMatch[1]}…`)),
  ).toHaveCount(2);

  // Reload: the record persists; the preview does not, so
  // generation is disarmed until a fresh preview (D-77).
  await page.reload();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(
    page.getByRole("cell", { name: "A3", exact: true }),
  ).toBeVisible();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Import & Export" }).click();
  await expect(page.getByText(fileName, { exact: true })).toBeVisible();
  await expect(
    page.getByText(new RegExp(`SHA-256 ${shortHashMatch[1]}…`)),
  ).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Generate and download export" }),
  ).toBeDisabled();
});

test("Export preview and download stay responsive in the browser (AC-09)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Export Responsive");
  await createDataset(page, projectId, "E2E export square");
  await createPoints(page);

  const runStart = Date.now();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Import & Export" }).click();
  await page.getByRole("button", { name: "Preview export" }).click();
  await expect(
    page.getByText("Export preview — ready to generate"),
  ).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Generate and download export" })
    .click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^E2E-export-square-points-v\d+\.csv$/,
  );
  await expect(page.getByText(/Exported E2E-export-square/)).toBeVisible();
  const runMs = Date.now() - runStart;
  // The flow itself is milliseconds; the bound is only the
  // anti-freeze bar — the page must have stayed drivable.
  expect(runMs).toBeLessThan(30_000);

  // The numbers are the evidence: log them for the benchmark doc.
  // eslint-disable-next-line no-console
  console.log(
    `AC-09 browser export (3 points): preview+generate+download=${runMs}ms`,
  );
});
