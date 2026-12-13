/**
 * Save-failure UI tests for points — SURVEM-PS-02 P-07 (§8 failure
 * case "lost connection during local save", UI half, points edition).
 *
 * Mirrors components/__tests__/save-failure.test.tsx (PS-01 P-07):
 * when the local IndexedDB write fails, the data layer returns a
 * visible `{ ok: false }` error (lib/storage-errors.ts) instead of
 * throwing — so the forms must show that error inline, reset their
 * "saving" state, and create nothing.
 *
 * The failure is simulated by making the app singleton's Dexie table
 * method reject once, exactly as a failed IndexedDB write would.
 * The workspace page is rendered the same way as in
 * points-ui.test.tsx (P-05): the store acts as the local user, so the
 * project is created by that same id.
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { listObservations } from "../../lib/observations";
import { listPoints } from "../../lib/points";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import DatasetWorkspacePage from "../../app/projects/[projectId]/datasets/[datasetId]/page";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    children?: ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

async function renderWorkspace(projectId: string, datasetId: string) {
  render(
    <Suspense fallback={null}>
      <DatasetWorkspacePage params={resolvedParams({ projectId, datasetId })} />
    </Suspense>,
  );
  await screen.findByRole("heading", { name: /./ });
}

describe("Save failure is visible in the points UI (§8)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a failing point save shows the error and creates nothing", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(
      db,
      project.id,
      "Field A",
      "field",
      TEST_CRS,
    );
    await renderWorkspace(project.id, dataset.id);
    await screen.findByText("No points yet in this dataset.");

    vi.spyOn(db.points, "add").mockRejectedValueOnce(
      new Error("QuotaExceededError: storage full"),
    );

    fireEvent.change(screen.getByLabelText("Code"), {
      target: { value: "P-001" },
    });
    fireEvent.change(screen.getByLabelText("Easting"), {
      target: { value: "500000" },
    });
    fireEvent.change(screen.getByLabelText("Northing"), {
      target: { value: "1000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add point" }));

    // The store error is rendered in several places on the workspace
    // page (table, form, observations section) — all of them must
    // show the same storage error.
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.length).toBeGreaterThan(0);
    for (const alert of alerts) {
      expect(alert.textContent).toMatch(/local storage failed/i);
    }
    // The form is usable again (not stuck "Adding…") and nothing
    // was created.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Add point" }),
      ).toBeTruthy(),
    );
    const points = await listPoints(project.id, dataset.id, {}, db);
    expect(points.ok).toBe(true);
    if (points.ok) {
      expect(points.value).toHaveLength(0);
    }
  });

  it("a failing observation save shows the error and creates nothing", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(
      db,
      project.id,
      "Field A",
      "field",
      TEST_CRS,
    );
    await makePoint(db, project.id, dataset.id, "P-001");
    await renderWorkspace(project.id, dataset.id);
    await screen.findByText("P-001");
    // The points table appears after loadPoints, but the page is
    // still loading observations — and the table's Select button
    // stays disabled while `loading` is true. Wait for the page to
    // settle before clicking, or the click lands on a disabled
    // button and silently does nothing.
    await waitFor(() =>
      expect(useSurvemStore.getState().loading).toBe(false),
    );

    // Select the point so the observation form is scoped to it and
    // the target code is pre-filled.
    fireEvent.click(
      screen.getByRole("button", { name: "Select point P-001" }),
    );
    await screen.findByText(/Showing observations for point P-001/);

    vi.spyOn(db.observations, "add").mockRejectedValueOnce(
      new Error("QuotaExceededError: storage full"),
    );

    fireEvent.change(screen.getByLabelText("Instrument"), {
      target: { value: "TS-014" },
    });
    fireEvent.change(
      screen.getByLabelText(/Values \(name=value pairs/),
      { target: { value: "hzAngle=123.456, vAngle=89.123, slopeDist=45.67" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add observation" }),
    );

    const alerts = await screen.findAllByRole("alert");
    expect(alerts.length).toBeGreaterThan(0);
    for (const alert of alerts) {
      expect(alert.textContent).toMatch(/local storage failed/i);
    }
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Add observation" }),
      ).toBeTruthy(),
    );
    const observations = await listObservations(
      project.id,
      dataset.id,
      {},
      db,
    );
    expect(observations.ok).toBe(true);
    if (observations.ok) {
      expect(observations.value).toHaveLength(0);
    }
  });
});
