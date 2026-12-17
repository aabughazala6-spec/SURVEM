/**
 * Traverse panel tests — SURVEM-PS-05 P-04 (§6.4, §5.4, §8).
 *
 * The panel on the dataset workspace page: evaluate the closed
 * square through the UI, the result with its context and rounded
 * display, the per-station corrections table, saving a run, viewing
 * it, applying it as adjusted points, and the gates — Field sees no
 * save/apply controls, an archived dataset shows the frozen note
 * and no save, and degenerate inputs surface by name.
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
import TraversePanel from "../../components/TraversePanel";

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
  // 100×100 square S1 → S2 → S3 → S4 → S1 (clockwise walk).
  await makePoint(db, project.id, dataset.id, "S1", {
    easting: 500000,
    northing: 1000000,
  });
  await makePoint(db, project.id, dataset.id, "S2", {
    easting: 500000,
    northing: 1000100,
  });
  await makePoint(db, project.id, dataset.id, "S3", {
    easting: 500100,
    northing: 1000100,
  });
  await makePoint(db, project.id, dataset.id, "S4", {
    easting: 500100,
    northing: 1000000,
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
  // The page effect re-selects the dataset on mount (async) — wait
  // for the points table to load before typing, so the load has
  // settled.
  // A remount reopens on the hash-persisted tab; start from the
  // overview so the points-table wait below is meaningful.
  fireEvent.click(await screen.findByRole("tab", { name: "Overview" }));
  await screen.findByText("S1");
  // Panels live behind workspace tabs now; Traverse is on Compute.
  fireEvent.click(screen.getByRole("tab", { name: "Compute" }));
  await screen.findByRole("region", { name: "Traverse" });
}

function setField(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), {
    target: { value },
  });
}

/** Fill the closed-square form (backsight S4, all angles 90°, 100 m). */
function fillSquareForm({ azimuth = false }: { azimuth?: boolean } = {}) {
  setField("Start point", "S1");
  if (azimuth) {
    fireEvent.change(screen.getByLabelText("Start direction"), {
      target: { value: "azimuth" },
    });
    setField("Start azimuth (°)", "0");
  } else {
    setField("Backsight point code", "S4");
  }
  setField("Closing point", "S1");
  const legs: [string, string][] = [
    ["S1", "S2"],
    ["S2", "S3"],
    ["S3", "S4"],
    ["S4", "S1"],
  ];
  fireEvent.click(screen.getByRole("button", { name: "Add leg" }));
  fireEvent.click(screen.getByRole("button", { name: "Add leg" }));
  legs.forEach(([from, to], i) => {
    setField(`Leg ${i + 1} from point`, from);
    setField(`Leg ${i + 1} to point`, to);
    setField(`Leg ${i + 1} interior angle (°)`, "90");
    setField(`Leg ${i + 1} horizontal distance (m)`, "100");
  });
}

async function evaluate() {
  fireEvent.click(screen.getByRole("button", { name: "Evaluate closure" }));
}

describe("Traverse panel — evaluate and display (P-04, §5.4)", () => {
  it("evaluates the closed square and shows the rounded result with context", async () => {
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

    fillSquareForm();
    await evaluate();

    await screen.findByText("Result — traverse (closed)", undefined, { timeout: 5000 });
    // Rounded display (§5.4): misclosures 3 decimals, precision 1:∞.
    await screen.findByText(/Angular misclosure: 0\.0″/);
    await screen.findByText(/Linear misclosure: 0\.000 m \(E 0\.000 m, N 0\.000 m\)/);
    await screen.findByText(/Relative precision: 1:∞/);
    await screen.findByText(/Within the default tolerances/);
    // Context travels with the result (§4.1).
    await screen.findByText(/CRS EPSG:22992 • dataset v\d+ • compass adjustment/);
    // Corrections table (§6.4): S2 adjusted to its known position.
    await screen.findByText("Corrections and adjusted coordinates");
    const rows = screen.getAllByRole("row");
    expect(rows.some((row) => /S2/.test(row.textContent ?? ""))).toBe(true);
    // Save form is present for Admin.
    expect(screen.getByLabelText("Run name")).not.toBeNull();
    // Scoped timeout 10s (owner 2026-12-17): slowest unscoped jsdom test
    // in full run (3114ms vs 5s default). Cause of the two earlier
    // 2061/2062 failures is UNPROVEN (failing test never identified);
    // see docs/KNOWN-FLAKES.md. No assertion weakened.
  }, 10_000);

  it("evaluates the closed square with a typed start azimuth (D-42)", async () => {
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
    fillSquareForm({ azimuth: true });
    await evaluate();

    await screen.findByText("Result — traverse (closed)", undefined, { timeout: 5000 });
    await screen.findByText(/Linear misclosure: 0\.000 m/);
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
    fillSquareForm();
    await evaluate();
    await screen.findByText(/Linear misclosure: 0\.000 m/);

    fireEvent.click(
      screen.getByRole("button", { name: "Show full precision" }),
    );
    await screen.findByText(
      /Linear misclosure: 0 m \(E 0 m, N 0 m\)/,
    );
  });

  it("saves a run, lists it, views it and applies it as adjusted points", async () => {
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
    fillSquareForm();
    await evaluate();
    await screen.findByText("Result — traverse (closed)", undefined, { timeout: 5000 });

    setField("Run name", "TR-01");
    const versionBefore = useSurvemStore.getState().datasets[0].version;
    fireEvent.click(screen.getByRole("button", { name: "Save run" }));
    await screen.findByText("Saved as TR-01");
    // The run is in the saved-runs list, with no version bump (D-47).
    await screen.findByText(/TR-01 — traverse \(closed\) • computed/);
    expect(useSurvemStore.getState().datasets[0].version).toBe(
      versionBefore,
    );

    // View shows the saved run's details.
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    await screen.findByText("Run TR-01 — traverse (closed) • computed");

    // Apply with the prefilled -ADJ codes.
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(
      (screen.getByLabelText("Code for station S2") as HTMLInputElement)
        .value,
    ).toBe("S2-ADJ");
    expect(
      (screen.getByLabelText("Code for station S3") as HTMLInputElement)
        .value,
    ).toBe("S3-ADJ");
    expect(
      (screen.getByLabelText("Code for station S4") as HTMLInputElement)
        .value,
    ).toBe("S4-ADJ");
    fireEvent.click(
      screen.getByRole("button", { name: "Apply adjusted points" }),
    );
    await screen.findByText(
      /Applied 3 adjusted points: S2-ADJ, S3-ADJ, S4-ADJ — dataset v\d+/,
    );
    // The applied points are in the reloaded table, version +1 (D-47).
    await waitFor(() => {
      expect(
        useSurvemStore.getState().points.map((p) => p.code),
      ).toContain("S2-ADJ");
    });
    expect(useSurvemStore.getState().datasets[0].version).toBe(
      versionBefore + 1,
    );
  });

  it("cancelling during apply-code entry writes nothing (§8)", async () => {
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
    fillSquareForm();
    await evaluate();
    await screen.findByText("Result — traverse (closed)", undefined, { timeout: 5000 });

    setField("Run name", "TR-01");
    const versionBefore = useSurvemStore.getState().datasets[0].version;
    fireEvent.click(screen.getByRole("button", { name: "Save run" }));
    await screen.findByText("Saved as TR-01");
    await screen.findByText(/TR-01 — traverse \(closed\) • computed/);

    // Open the apply form, edit a code, then cancel: no adjusted
    // points, no version bump, the run stays computed.
    fireEvent.click(await screen.findByRole("button", { name: "Apply" }));
    setField("Code for station S2", "S2-CHANGED");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Code for station S2")).toBeNull();
    expect(
      useSurvemStore.getState().points.map((p) => p.code),
    ).not.toContain("S2-CHANGED");
    expect(
      useSurvemStore.getState().points.map((p) => p.code),
    ).not.toContain("S2-ADJ");
    expect(useSurvemStore.getState().datasets[0].version).toBe(
      versionBefore,
    );
    await screen.findByText(/TR-01 — traverse \(closed\) • computed/);

    // Cancelling did not consume the run: applying now works.
    fireEvent.click(await screen.findByRole("button", { name: "Apply" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Apply adjusted points" }),
    );
    await screen.findByText(
      /Applied 3 adjusted points: S2-ADJ, S3-ADJ, S4-ADJ — dataset v\d+/,
    );
    await waitFor(() => {
      expect(useSurvemStore.getState().datasets[0].version).toBe(
        versionBefore + 1,
      );
    });
  });

  it("converts a raw circle reading into the interior angle (D-40)", async () => {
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
    setField("Leg 1 raw circle reading (°) — optional", "270");
    fireEvent.blur(
      screen.getByLabelText("Leg 1 raw circle reading (°) — optional"),
    );
    expect(
      (screen.getByLabelText("Leg 1 interior angle (°)") as HTMLInputElement)
        .value,
    ).toBe("90");
  });

  it("keeps typed inputs when the page remounts with the same context", async () => {
    // Regression: the page effect re-selects on mount, and the
    // re-select clears transient traverse state — with the guard in
    // the page (skip when the store already holds this exact
    // context), a remount must not wipe what the user typed.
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
    setField("Start point", "S1");
    setField("Backsight point code", "S2");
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
      (screen.getByLabelText("Start point") as HTMLInputElement).value,
    ).toBe("S1");
    expect(
      (screen.getByLabelText("Backsight point code") as HTMLInputElement)
        .value,
    ).toBe("S2");
  });

  it("surfaces a degenerate input by name and stays usable (D-49)", async () => {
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
    fillSquareForm();
    setField("Leg 1 interior angle (°)", "0");
    await evaluate();

    await screen.findByText(/interior angle out of range \(0, 360\)/);
    // Scoped to the Traverse region: the dataset page also mounts
    // the PS-21 AssistantPanel, whose cloud-unavailable notice is a
    // role="status" outside this panel.
    expect(
      within(screen.getByRole("region", { name: "Traverse" })).queryByRole(
        "status",
      ),
    ).toBeNull();
    // The form is usable again: a good run proceeds normally.
    setField("Leg 1 interior angle (°)", "90");
    await evaluate();
    await screen.findByText("Result — traverse (closed)", undefined, { timeout: 5000 });
  });
});

describe("Traverse panel — gates (P-04, §6.5)", () => {
  it("Field evaluates but sees no save or apply controls (D-48)", async () => {
    const { project, dataset } = await seedWorkspace();
    await addMember(project.id, FIELD_ID, "field", db, "local-user");
    const store = useSurvemStore.getState();
    store.setActingUserId(FIELD_ID);
    await selectWorkspace(project.id, dataset.id);
    render(<TraversePanel />);

    await screen.findByText(/You can evaluate traverse closures/);
    fillSquareForm();
    await evaluate();
    await screen.findByText("Result — traverse (closed)", undefined, { timeout: 5000 });
    // No save form at all for Field — the form is not rendered.
    expect(screen.queryByLabelText("Run name")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Save run" }),
    ).toBeNull();
    await screen.findByText(
      /Only Admin or Engineer can save this run/,
    );
  });

  it("archived freeze hides save/apply but keeps evaluation (§5.1 invariant 4)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<TraversePanel disabled />);

    fillSquareForm();
    await evaluate();
    await screen.findByText("Result — traverse (closed)", undefined, { timeout: 5000 });
    await screen.findByText(
      /Saving is frozen while the project or dataset is archived/,
    );
    expect(screen.queryByLabelText("Run name")).toBeNull();
  });
});

describe("Traverse panel — P-07 review fixes (m2/m3)", () => {
  it("never claims the angular tolerance when it was not measurable (m3)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<TraversePanel />);
    await screen.findByRole("button", { name: "Evaluate closure" });

    // Link S1 → S2 → S3, backsight S4, no closing azimuth: the
    // angular misclosure is not measurable, so the result must not
    // claim "within the default tolerances" wholesale.
    fireEvent.change(screen.getByLabelText("Traverse type"), {
      target: { value: "link" },
    });
    setField("Start point", "S1");
    setField("Backsight point code", "S4");
    setField("Closing point", "S3");
    setField("Leg 1 from point", "S1");
    setField("Leg 1 to point", "S2");
    setField("Leg 1 interior angle (°)", "90");
    setField("Leg 1 horizontal distance (m)", "100");
    setField("Leg 2 from point", "S2");
    setField("Leg 2 to point", "S3");
    setField("Leg 2 interior angle (°)", "90");
    setField("Leg 2 horizontal distance (m)", "100");
    await evaluate();

    await screen.findByText("Result — traverse (link)", undefined, { timeout: 5000 });
    await screen.findByText(/Angular misclosure: not measurable/);
    await screen.findByText(/angular tolerance \(30″√n\) was not checked/);
    expect(screen.queryByText(/Within the default tolerances/)).toBeNull();
  });

  it("closed-square corrections table has no duplicate React key (m2)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      render(<TraversePanel />);
      await screen.findByRole("button", { name: "Evaluate closure" });
      fillSquareForm();
      await evaluate();
      await screen.findByText("Corrections and adjusted coordinates");
      const keyWarnings = errorSpy.mock.calls.filter((call) =>
        call.some(
          (arg) => typeof arg === "string" && arg.includes("same key"),
        ),
      );
      expect(keyWarnings).toEqual([]);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
