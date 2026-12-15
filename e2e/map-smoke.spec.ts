/**
 * Browser smoke tests — SURVEM-PS-08 P-06 (§8 AC-04/05/06/08/09).
 *
 * The map journey in a real browser: create a project and a
 * projected dataset (EPSG:22992 through the dataset form), add
 * points through the point form, then use the Map panel —
 * declared context/counts, a non-blank canvas proven by pixel
 * sampling (active-point colour present, not just "element
 * exists"), fit, a canvas click at the fit-computed position of
 * a known point selecting it (inspector card + table Selected
 * marker, D-83), search-by-code jump and its explicit failure
 * answer, wheel zoom (pixel change), archiving a point in the
 * table announcing staleness with the drawing held (D-91),
 * explicit reload, the archived layer toggle (counts, aria
 * label, archived-tone pixels), and adding a point announcing
 * staleness again until reload lands it searchable. External
 * network requests are monitored throughout the map
 * interactions: the panel must make none (D-79/AC-05).
 *
 * The second test is the geographic + gesture check: an
 * EPSG:4326 dataset declares degrees and the distortion
 * warning (no metric claim, AC-05), keyboard zoom/fit/Escape
 * work (D-90), and a two-finger pinch is dispatched through
 * CDP touch events — Playwright's touchscreen API is
 * single-tap only, so pinch proof goes through the DevTools
 * protocol and asserts the canvas pixels actually changed.
 * The 1k/5k/10k/50k numbers are data-layer only
 * (scripts/benchmark-map.ts); this fixture proves the panel
 * path in a real browser, not 50k UI responsiveness.
 */
import { expect, test, type Page } from "@playwright/test";

async function createProject(page: Page, name: string): Promise<string> {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "SURVEM" }),
  ).toBeVisible({ timeout: 30_000 });
  // Cold dev-server hydration can swallow the first click.
  await page.waitForLoadState("networkidle");
  await page.getByRole("link", { name: "Go to Projects" }).click();
  await expect(page).toHaveURL(/\/projects$/, { timeout: 30_000 });
  await page.getByLabel("Project name").fill(name);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/, { timeout: 30_000 });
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
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Dataset name").fill(name);
  await page.getByLabel("CRS").selectOption(crs);
  await page.getByRole("button", { name: "Create dataset" }).click();
  const link = page.getByRole("link", { name, exact: true });
  await expect(link).toBeVisible();
  await link.click();
  // Cold dev-server route compilation on this VM can take
  // tens of seconds; one click, long navigation wait.
  await expect(page).toHaveURL(
    /\/projects\/[0-9a-f-]+\/datasets\/[0-9a-f-]+$/,
    { timeout: 45_000 },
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

interface CanvasPixels {
  nonBackground: number;
  activeTone: number;
  archivedTone: number;
  selectedTone: number;
  signature: number;
}

/** Sample the real canvas bitmap: honest non-blank proof. */
async function canvasPixels(page: Page): Promise<CanvasPixels> {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    if (canvas === null) throw new Error("no canvas in page");
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("no 2d context");
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let nonBackground = 0;
    let activeTone = 0;
    let archivedTone = 0;
    let selectedTone = 0;
    let signature = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      signature = (signature * 31 + r * 3 + g * 5 + b * 7) % 1_000_000_007;
      if (!(r === 10 && g === 10 && b === 10)) nonBackground += 1;
      // Active #38bdf8, archived #a3a3a3, selected ring #fbbf24.
      if (r < 110 && g > 150 && b > 200) activeTone += 1;
      if (r > 130 && r < 190 && Math.abs(r - g) < 12 && Math.abs(g - b) < 12) {
        archivedTone += 1;
      }
      if (r > 200 && g > 140 && b < 110) selectedTone += 1;
    }
    return { nonBackground, activeTone, archivedTone, selectedTone, signature };
  });
}

test("Map panel: fit, click-pick, search, layers, staleness in the browser (AC-04/06/08)", async ({
  page,
}) => {
  // Cold dev-server route compilation + the full journey.
  test.setTimeout(180_000);
  // AC-05: no external request may leave the panel (D-79).
  const externalRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      externalRequests.push(request.url());
    }
  });

  const projectId = await createProject(page, "E2E Map Metro");
  await createDataset(page, projectId, "E2E map A", "EPSG:22992");
  await createPoint(page, "A1", "500000", "1000000");
  await createPoint(page, "A2", "500100", "1000000");
  await createPoint(page, "A3", "500100", "1000100");
  // Reload so the snapshot loads with the seeded points (the
  // add-point staleness path is exercised explicitly below).
  await page.reload();

  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Map" }).click();
  const mapSection = page.getByRole("region", { name: "Map" });
  await expect(
    mapSection.getByRole("heading", { name: "Map", exact: true }),
  ).toBeVisible();
  await expect(
    mapSection.getByText(/CRS: EPSG:22992 · Units: metres/),
  ).toBeVisible();
  await expect(mapSection.getByText(/3 active in layer/)).toBeVisible();
  await expect(mapSection.getByText(/0 archived hidden/)).toBeVisible();

  const canvas = mapSection.getByRole("application", {
    name: /Map of \d+ active points in view/,
  });
  await expect(canvas).toBeVisible();
  await canvas.scrollIntoViewIfNeeded();
  await mapSection
    .getByRole("button", { name: "Fit map to extent" })
    .click();

  // Non-blank, honestly: grid/labels/points painted, including
  // active-tone point pixels.
  await expect
    .poll(async () => (await canvasPixels(page)).activeTone)
    .toBeGreaterThan(0);
  const fitted = await canvasPixels(page);
  expect(fitted.nonBackground).toBeGreaterThan(1000);

  // Click A3 at its fit-computed screen position: extent
  // 100×100 m, 5% margin per side → 110 m fitted span, center
  // (500050, 1000050); A3 sits (+50, +50) from center, north up.
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("canvas has no bounding box");
  const scale = Math.min(box.width / 110, box.height / 110);
  await page.mouse.click(
    box.x + box.width / 2 + 50 * scale,
    box.y + box.height / 2 - 50 * scale,
  );
  const inspector = page.getByLabel("Map point inspector");
  await expect(inspector.getByText("Point A3")).toBeVisible();
  await expect(inspector.getByText("500100")).toBeVisible();
  // Table highlight follows the shared selection (D-83), and
  // the selection ring is painted on the canvas.
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "A3" })
      .getByText("Selected", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () => (await canvasPixels(page)).selectedTone)
    .toBeGreaterThan(0);

  // Search jump (case-insensitive) moves inspector + table.
  await mapSection.getByLabel("Search map by point code").fill("a1");
  await mapSection.getByRole("button", { name: "Jump to point" }).click();
  await expect(inspector.getByText("Point A1")).toBeVisible();
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "A1" })
      .getByText("Selected", { exact: true }),
  ).toBeVisible();

  // Absent code: explicit answer, selection unmoved.
  await mapSection.getByLabel("Search map by point code").fill("NOPE");
  await mapSection.getByRole("button", { name: "Jump to point" }).click();
  await expect(
    mapSection.getByText(/No point with code "NOPE" in this dataset/),
  ).toBeVisible();
  await expect(inspector.getByText("Point A1")).toBeVisible();

  // Wheel zoom around the canvas center repaints the scene.
  await canvas.scrollIntoViewIfNeeded();
  const beforeWheel = await canvasPixels(page);
  const wheelBox = await canvas.boundingBox();
  if (wheelBox === null) throw new Error("canvas has no bounding box");
  await page.mouse.move(
    wheelBox.x + wheelBox.width / 2,
    wheelBox.y + wheelBox.height / 2,
  );
  await page.mouse.wheel(0, -600);
  await expect
    .poll(async () => (await canvasPixels(page)).signature)
    .not.toBe(beforeWheel.signature);
  await mapSection
    .getByRole("button", { name: "Fit map to extent" })
    .click();

  // Archiving A2 in the table moves the data past the snapshot:
  // staleness is announced and the drawing still shows 3 active
  // until the explicit reload (D-91).
  await page
    .getByRole("button", { name: "Archive point A2" })
    .click();
  await expect(
    mapSection.getByText(/The data changed since this snapshot/),
  ).toBeVisible();
  await expect(mapSection.getByText(/3 active in layer/)).toBeVisible();
  await mapSection
    .getByRole("button", { name: "Reload map snapshot" })
    .click();
  await expect(mapSection.getByText(/2 active in layer/)).toBeVisible();
  await expect(mapSection.getByText(/1 archived hidden/)).toBeVisible();

  // Archived layer on: counts, aria label and archived-tone
  // pixels all declare the distinguished batch.
  await mapSection.getByLabel("Show archived points on map").check();
  await expect(mapSection.getByText(/1 archived in layer/)).toBeVisible();
  await expect(
    mapSection.getByRole("application", {
      name: /Map of \d+ active points in view \(\d+ in layer\) and \d+ archived points in view \(1 in layer\)/,
    }),
  ).toBeVisible();
  await expect
    .poll(async () => (await canvasPixels(page)).archivedTone)
    .toBeGreaterThan(0);

  // Adding a point announces staleness again; reload lands it
  // and search finds it.
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Overview" }).click();
  await createPoint(page, "A5", "500050", "1000050");
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Map" }).click();
  await expect(
    mapSection.getByText(/The data changed since this snapshot/),
  ).toBeVisible();
  await mapSection
    .getByRole("button", { name: "Reload map snapshot" })
    .click();
  await expect(mapSection.getByText(/3 active in layer/)).toBeVisible();
  await mapSection.getByLabel("Search map by point code").fill("A5");
  await mapSection.getByRole("button", { name: "Jump to point" }).click();
  await expect(inspector.getByText("Point A5")).toBeVisible();

  expect(externalRequests).toEqual([]);
});

test("Geographic map declares degrees; keyboard and pinch gestures work (AC-05/09)", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const started = Date.now();
  const projectId = await createProject(page, "E2E Map Geo");
  await createDataset(page, projectId, "E2E map geo", "EPSG:4326");
  await createPoint(page, "G1", "31.25", "30.05");
  await createPoint(page, "G2", "31.26", "30.05");
  await createPoint(page, "G3", "31.26", "30.06");
  await page.reload();

  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Map" }).click();
  const mapSection = page.getByRole("region", { name: "Map" });
  await expect(
    mapSection.getByText(/CRS: EPSG:4326 · Units: degrees/),
  ).toBeVisible();
  await expect(
    mapSection.getByText(/a degree is not a distance/),
  ).toBeVisible();
  const canvas = mapSection.getByRole("application", {
    name: /Map of \d+ active points in view/,
  });
  await expect(canvas).toBeVisible();
  await canvas.scrollIntoViewIfNeeded();
  await expect
    .poll(async () => (await canvasPixels(page)).activeTone)
    .toBeGreaterThan(0);

  // Keyboard (D-90): search-select, Escape clears, + zooms
  // (pixels change), F refits.
  await mapSection.getByLabel("Search map by point code").fill("G2");
  await mapSection.getByRole("button", { name: "Jump to point" }).click();
  const inspector = page.getByLabel("Map point inspector");
  await expect(inspector.getByText("Point G2")).toBeVisible();
  await canvas.focus();
  await page.keyboard.press("Escape");
  await expect(inspector).toBeHidden();
  const beforeKeys = await canvasPixels(page);
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await expect
    .poll(async () => (await canvasPixels(page)).signature)
    .not.toBe(beforeKeys.signature);
  await page.keyboard.press("f");

  // Pinch via CDP touch events (Playwright touchscreen is
  // single-tap only): two fingers spreading from the canvas
  // center must zoom — asserted by pixel change, not assumed.
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("canvas has no bounding box");
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const beforePinch = await canvasPixels(page);
  const cdp = await page.context().newCDPSession(page);
  const touch = (
    type: "touchStart" | "touchMove" | "touchEnd",
    spread: number,
  ) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints:
        type === "touchEnd"
          ? []
          : [
              { x: cx - spread, y: cy, id: 1 },
              { x: cx + spread, y: cy, id: 2 },
            ],
    });
  await touch("touchStart", 40);
  for (const spread of [60, 85, 115, 150]) {
    await touch("touchMove", spread);
  }
  await touch("touchEnd", 0);
  await expect
    .poll(async () => (await canvasPixels(page)).signature)
    .not.toBe(beforePinch.signature);

  console.log(
    `map geographic + gestures browser flow: ${Date.now() - started} ms`,
  );
});
