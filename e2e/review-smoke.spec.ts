/**
 * Browser smoke test — SURVEM-PS-14 P-06 (D-165–D-177).
 *
 * Journey: create project/dataset/points, submit for review,
 * approval blocked by the QA gate (no QA run), evaluate + save
 * QA, approve as the sole approver (declared self-approval —
 * the local user is the only member), state + history persist
 * across reload.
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

test("Submit, QA gate, sole-approver approval, history persists", async ({
  page,
}) => {
  const projectId = await createProject(page, "E2E Review Metro");
  await page.goto(`/projects/${projectId}/datasets`);
  await expect(page.getByRole("heading", { name: "Datasets" })).toBeVisible();
  await page.getByLabel("Dataset name").fill("E2E review A");
  await page.getByLabel("CRS").selectOption("EPSG:22992");
  await page.getByRole("button", { name: "Create dataset" }).click();
  await page.getByRole("link", { name: "E2E review A", exact: true }).click();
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

  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "Review & Reports" }).click();
  await expect(
    page.getByRole("heading", { name: "Review and approval" }),
  ).toBeVisible();
  await expect(page.getByText(/Draft — not submitted/)).toBeVisible();
  await expect(
    page.getByText("No review decisions recorded for this dataset yet."),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Submit current version for review" })
    .click();
  await expect(page.getByText(/Submitted — awaiting decision/)).toBeVisible();
  await expect(page.getByText(/QA gate: no stored QA run/)).toBeVisible();
  await expect(
    page.getByText(/only member who can approve/),
  ).toBeVisible();

  // Approval is blocked by the QA gate: no Approve button
  // while the gate blocks (P-07 minor), the gate note names it.
  await expect(
    page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);

  // Run + save QA on this version, then approve.
  await page.getByRole("button", { name: "Evaluate QA/QC" }).click();
  await page.getByLabel("QA run name").fill("QA-01");
  await page.getByRole("button", { name: "Save QA run" }).click();
  await page.reload();
  await expect(page.getByText(/Submitted — awaiting decision/)).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText(/State: Approved/)).toBeVisible();
  await expect(
    page.getByText(/Self-approval \(sole approver, declared\)/).first(),
  ).toBeVisible();

  await page.reload();
  await expect(page.getByText(/State: Approved/)).toBeVisible();
  await expect(page.getByText(/Decision history/)).toBeVisible();
});
