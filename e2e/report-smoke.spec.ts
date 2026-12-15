/**
 * Browser smoke tests — SURVEM-PS-13 P-06 (AC-01/AC-04/AC-05).
 *
 * English journey: create project/dataset/points, preview a
 * coordinate-table report (no record yet), generate (register
 * record + print view with header/signature), reload (register
 * persists, generation disarmed), reprint from the register.
 * Arabic journey: report language Arabic inside the English UI —
 * the print view is RTL with Arabic labels and Western digits.
 * Print-media emulation asserts only the report document shows.
 */
import { expect, test, type Page } from "@playwright/test";

async function createProject(page: Page, name: string): Promise<string> {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "SURVEM" })).toBeVisible({
    timeout: 30_000,
  });
  await page.goto("/projects");
  await expect(page).toHaveURL(/\/projects$/, { timeout: 30_000 });
  await page.getByLabel("Project name").fill(name);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/, { timeout: 30_000 });
  const match = /\/projects\/([0-9a-f-]+)$/.exec(page.url());
  if (match === null) throw new Error(`no project id in URL: ${page.url()}`);
  return match[1];
}

async function createDatasetWithPoints(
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
    { timeout: 30_000 },
  );
  for (const [code, easting, northing] of [
    ["A1", "500000", "1000000"],
    ["A2", "500100", "1000000"],
  ] as const) {
    await page.getByLabel("Code", { exact: true }).fill(code);
    await page.getByLabel("Easting", { exact: true }).fill(easting);
    await page.getByLabel("Northing", { exact: true }).fill(northing);
    await page.getByRole("button", { name: "Add point" }).click();
    await expect(
      page.getByRole("cell", { name: code, exact: true }),
    ).toBeVisible();
  }
}

test("Report preview, generate, register, reprint (AC-01/AC-05)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Report Metro");
  await createDatasetWithPoints(page, projectId, "E2E report A");

  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Review & Reports" }).click();
  await expect(
    page.getByRole("heading", { name: "Reports and delivery register" }),
  ).toBeVisible();
  await expect(
    page.getByText("No reports generated for this dataset yet."),
  ).toBeVisible();
  const generate = page.getByRole("button", {
    name: "Generate and record report",
  });
  await expect(generate).toBeDisabled();

  await page.getByRole("button", { name: "Preview report" }).click();
  await expect(page.getByText(/2 rows • dataset version/)).toBeVisible();
  await expect(
    page.getByText("No reports generated for this dataset yet."),
  ).toBeVisible();
  await expect(generate).toBeEnabled();

  await generate.click();
  await expect(
    page.getByText(/Report recorded in the delivery register/),
  ).toBeVisible();
  const printView = page.locator("article.report-print");
  await expect(printView).toBeVisible();
  await expect(printView.getByText("Coordinate table")).toBeVisible();
  await expect(printView.getByText("500000.000")).toBeVisible();
  await expect(printView.getByText("Prepared by")).toBeVisible();
  await expect(printView.getByText("Approved by")).toBeVisible();

  // Print media: only the report document survives.
  await page.emulateMedia({ media: "print" });
  await expect(printView).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate and record report" }),
  ).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  // Reload: register persists, generation disarmed (preview gone).
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Reprint from register" }),
  ).toBeVisible();
  await expect(generate).toBeDisabled();

  // Reprint from the register regenerates with the hash check.
  await page.getByRole("button", { name: "Reprint from register" }).click();
  await expect(printView).toBeVisible();
  await expect(printView.getByText("500100.000")).toBeVisible();
});

test("Arabic report in English UI renders RTL, Western digits (AC-04)", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Report Arabic");
  await createDatasetWithPoints(page, projectId, "E2E report arabic");

  await page.getByLabel("Report language").selectOption("ar");
  await page.getByRole("button", { name: "Preview report" }).click();
  await expect(page.getByText(/2 rows • dataset version/)).toBeVisible();
  await page
    .getByRole("button", { name: "Generate and record report" })
    .click();

  const printView = page.locator("article.report-print");
  await expect(printView).toBeVisible();
  await expect(printView).toHaveAttribute("dir", "rtl");
  await expect(printView).toHaveAttribute("lang", "ar");
  await expect(printView.getByText("جدول إحداثيات")).toBeVisible();
  await expect(printView.getByText("500000.000")).toBeVisible();
  const text = (await printView.textContent()) ?? "";
  expect(text).not.toMatch(/[٠-٩]/);
});
