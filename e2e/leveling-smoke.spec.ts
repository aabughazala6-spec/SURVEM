/**
 * Browser smoke test — SURVEM-PS-12 P-06 (AC-11 journey).
 *
 * The leveling journey in a real browser, following
 * `traverse-smoke.spec.ts`: create a project and a dataset
 * (declaring its CRS), add the hand-case points with
 * elevations and orthometric height kind through the point
 * form, then use the Leveling panel — enter the two-setup
 * link run BM1→TP1→BM2 with intermediates A1 (no point) and
 * A2, evaluate and see the +8 mm misclosure with its context
 * and adjusted elevations, save LV-01, apply it as NEW
 * adjusted points (A1 declared not applied, D-143), and see
 * them in the points table with a reload proving persistence
 * of both the points and the applied run record.
 *
 * Hand case (the component-test case): BM1 100.000, BM2
 * 101.000; setup 1 backsight 1.5 / foresight 0.5, intermediate
 * A1 reading 1.0; setup 2 backsight 1.2 / foresight 1.192,
 * intermediate A2 reading 2.2. Misclosure +0.008 m, equal
 * distribution, tolerance 6mm√2 ≈ 0.008 m displayed — within.
 * Adjusted: TP1 100.996, A1 100.500, A2 99.996.
 */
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
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page).toHaveURL(
    /\/projects\/[0-9a-f-]+\/datasets\/[0-9a-f-]+$/,
  );
}

async function createPoint(
  page: Page,
  code: string,
  easting: string,
  elevation: string,
): Promise<void> {
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Height kind", { exact: true }).selectOption(
    "orthometric",
  );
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

/** BM1/TP1/A2/BM2 points; A1 deliberately has no point. */
async function createStations(page: Page): Promise<void> {
  await createPoint(page, "BM1", "500000", "100");
  await createPoint(page, "TP1", "500050", "100.9");
  await createPoint(page, "A2", "500075", "99.9");
  await createPoint(page, "BM2", "500100", "101");
}

async function fillSetup(
  page: Page,
  setup: number,
  from: string,
  to: string,
  backsight: string,
  foresight: string,
  intermediateCode: string,
  intermediateReading: string,
): Promise<void> {
  await page.getByLabel(`Setup ${setup} from station`).fill(from);
  await page
    .getByLabel(`Setup ${setup} to station (turning point)`)
    .fill(to);
  await page
    .getByLabel(`Setup ${setup} backsight reading (m)`)
    .fill(backsight);
  await page
    .getByLabel(`Setup ${setup} foresight reading (m)`)
    .fill(foresight);
  await page
    .getByRole("button", {
      name: `Add intermediate sight to setup ${setup}`,
    })
    .click();
  await page
    .getByLabel(`Setup ${setup} intermediate 1 station code`)
    .fill(intermediateCode);
  await page
    .getByLabel(`Setup ${setup} intermediate 1 reading (m)`)
    .fill(intermediateReading);
}

test("Leveling panel works end to end in the browser (compute → save → apply)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Leveling Metro");
  await createDataset(page, projectId, "E2E lev A");
  await createStations(page);

  // Evaluate the link run: +8 mm misclosure, within tolerance,
  // result context (CRS, dataset version, distribution, kind).
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Compute" }).click();
  await expect(
    page.getByRole("heading", { name: "Leveling", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Start benchmark code").fill("BM1");
  await page.getByLabel("Closing benchmark code").fill("BM2");
  await fillSetup(page, 1, "BM1", "TP1", "1.5", "0.5", "A1", "1");
  await page.getByRole("button", { name: "Add setup" }).click();
  await fillSetup(page, 2, "TP1", "BM2", "1.2", "1.192", "A2", "2.2");
  await page
    .getByRole("button", { name: "Evaluate leveling closure" })
    .click();
  await expect(page.getByText("Result — leveling (link)")).toBeVisible();
  await expect(page.getByText(/Misclosure: 0\.008 m/)).toBeVisible();
  await expect(page.getByText(/Tolerance: 0\.008 m/)).toBeVisible();
  await expect(
    page.getByText("Within the declared tolerance."),
  ).toBeVisible();
  await expect(
    page.getByText(
      /CRS EPSG:22992 • dataset v\d+ • equal per setup distribution • height kind Orthometric/,
    ),
  ).toBeVisible();
  await expect(
    page.getByText("Corrections and adjusted elevations"),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: "100.996" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "99.996" })).toBeVisible();

  // Save the run: it appears in the saved-runs list.
  await page.getByLabel("Leveling run name").fill("LV-01");
  await page
    .getByRole("button", { name: "Save leveling run" })
    .click();
  await expect(page.getByText("Saved as LV-01")).toBeVisible();
  await expect(
    page.getByText(/LV-01 — leveling \(link\) • computed/),
  ).toBeVisible();

  // Apply with the prefilled -ADJ codes: NEW adjusted points
  // land in the table; A1 (no existing point) is declared not
  // applied (D-143). Both survive a reload.
  await page
    .getByRole("button", { name: "Apply leveling run" })
    .click();
  await expect(
    page.getByText(/Applying creates NEW adjusted points/),
  ).toBeVisible();
  await expect(page.getByLabel("Code for station TP1")).toHaveValue(
    "TP1-ADJ",
  );
  await expect(page.getByLabel("Code for station A2")).toHaveValue(
    "A2-ADJ",
  );
  await page
    .getByRole("button", { name: "Apply adjusted points" })
    .click();
  await expect(
    page.getByText(
      /Applied 2 adjusted points: TP1-ADJ, A2-ADJ — dataset v\d+/,
    ),
  ).toBeVisible();
  await expect(
    page.getByText(/Not applied \(no existing point\): A1/),
  ).toBeVisible();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(
    page.getByRole("cell", { name: "TP1-ADJ", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "A2-ADJ", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("cell", { name: "TP1-ADJ", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "A2-ADJ", exact: true }),
  ).toBeVisible();
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Compute" }).click();
  await expect(
    page.getByText(/LV-01 — leveling \(link\) • applied/),
  ).toBeVisible();
});
