/**
 * Browser smoke test — SURVEM-PS-02 P-07 (§8 AC-01/AC-04, E2E method).
 *
 * The points journey (§3.2) in a real browser: create a project and a
 * dataset, create a point and see it in the table, create an
 * observation for it, archive the point; then switching datasets
 * replaces the points list and a reload leaves no residue (AC-04,
 * closing the PS-01 F-12 gap for points — there the reload was proved
 * in jsdom only).
 *
 * KNOWN SCAFFOLDING, stated plainly: no UI anywhere lets a user
 * declare a CRS on a dataset (the dataset form and the registry have
 * no CRS field; only the point forms show it read-only). A dataset
 * without a CRS takes no points (FR-09), so the journey below seeds
 * the CRS directly into the app's IndexedDB ("survem") with
 * `page.evaluate` before creating points. That is test scaffolding,
 * not a user path — it is a real gap in the product, recorded in
 * docs/ACCEPTANCE-PS-02.md for P-08/owner decision: a user in the
 * browser cannot create points at all until a CRS selector exists on
 * the dataset form. Everything after the seed — point creation,
 * observation creation, archiving, switching, reload — runs through
 * the real UI.
 */
import { expect, test, type Page } from "@playwright/test";

/** Declare the CRS on a dataset by writing it into IndexedDB directly. */
async function seedCrs(page: Page, datasetId: string): Promise<void> {
  await page.evaluate(async (did: string) => {
    const crs = {
      id: "EPSG:22992",
      name: "Egypt 1907 / Red Belt",
      family: "egypt-1907",
      towgs84: "+towgs84=-130.5,-105.3,145.6,0,0,0,0",
    };
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open("survem");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("datasets", "readwrite");
        const store = tx.objectStore("datasets");
        const get = store.get(did);
        get.onerror = () => reject(get.error);
        get.onsuccess = () => {
          const record = get.result as
            | { crs?: typeof crs }
            | undefined;
          if (record === undefined) {
            reject(new Error(`dataset ${did} not found in IndexedDB`));
            return;
          }
          record.crs = crs;
          store.put(record);
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  }, datasetId);
}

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
  const datasetId = await createDataset(page, projectId, "E2E field A");

  // No CRS UI exists (see the header note): seed it, reload so the
  // workspace re-reads the dataset, then the point form is enabled.
  await seedCrs(page, datasetId);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "E2E field A" }),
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
  await page.getByLabel("Show archived").check();
  await expect(
    page.getByRole("cell", { name: "P-001", exact: true }),
  ).toBeVisible();
});

test("switching datasets replaces the points list and survives reload (AC-04)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Points Switch");
  const datasetAId = await createDataset(page, projectId, "E2E switch A");
  await seedCrs(page, datasetAId);
  await page.reload();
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
  await seedCrs(page, datasetBId);
  await page.reload();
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
