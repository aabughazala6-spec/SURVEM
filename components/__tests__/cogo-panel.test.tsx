/**
 * COGO panel tests — SURVEM-PS-04 P-04 (§6.4, §5.4, §8).
 *
 * The panel on the dataset workspace page: run each function
 * through the UI, the result with its context and rounded display,
 * both distance–distance solutions with pick-one-to-save, saving a
 * derived point, DMS input, and the gates — Field sees no save
 * form, an archived dataset shows the frozen note and no save, and
 * degenerate inputs surface by name.
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { addMember } from "../../lib/memberships";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import DatasetWorkspacePage from "../../app/projects/[projectId]/datasets/[datasetId]/page";
import CogoPanel from "../../components/CogoPanel";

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

const FIELD_ID = "user-field";

async function seedWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Cairo Metro");
  const dataset = await makeDataset(
    db,
    project.id,
    "Field A",
    "field",
    TEST_CRS,
  );
  // 3-4-5 triangle: P1 -> P2 is 5 m at 36.8699°.
  await makePoint(db, project.id, dataset.id, "P1", {
    easting: 500000,
    northing: 1000000,
    elevation: 100,
    heightKind: "orthometric",
  });
  await makePoint(db, project.id, dataset.id, "P2", {
    easting: 500003,
    northing: 1000004,
    elevation: 104,
    heightKind: "orthometric",
  });
  await makePoint(db, project.id, dataset.id, "P3", {
    easting: 500100,
    northing: 1000000,
  });
  await makePoint(db, project.id, dataset.id, "P4", {
    easting: 500100,
    northing: 1000100,
  });
  await makePoint(db, project.id, dataset.id, "P5", {
    easting: 500000,
    northing: 1000100,
  });
  return { project, dataset };
}

async function selectWorkspace(projectId: string, datasetId: string) {
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(projectId);
  await store.selectDataset(datasetId);
}

async function waitForWorkspaceReady() {
  // The page effect re-selects the dataset on mount (async), and the
  // re-select clears transient COGO state — wait for the points
  // table to load before typing, so the load has settled.
  // A remount reopens on the hash-persisted tab; start from the
  // overview so the points-table wait below is meaningful.
  fireEvent.click(await screen.findByRole("tab", { name: "Overview" }));
  await screen.findByText("P1");
  // Panels live behind workspace tabs now; COGO is on Compute.
  fireEvent.click(screen.getByRole("tab", { name: "Compute" }));
  await screen.findByRole("button", { name: "Run COGO" });
}

function setField(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), {
    target: { value },
  });
}

async function runCogo() {
  fireEvent.click(screen.getByRole("button", { name: "Run COGO" }));
}

describe("COGO panel — run and display (P-04, §5.4)", () => {
  it("runs inverse and shows the rounded result with context", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();

    setField("From point", "P1");
    setField("To point", "P2");
    await runCogo();

    await screen.findByText("Result — inverse", undefined, { timeout: 5000 });
    // Rounded display (§5.4): distance 3 decimals, azimuth 4.
    await screen.findByText(/Horizontal distance: 5\.000 m/);
    await screen.findByText(/Azimuth: 36\.8699°/);
    await screen.findByText(/Vertical difference: 4\.000 m/);
    await screen.findByText(/3D distance: 6\.403 m/);
    // Context travels with the result (§4.1). Seeding created 5
    // points, each bumping the version — match the shape, not the number.
    await screen.findByText(/CRS EPSG:22992 • dataset v\d+/);
    // No save form: inverse produces no coordinate (§4.4).
    expect(
      screen.queryByLabelText("Derived point code"),
    ).toBeNull();
  });

  it("shows full precision on request (§6.4)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();
    setField("From point", "P1");
    setField("To point", "P2");
    await runCogo();
    await screen.findByText(/Azimuth: 36\.8699°/);

    fireEvent.click(
      screen.getByRole("button", { name: "Show full precision" }),
    );
    await screen.findByText(/Azimuth: 36\.86989764584402°/);
  });

  it("runs forward with a DMS azimuth and saves the derived point", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();

    fireEvent.change(screen.getByLabelText("COGO function"), {
      target: { value: "forward" },
    });
    setField("From point", "P1");
    setField("Azimuth (°)", "45°00'00\"");
    setField("Distance (m)", "100");
    await runCogo();

    await screen.findByText("Result — forward", undefined, { timeout: 5000 });
    await screen.findByText(/Easting: 500070\.711 m/);
    await screen.findByText(/Northing: 1000070\.711 m/);
    // The §4.4 description suggestion is prefilled (no jest-dom
    // matchers are installed: check the property directly).
    expect(
      (
        screen.getByLabelText(
          "Derived point description",
        ) as HTMLInputElement
      ).value,
    ).toBe("Derived from forward from P1");

    setField("Derived point code", "C-01");
    const versionBefore =
      useSurvemStore.getState().datasets[0].version;
    fireEvent.click(
      screen.getByRole("button", { name: "Save derived point" }),
    );
    await screen.findByText(/Saved as C-01 \(origin: derived\)/);
    // The saved point is in the reloaded table.
    await waitFor(() => {
      expect(
        useSurvemStore
          .getState()
          .points.map((p) => p.code),
      ).toContain("C-01");
    });
    expect(useSurvemStore.getState().datasets[0].version).toBe(
      versionBefore + 1,
    );
  });

  it("distance–distance shows both solutions and saves the picked one", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();

    fireEvent.change(screen.getByLabelText("COGO function"), {
      target: { value: "distanceDistance" },
    });
    setField("From point", "P1");
    setField("Radius 1 (m)", "5");
    setField("To point", "P2");
    setField("Radius 2 (m)", "5");
    await runCogo();

    await screen.findByText("Result — distanceDistance", undefined, { timeout: 5000 });
    await screen.findByText(/2 solutions — pick one to save:/);
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(2);
    // Pick solution 2 (the southern one) and save it.
    fireEvent.click(radios[1]);
    setField("Derived point code", "C-02");
    fireEvent.click(
      screen.getByRole("button", { name: "Save derived point" }),
    );
    await screen.findByText(/Saved as C-02 \(origin: derived\)/);
    // The save sets the confirmation before the points reload
    // finishes — wait for the reloaded page to include the point.
    await waitFor(() => {
      const saved = useSurvemStore
        .getState()
        .points.find((p) => p.code === "C-02");
      expect(saved).not.toBeUndefined();
      expect(saved?.derivedFrom).toContain("sol=1");
      expect(saved?.easting).toBeCloseTo(500004.9641, 4);
    });
  });

  it("runs polygon from the vertex fields (D-34)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();

    fireEvent.change(screen.getByLabelText("COGO function"), {
      target: { value: "polygon" },
    });
    setField("Vertex 1", "P1");
    setField("Vertex 2", "P3");
    setField("Vertex 3", "P4");
    fireEvent.click(screen.getByRole("button", { name: "Add vertex" }));
    setField("Vertex 4", "P5");
    await runCogo();

    await screen.findByText("Result — polygon", undefined, { timeout: 5000 });
    await screen.findByText(/Area: 10000\.000 m²/);
    await screen.findByText(/Perimeter: 400\.000 m/);
  });

  it("keeps typed inputs when the page remounts with the same context", async () => {
    // Regression: the page effect re-selects on mount, and the
    // re-select clears transient COGO state — with the guard in the
    // page (skip when the store already holds this exact context),
    // a remount must not wipe what the user typed.
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    const { unmount } = render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();
    setField("From point", "P1");
    setField("To point", "P2");
    unmount();
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();
    expect(
      (screen.getByLabelText("From point") as HTMLInputElement).value,
    ).toBe("P1");
    expect(
      (screen.getByLabelText("To point") as HTMLInputElement).value,
    ).toBe("P2");
  });

  it("surfaces a degenerate input by name and stays usable (D-33)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();
    setField("From point", "P1");
    setField("To point", "P1");
    await runCogo();

    await screen.findByText(/coincident points/);
    // Scoped to the COGO region: the dataset page also mounts the
    // PS-21 AssistantPanel, whose cloud-unavailable notice is a
    // role="status" outside this panel.
    expect(
      within(screen.getByRole("region", { name: "COGO" })).queryByRole(
        "status",
      ),
    ).toBeNull();
    // The form is usable again: a good run proceeds normally.
    setField("To point", "P2");
    await runCogo();
    await screen.findByText("Result — inverse", undefined, { timeout: 5000 });
  });

  it("chains a forward result into inverse via 'use as input' (§4.2, P-07 m3)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();

    fireEvent.change(screen.getByLabelText("COGO function"), {
      target: { value: "forward" },
    });
    setField("From point", "P1");
    setField("Azimuth (°)", "45");
    setField("Distance (m)", "100");
    await runCogo();
    await screen.findByText("Result — forward", undefined, { timeout: 5000 });
    await screen.findByText(/Easting: 500070\.711 m/);

    // The chain button appears (forward produces a coordinate);
    // inverse shows none.
    fireEvent.click(
      screen.getByRole("button", {
        name: /Use this coordinate as the From point/,
      }),
    );
    // The From field is now the transient coordinate, read-only.
    await screen.findByText(/From point — transient coordinate/);
    await screen.findByText(/E 500070\.711, N 1000070\.711 m/);
    expect(screen.queryByLabelText("From point")).toBeNull();

    // Switching function keeps the transient: the chain crosses
    // functions (forward → inverse).
    fireEvent.change(screen.getByLabelText("COGO function"), {
      target: { value: "inverse" },
    });
    await screen.findByText(/From point — transient coordinate/);
    setField("To point", "P2");
    await runCogo();
    await screen.findByText("Result — inverse", undefined, { timeout: 5000 });
    const expectedDistance = Math.hypot(
      500_003 - (500_000 + 100 * Math.SQRT1_2),
      1_000_004 - (1_000_000 + 100 * Math.SQRT1_2),
    ).toFixed(3);
    await screen.findByText(
      new RegExp(`Horizontal distance: ${expectedDistance} m`),
    );
    // No chain button on an inverse result (no coordinate).
    expect(
      screen.queryByRole("button", {
        name: /Use this coordinate as the From point/,
      }),
    ).toBeNull();
  });
});

describe("COGO panel — gates (P-04, §6.5)", () => {
  it("Field runs COGO but sees no save form (D-31)", async () => {
    const { project, dataset } = await seedWorkspace();
    await addMember(project.id, FIELD_ID, "field", db, "local-user");
    const store = useSurvemStore.getState();
    store.setActingUserId(FIELD_ID);
    await selectWorkspace(project.id, dataset.id);
    render(<CogoPanel />);

    await screen.findByText(/You can run COGO calculations/);
    setField("From point", "P1");
    setField("To point", "P2");
    await runCogo();
    await screen.findByText("Result — inverse", undefined, { timeout: 5000 });
    // No save control at all for Field — the form is not rendered.
    expect(screen.queryByLabelText("Derived point code")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Save derived point" }),
    ).toBeNull();
  });

  it("Field sees the save denial note on a savable result (D-31)", async () => {
    const { project, dataset } = await seedWorkspace();
    await addMember(project.id, FIELD_ID, "field", db, "local-user");
    const store = useSurvemStore.getState();
    store.setActingUserId(FIELD_ID);
    await selectWorkspace(project.id, dataset.id);
    render(<CogoPanel />);

    await screen.findByText(/You can run COGO calculations/);
    fireEvent.change(screen.getByLabelText("COGO function"), {
      target: { value: "forward" },
    });
    setField("From point", "P1");
    setField("Azimuth (°)", "45");
    setField("Distance (m)", "100");
    await runCogo();
    await screen.findByText("Result — forward", undefined, { timeout: 5000 });
    await screen.findByText(
      /Only Admin or Engineer can save this result/,
    );
  });

  it("archived freeze hides the save form but keeps the run (FR-12)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<CogoPanel disabled />);

    fireEvent.change(screen.getByLabelText("COGO function"), {
      target: { value: "forward" },
    });
    setField("From point", "P1");
    setField("Azimuth (°)", "45");
    setField("Distance (m)", "100");
    await runCogo();
    await screen.findByText("Result — forward", undefined, { timeout: 5000 });
    await screen.findByText(
      /Saving is frozen while the project or dataset is archived/,
    );
    expect(screen.queryByLabelText("Derived point code")).toBeNull();
  });
});
