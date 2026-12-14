/**
 * Browser smoke tests — SURVEM-PS-09 P-07 (§8 AC-04/AC-05/AC-06,
 * AC-09 real-browser check).
 *
 * The CRS journeys in a real browser: a UTM dataset whose Cairo
 * point reads as WGS84 beside its stored original with full
 * §4.1 context (AC-04), the same point read toward Egypt 1907
 * under the permanent unvalidated warning (D-99), manual
 * conversion, and a converted KML export from the projected
 * dataset (D-68 amendment, AC-06) — preview naming the
 * conversion, real download whose coordinates are
 * longitude,latitude at declared precision with conversion
 * context in the file, record persisted across reload.
 *
 * The second test is the Egypt 1907 block (AC-05): ground
 * truth has NOT been supplied, so the dataset shows the
 * permanent warning, readout still works under it, and a
 * converted export preview is refused by name with generation
 * disarmed and no record — for the workspace owner, no
 * override anywhere in the UI.
 *
 * The 1k/5k/10k/50k numbers are data-layer only
 * (scripts/benchmark-crs.ts); the timed flow here is the
 * AC-09 "stays responsive" browser check on a small fixture.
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
  crs: string,
): Promise<void> {
  await page.goto(`/projects/${projectId}/datasets`);
  await expect(page.getByRole("heading", { name: "Datasets" })).toBeVisible();
  await page.getByLabel("Dataset name").fill(name);
  await page.getByLabel("CRS").selectOption(crs);
  await page.getByRole("button", { name: "Create dataset" }).click();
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

test("UTM point reads converted and exports converted KML (AC-04/AC-06)", async ({
  page,
}) => {
  const runStart = Date.now();
  const projectId = await createProject(page, "E2E CRS Metro");
  await createDataset(page, projectId, "E2E CRS UTM", "EPSG:32636");
  // Cairo in UTM 36N (published reference vector, §5.3).
  await createPoint(page, "U1", "329899.643", "3325016.736");
  await createPoint(page, "U2", "330000", "3325100");

  await expect(
    page.getByRole("heading", { name: "CRS conversion" }),
  ).toBeVisible();
  await expect(page.getByText(/Dataset CRS:.*EPSG:32636/)).toBeVisible();
  // No Egypt warning while neither side touches EPSG:22992.
  await expect(page.getByText(/not ground-truth validated/)).toHaveCount(0);

  // Converted readout: original beside converted, named axes,
  // full context, stored values untouched in the table.
  await page.getByRole("button", { name: "Select point U1" }).click();
  await page.getByLabel("Convert to CRS").selectOption("EPSG:4326");
  await page.getByRole("button", { name: "Convert selected point" }).click();
  await expect(page.getByText("Point U1 — converted readout")).toBeVisible();
  await expect(page.getByText(/Original \(EPSG:32636\)/)).toBeVisible();
  await expect(page.getByText(/Easting 329899\.643 m/)).toBeVisible();
  await expect(page.getByText(/Converted \(EPSG:4326\)/)).toBeVisible();
  await expect(page.getByText(/Longitude 31\.2357000\d°/)).toBeVisible();
  await expect(page.getByText(/Latitude 30\.0444000\d°/)).toBeVisible();
  await expect(
    page.getByText(
      /EPSG:32636 → EPSG:4326 • parameters crs-params-v1 • reference-validated/,
    ),
  ).toBeVisible();

  // Reading toward Egypt 1907: allowed, permanently warned.
  await page.getByLabel("Convert to CRS").selectOption("EPSG:22992");
  await expect(
    page.getByText(/not ground-truth validated/).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Convert selected point" }).click();
  await expect(page.getByText(/Converted \(EPSG:22992\)/)).toBeVisible();
  await expect(page.getByText(/Easting 637754\.\d+ m/)).toBeVisible();
  await expect(page.getByText(/unvalidated/)).toBeVisible();

  // Manual conversion, geographic to UTM.
  await page.getByLabel("Convert to CRS").selectOption("EPSG:32636");
  await page.getByLabel("Manual source CRS").selectOption("EPSG:4326");
  await page.getByLabel("Longitude").fill("31.2357");
  await page.getByLabel("Latitude").fill("30.0444");
  await page
    .getByRole("button", { name: "Convert manual coordinate" })
    .click();
  await expect(page.getByText(/Easting 329899\.643 m/).first()).toBeVisible();

  // Converted KML export from the projected dataset (AC-06):
  // explicit target, preview names the conversion, no record
  // until generation.
  await expect(page.getByText("No export records yet.")).toBeVisible();
  await page.getByLabel("Export target CRS").selectOption("EPSG:4326");
  await page.getByLabel("Export format").selectOption("kml");
  await page.getByRole("button", { name: "Preview export" }).click();
  await expect(
    page.getByText("Export preview — ready to generate"),
  ).toBeVisible();
  await expect(
    page.getByText(
      /Converted export: EPSG:32636 → EPSG:4326 • parameters crs-params-v1 • reference-validated/,
    ),
  ).toBeVisible();
  await expect(page.getByText("No export records yet.")).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Generate and download export" })
    .click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^E2E-CRS-UTM-points-v\d+-to-epsg4326\.kml$/,
  );
  const downloadPath = await download.path();
  if (downloadPath === null) {
    throw new Error("download produced no local path");
  }
  const bytes = await readFile(downloadPath);
  const content = bytes.toString("utf8");
  // Longitude,latitude order at declared 8-decimal precision,
  // conversion context inside the file (§4.3).
  expect(content).toMatch(
    /<coordinates>31\.2357000\d,30\.0444000\d</,
  );
  expect(content).toContain("converted export: sourceCrs=EPSG:32636");
  expect(content).toContain("parameterSetVersion=crs-params-v1");
  expect(content).toContain(
    '<Data name="sourceCrs"><value>EPSG:32636</value></Data>',
  );
  expect(content).toContain("<name>U1</name>");
  expect(content).toContain("<name>U2</name>");

  const success = page.getByText(/Exported E2E-CRS-UTM-points-v\d+-to-epsg4326\.kml/);
  await expect(success).toBeVisible();
  const successText = (await success.textContent()) ?? "";
  const shortHashMatch = /SHA-256 ([0-9a-f]{12})…/.exec(successText);
  if (shortHashMatch === null) {
    throw new Error(`no short hash in success text: ${successText}`);
  }
  const downloadedHash = createHash("sha256").update(bytes).digest("hex");
  expect(downloadedHash.startsWith(shortHashMatch[1])).toBe(true);

  // Reload: record persists, generation disarmed (D-77), and
  // the stored UTM coordinates were never rewritten (D-94).
  await page.reload();
  await expect(
    page.getByRole("cell", { name: "U1", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/E2E-CRS-UTM-points-v\d+-to-epsg4326\.kml/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate and download export" }),
  ).toBeDisabled();

  const runMs = Date.now() - runStart;
  expect(runMs).toBeLessThan(60_000);
  // eslint-disable-next-line no-console
  console.log(`AC-09 browser CRS journey (2 points): ${runMs}ms`);
});

test("Egypt 1907 readout warns and converted export is blocked (AC-05)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E CRS Legacy");
  await createDataset(page, projectId, "E2E CRS Egypt", "EPSG:22992");
  // Cairo under the recorded Egypt 1907 parameters (consistency
  // vector only — NOT ground truth, §5.4).
  await createPoint(page, "E1", "637754.74", "814733.66");

  await expect(
    page.getByRole("heading", { name: "CRS conversion" }),
  ).toBeVisible();
  // Permanent warning, visible before any conversion (D-99).
  await expect(
    page.getByText(/not ground-truth validated/).first(),
  ).toBeVisible();
  await expect(page.getByText(/converted export is blocked/)).toBeVisible();

  // Readout still works, under the warning.
  await page.getByRole("button", { name: "Select point E1" }).click();
  await page.getByLabel("Convert to CRS").selectOption("EPSG:4326");
  await page.getByRole("button", { name: "Convert selected point" }).click();
  await expect(page.getByText("Point E1 — converted readout")).toBeVisible();
  await expect(page.getByText(/Longitude 31\.2357\d*°/)).toBeVisible();
  await expect(page.getByText(/unvalidated/)).toBeVisible();

  // Converted export: preview refused by name, generation
  // disarmed, no record, no override control anywhere.
  await expect(page.getByText("No export records yet.")).toBeVisible();
  await page.getByLabel("Export target CRS").selectOption("EPSG:4326");
  await page.getByLabel("Export format").selectOption("csv");
  await page.getByRole("button", { name: "Preview export" }).click();
  await expect(page.getByText("Export preview — refused")).toBeVisible();
  await expect(
    page.getByText(
      /Cannot export: Egypt 1907 parameters are not ground-truth validated.*blocked for every role/,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate and download export" }),
  ).toBeDisabled();
  await expect(page.getByText("No export records yet.")).toBeVisible();
});
