/**
 * QA/QC panel tests — SURVEM-PS-06 P-04 (§6.4, §5.4, §8).
 *
 * The panel on the dataset workspace page: evaluate with the
 * default parameters, the verdict with per-check summary (skipped
 * checks declared, never counted as passed), issues grouped by
 * check, saving a run, viewing it, resolving an issue, staleness
 * display (D-61), and the gates — Field sees no save/resolve
 * controls, an archived dataset shows the frozen note and no
 * save, invalid parameters surface by name.
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import { archiveDataset } from "../../lib/datasets";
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
import QaPanel from "../../components/QaPanel";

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

/**
 * Two clean points 100 m apart plus one noisy-sigma point: the
 * default evaluation fails on exactly one accuracy error issue.
 */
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
  const clean = {
    description: "control point",
    accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02, fix: "fixed" },
  };
  await makePoint(db, project.id, dataset.id, "A1", clean);
  await makePoint(db, project.id, dataset.id, "A2", {
    ...clean,
    easting: 500100,
  });
  await makePoint(db, project.id, dataset.id, "BAD-SIGMA", {
    ...clean,
    easting: 500200,
    accuracy: { sigmaE: 0.2, sigmaN: 0.01, sigmaH: 0.02 },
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
  // A remount reopens on the hash-persisted tab; start from the
  // overview so the points-table wait below is meaningful.
  fireEvent.click(await screen.findByRole("tab", { name: "Overview" }));
  await screen.findByText("A1");
  // Panels live behind workspace tabs now; QA is on QA/QC.
  fireEvent.click(screen.getByRole("tab", { name: "QA/QC" }));
  await screen.findByText("No saved QA runs yet.");
}

async function evaluate() {
  fireEvent.click(screen.getByRole("button", { name: "Evaluate QA/QC" }));
}

describe("QA panel — evaluate and display (P-04, §5.4)", () => {
  it("evaluates, shows the fail verdict, skipped checks and grouped issues", async () => {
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
    await evaluate();

    await screen.findByText("QA result — verdict: Fail");
    // Context travels with the result (§4.1).
    await screen.findByText(/CRS EPSG:22992 • computed on dataset v\d+/);
    await screen.findByText(/Examined: 3 points/);
    await screen.findByText(/Issues: 1 error, 0 warning, 0 info/);
    // Skipped checks are declared, never counted as passed.
    await screen.findByText(
      /check\(s\) skipped — skipped checks were not counted as passed/,
    );
    expect(screen.getAllByText(/Skipped — /).length).toBeGreaterThan(0);
    // The one issue, grouped under its check, measured vs limit.
    await screen.findByText("Accuracy verdict issues (1)");
    await screen.findByText(/Affected: point BAD-SIGMA/);
    await screen.findByText(/horizontalSigmaM: 0\.200/);
    await screen.findByText(/horizontalLimitM: 0\.050/);
    // Save form is present for Admin.
    expect(screen.getByLabelText("QA run name")).not.toBeNull();
  });

  it("disabling a check shows it skipped by parameters, not passed", async () => {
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
    fireEvent.click(screen.getByLabelText("Accuracy verdict"));
    await evaluate();

    // Without the accuracy check the noisy point raises no error.
    await screen.findByText(/QA result — verdict: Pass/);
    await screen.findByText(/Skipped — disabled by parameters/);
  });

  it("invalid parameter text surfaces by name and exits working state", async () => {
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
    fireEvent.change(screen.getByLabelText("Proximity radius (m)"), {
      target: { value: "abc" },
    });
    await evaluate();
    await screen.findByText(/must be a number/);
    expect(screen.queryByText(/Working on QA\/QC/)).toBeNull();
  });

  it("saves a run, lists it, views it and resolves its issue", async () => {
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
    await evaluate();
    await screen.findByText("QA result — verdict: Fail");

    fireEvent.change(screen.getByLabelText("QA run name"), {
      target: { value: "QA-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save QA run" }));
    await screen.findByText(/Saved as QA-01/);
    await screen.findByText(/QA-01 — verdict: Fail/);

    fireEvent.click(screen.getByRole("button", { name: "View QA run" }));
    await screen.findByText("QA run QA-01 — verdict: Fail");
    await screen.findByText("Stored issues");
    await screen.findByText(/Accuracy verdict — Error • Open/);

    fireEvent.click(
      await screen.findByRole("button", { name: "Resolve issue" }),
    );
    fireEvent.change(screen.getByLabelText("Resolution note"), {
      target: { value: "documented in the field book" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm resolution" }),
    );
    await screen.findByText(/Accuracy verdict — Error • Resolved/);
    await screen.findByText(/documented in the field book/);
  });

  it("shows staleness when the dataset version moved after saving (D-61)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<QaPanel />);
    await screen.findByText("No saved QA runs yet.");
    await evaluate();
    await screen.findByText("QA result — verdict: Fail");
    fireEvent.change(screen.getByLabelText("QA run name"), {
      target: { value: "QA-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save QA run" }));
    await screen.findByText(/Saved as QA-01/);

    // A material data change bumps the dataset version; the saved
    // run must then read as stale, never as current.
    await makePoint(db, project.id, dataset.id, "A3", {
      easting: 500300,
      description: "control point",
      accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
    });
    await useSurvemStore.getState().refreshDatasets();
    await waitFor(() =>
      expect(
        screen.getAllByText(/dataset is now v\d+/).length,
      ).toBeGreaterThan(0),
    );
  });
});

describe("QA panel — gates (P-04, §6.5)", () => {
  it("Field evaluates but sees no save or resolve controls (AC-07)", async () => {
    const { project, dataset } = await seedWorkspace();
    await addMember(project.id, FIELD_ID, "field", db, "local-user");
    await selectWorkspace(project.id, dataset.id);
    useSurvemStore.getState().setActingUserId(FIELD_ID);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();
    await screen.findByText(/You can evaluate QA\/QC and read saved runs/);
    await evaluate();

    await screen.findByText("QA result — verdict: Fail");
    expect(screen.queryByLabelText("QA run name")).toBeNull();
    await screen.findByText(/Only Admin or Engineer can save/);
    expect(
      screen.queryByRole("button", { name: "Resolve issue" }),
    ).toBeNull();
  });

  it("an archived dataset still evaluates; saving shows the frozen note", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    await archiveDataset(project.id, dataset.id, db, "local-user");
    render(<QaPanel disabled />);
    await screen.findByText("No saved QA runs yet.");
    await evaluate();

    await screen.findByText("QA result — verdict: Fail");
    expect(screen.queryByLabelText("QA run name")).toBeNull();
    await screen.findByText(/Saving is frozen/);
  });
});
