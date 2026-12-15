/**
 * Surface panel tests — SURVEM-PS-16 P-06 (D-195–D-211).
 *
 * The panel in the dataset workspace: open, compute a
 * preview with excluded-by-reason declared and the
 * convex-hull limitation shown, save into history, query
 * height inside/outside the hull, and the Field
 * compute-only gate (D-205).
 */
import "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import SurfacePanel from "../../components/SurfacePanel";
import { archiveDataset } from "../../lib/datasets";
import { db } from "../../lib/db";
import { LocaleProvider } from "../../lib/i18n/provider";
import { addMember } from "../../lib/memberships";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";

const FIELD_ID = "user-field";

async function seedWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Cairo Metro");
  const dataset = await makeDataset(
    db, project.id, "Terrain A", "field", TEST_CRS,
  );
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      await makePoint(db, project.id, dataset.id, `G${row}${col}`, {
        easting: 500_000 + col * 10,
        northing: 1_000_000 + row * 10,
        elevation: 100 + col,
      });
    }
  }
  await makePoint(db, project.id, dataset.id, "NOZ", {
    easting: 500_005,
    northing: 1_000_005,
    elevation: null,
  });
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(project.id);
  await store.selectDataset(dataset.id);
  return { project, dataset };
}

function renderPanel() {
  return render(
    <LocaleProvider>
      <SurfacePanel />
    </LocaleProvider>,
  );
}

describe("SurfacePanel", () => {
  it("computes, saves into history, and queries height", async () => {
    await seedWorkspace();
    renderPanel();
    expect(
      await screen.findByRole("heading", {
        name: "Terrain / Surface (TIN)",
      }),
    ).toBeTruthy();
    fireEvent.click(
      await screen.findByRole("button", { name: "Open surface panel" }),
    );
    // Height kind defaults to unknown (D-197); choose orthometric.
    fireEvent.change(
      await screen.findByLabelText("Height kind"),
      { target: { value: "orthometric" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Compute surface" }),
    );
    expect(
      await screen.findByText(/9 points used • 1 excluded • 8 triangles/),
    ).toBeTruthy();
    expect(screen.getByText(/no breaklines or boundary/)).toBeTruthy();
    expect(screen.getByText(/1 no elevation/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save surface" }));
    expect(
      await screen.findByText(/9 points • 8 triangles/),
    ).toBeTruthy();
    // Query inside the hull, then outside (no-data, D-202).
    fireEvent.change(screen.getByLabelText("Easting (m)"), {
      target: { value: "500010" },
    });
    fireEvent.change(screen.getByLabelText("Northing (m)"), {
      target: { value: "1000010" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Query" }));
    expect(await screen.findByText(/Elevation 101\.000 m/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Easting (m)"), {
      target: { value: "600000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Query" }));
    expect(
      await screen.findByText(/Outside the surface hull/),
    ).toBeTruthy();
  });

  it("archived dataset hides compute/save with declared note", async () => {
    const { project, dataset } = await seedWorkspace();
    const archived = await archiveDataset(project.id, dataset.id, db);
    expect(archived.ok).toBe(true);
    const store = useSurvemStore.getState();
    await store.selectDataset(dataset.id);
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", { name: "Open surface panel" }),
    );
    expect(
      await screen.findByText(/history readable, no new surfaces/),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Compute surface" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Save surface" }),
    ).toBeNull();
    expect(screen.getByText(/click the map/)).toBeTruthy();
  });

  it("field member computes but sees no save button (D-205)", async () => {
    const { project } = await seedWorkspace();
    await addMember(project.id, FIELD_ID, "field", db, "local-user");
    useSurvemStore.getState().setActingUserId(FIELD_ID);
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", { name: "Open surface panel" }),
    );
    expect(
      await screen.findByText(/saving a surface is Admin\/Engineer only/),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Save surface" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Compute surface" }),
    ).toBeTruthy();
  });
});
