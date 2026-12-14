/**
 * Browser smoke test — SURVEM-PS-10 P-06 (§6.4, FR-01/FR-09).
 *
 * The sync panels in a real browser in the default local-only
 * environment: declared unavailable state (unconfigured or
 * signed-out, D-118), pending counters visible, audit panel
 * present. A mocked-client sync round-trip is proved in
 * components/__tests__/sync-panel.test.tsx; the live
 * two-account sync is the owner-present P-08 proof and is not
 * claimed here.
 */
import { expect, test } from "@playwright/test";

test("sync panels declare unavailable state with pending counters", async ({
  page,
}) => {
  await page.goto("/projects");
  await page.getByLabel("Project name").fill("E2E Sync Project");
  await page.getByRole("button", { name: "Create project" }).click();
  // Dev-server route compilation can exceed the default 5s
  // expect timeout on a cold run; the navigation itself is
  // what is under test, not compile speed.
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/, {
    timeout: 30_000,
  });
  await expect(
    page.getByRole("heading", { name: "E2E Sync Project" }),
  ).toBeVisible();

  await expect(
    page.getByRole("heading", { name: "Cloud sync" }),
  ).toBeVisible();
  await expect(page.getByText(/Sync unavailable:/)).toBeVisible();
  await expect(page.getByText(/pending: \d+ record/)).toBeVisible();
  await expect(page.getByText(/Last push:/)).toBeVisible();

  await expect(
    page.getByRole("heading", { name: "Audit log" }),
  ).toBeVisible();
  await expect(page.getByText(/Append-only/)).toBeVisible();
  await expect(page.getByText("project.create")).toBeVisible();
});
