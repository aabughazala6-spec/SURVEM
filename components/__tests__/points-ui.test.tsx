/**
 * Points UI tests — SURVEM-PS-02 P-05 (§6.4, FR-01–FR-07, D-05).
 *
 * Covers, through the Dataset Workspace page: the points table
 * renders the dataset's points; the create form adds a point and
 * shows it in the table; invalid input (empty code, out-of-range
 * easting) shows inline errors and creates nothing; the edit form
 * updates a point; archive removes the point from the active list
 * and "Show archived" brings it back; the observations section lists
 * and creates observations and offers NO edit control for them
 * (D-05); an archived project disables the write controls; a dataset
 * with no declared CRS cannot take points (FR-09); saving the edit
 * form without changes is a no-op and does not bump the version
 * (P-08 F-02).
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import { archiveProject } from "../../lib/projects";
import { db } from "../../lib/db";
import { getDatasetById } from "../../lib/datasets";
import { listPoints } from "../../lib/points";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makeObservation,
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

describe("Points UI (PS-02 P-05)", () => {
  it("shows the points table with the dataset's points", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
    await makePoint(db, project.id, dataset.id, "P-001");
    await makePoint(db, project.id, dataset.id, "P-002");
    await renderWorkspace(project.id, dataset.id);

    await screen.findByText("P-001");
    await screen.findByText("P-002");
    expect(screen.getByRole("region", { name: "Points" })).toBeDefined();
    expect(
      screen.getByRole("region", { name: "Observations" }),
    ).toBeDefined();
  });

  it("the create form adds a point and shows it in the table", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
    await renderWorkspace(project.id, dataset.id);
    await screen.findByText("No points yet in this dataset.");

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

    await screen.findByText("P-001");
    expect(
      await screen.findByRole("status"),
    ).toBeDefined();
    const points = await listPoints(project.id, dataset.id, {}, db);
    expect(points.ok).toBe(true);
    if (points.ok) {
      expect(points.value).toHaveLength(1);
    }
  });

  it("invalid input shows inline errors and creates nothing", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
    await renderWorkspace(project.id, dataset.id);
    await screen.findByText("No points yet in this dataset.");

    // Empty code + out-of-range easting (egypt-1907: 0..1,000,000).
    fireEvent.change(screen.getByLabelText("Easting"), {
      target: { value: "2000000" },
    });
    fireEvent.change(screen.getByLabelText("Northing"), {
      target: { value: "1000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add point" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/code is required|easting .* outside/);
    const points = await listPoints(project.id, dataset.id, {}, db);
    expect(points.ok).toBe(true);
    if (points.ok) {
      expect(points.value).toHaveLength(0);
    }
    // The form is usable again (not stuck "Adding…").
    expect(
      screen.getByRole("button", { name: "Add point" }),
    ).toBeDefined();
  });

  it("a duplicate code is rejected inline", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
    await makePoint(db, project.id, dataset.id, "P-001");
    await renderWorkspace(project.id, dataset.id);
    await screen.findByText("P-001");

    fireEvent.change(screen.getByLabelText("Code"), {
      target: { value: "p-001" },
    });
    fireEvent.change(screen.getByLabelText("Easting"), {
      target: { value: "500000" },
    });
    fireEvent.change(screen.getByLabelText("Northing"), {
      target: { value: "1000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add point" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/already exists/);
  });

  it("the edit form updates a point", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
    await makePoint(db, project.id, dataset.id, "P-001");
    await renderWorkspace(project.id, dataset.id);
    await screen.findByText("P-001");
    // The points table appears after loadPoints, but the page is
    // still loading observations — and the table's write buttons
    // stay disabled while `loading` is true. Wait for the page to
    // settle before clicking, or the click lands on a disabled
    // button and silently does nothing.
    await waitFor(() =>
      expect(useSurvemStore.getState().loading).toBe(false),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Edit point P-001" }),
    );
    // Both forms are on the page now, so the labels are ambiguous —
    // query the edit form's field by its pre-filled value instead.
    const easting = screen.getByDisplayValue("500000");
    fireEvent.change(easting, { target: { value: "500010" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(screen.queryByText("500010")).not.toBeNull(),
    );
    const points = await listPoints(project.id, dataset.id, {}, db);
    expect(points.ok).toBe(true);
    if (points.ok) {
      expect(points.value[0]?.easting).toBe(500010);
    }
  });

  it("saving the edit form without changes is a no-op (P-08 F-02)", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
    await makePoint(db, project.id, dataset.id, "P-001");
    await renderWorkspace(project.id, dataset.id);
    await screen.findByText("P-001");
    const before = await getDatasetById(project.id, dataset.id, db);
    expect(before.ok).toBe(true);

    fireEvent.click(
      screen.getByRole("button", { name: "Edit point P-001" }),
    );
    // Save without touching any field: the form sends the full field
    // set, so the data layer must recognize it as a no-op.
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Save changes" }),
      ).toBeNull(),
    );
    const after = await getDatasetById(project.id, dataset.id, db);
    expect(after.ok).toBe(true);
    if (before.ok && after.ok) {
      expect(after.value.version).toBe(before.value.version);
    }
    const points = await listPoints(project.id, dataset.id, {}, db);
    expect(points.ok).toBe(true);
    if (points.ok) {
      expect(points.value[0]?.easting).toBe(500000);
    }
  });

  it("archive removes the point from the active list; Show archived brings it back", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
    await makePoint(db, project.id, dataset.id, "P-001");
    await renderWorkspace(project.id, dataset.id);
    await screen.findByText("P-001");
    // See the edit-form test above: wait for the page to settle
    // (observations still loading) before clicking a button the
    // table disables while `loading` is true.
    await waitFor(() =>
      expect(useSurvemStore.getState().loading).toBe(false),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Archive point P-001" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("P-001")).toBeNull(),
    );
    await screen.findByText("No points yet in this dataset.");

    fireEvent.click(screen.getByLabelText("Show archived"));
    await screen.findByText("P-001");
    expect(
      screen.getByRole("button", { name: "Unarchive point P-001" }),
    ).toBeDefined();
  });

  it("selecting a point marks it and scopes the observations section", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
    const point = await makePoint(db, project.id, dataset.id, "P-001");
    await makeObservation(db, project.id, dataset.id, "P-001", {
      pointId: point.id,
    });
    await makeObservation(db, project.id, dataset.id, "P-999");
    await renderWorkspace(project.id, dataset.id);
    await screen.findByText("P-001");

    // Both observations show at dataset scope: P-999 has no point
    // link, so it only appears here.
    await screen.findByText("P-999");

    fireEvent.click(
      screen.getByRole("button", { name: "Select point P-001" }),
    );
    await screen.findByText("Selected");
    expect(
      await screen.findByText(/Showing observations for point P-001/),
    ).toBeDefined();
    // The P-999 observation (no point link) is out of scope now.
    await waitFor(() =>
      expect(screen.queryByText("P-999")).toBeNull(),
    );
  });

  it("the observations section creates observations and has no edit control (D-05)", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
    await makeObservation(db, project.id, dataset.id, "P-001");
    await renderWorkspace(project.id, dataset.id);

    const section = await screen.findByRole("region", {
      name: "Observations",
    });
    await within(section).findByText("P-001");
    // No edit control exists for observations, by design (D-05).
    expect(
      within(section).queryByRole("button", { name: /edit/i }),
    ).toBeNull();
    expect(
      within(section).getByRole("button", { name: /Archive observation/ }),
    ).toBeDefined();

    fireEvent.change(within(section).getByLabelText("Target code"), {
      target: { value: "P-002" },
    });
    fireEvent.change(within(section).getByLabelText("Instrument"), {
      target: { value: "TS-014" },
    });
    fireEvent.change(
      within(section).getByLabelText(
        "Values (name=value pairs, comma-separated)",
      ),
      { target: { value: "hzAngle=10, vAngle=20, slopeDist=100" } },
    );
    fireEvent.click(
      within(section).getByRole("button", { name: "Add observation" }),
    );
    await within(section).findByText("P-002");
  });

  it("an archived project disables the write controls", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
    await makePoint(db, project.id, dataset.id, "P-001");
    const archived = await archiveProject(project.id, db);
    expect(archived.ok).toBe(true);
    await renderWorkspace(project.id, dataset.id);
    await screen.findByText("P-001");

    expect(screen.getByRole("button", { name: "Add point" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(
      screen.getByRole("button", { name: "Archive point P-001" }),
    ).toHaveProperty("disabled", true);
    expect(
      screen.getByRole("button", { name: "Add observation" }),
    ).toHaveProperty("disabled", true);
    // The frozen note appears in both the table and the create form.
    expect(
      screen.getAllByText(/point changes are frozen/).length,
    ).toBeGreaterThan(0);
  });

  it("a dataset with no declared CRS cannot take points (FR-09)", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(db, project.id, "Field A", "field");
    await renderWorkspace(project.id, dataset.id);

    await screen.findByText(/has no declared CRS/);
    expect(screen.getByRole("button", { name: "Add point" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(useSurvemStore.getState().points).toEqual([]);
  });
});
