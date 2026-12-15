/**
 * QA/QC panel acceptance tests — SURVEM-PS-06 P-06 (§8).
 *
 * The §8 failure case the P-04 panel suite did not close:
 * cancellation during save-name entry writes nothing. The QA
 * save form has no Cancel button (unlike traverse apply), so
 * the proof is the abandonment shape: type a run name, abandon
 * it without saving — zero run rows, zero issue rows, the
 * saved-runs list still empty — then save the same evaluation
 * and see it land. The resolution form DOES have a real Cancel
 * button; cancelling it must leave the issue status unmoved.
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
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

/**
 * Two clean points 100 m apart plus one noisy-sigma point: the
 * default evaluation fails on exactly one accuracy error issue
 * (the qa-panel.test.tsx seed shape).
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

async function renderWorkspace(projectId: string, datasetId: string) {
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(projectId);
  await store.selectDataset(datasetId);
  render(
    <Suspense fallback={null}>
      <DatasetWorkspacePage
        params={resolvedParams({ projectId, datasetId })}
      />
    </Suspense>,
  );
  // A remount reopens on the hash-persisted tab; start from the
  // overview so the points-table wait below is meaningful.
  fireEvent.click(await screen.findByRole("tab", { name: "Overview" }));
  await screen.findByText("A1");
  // Panels live behind workspace tabs now; QA is on QA/QC.
  fireEvent.click(screen.getByRole("tab", { name: "QA/QC" }));
  await screen.findByText("No saved QA runs yet.");
}

describe("QA panel — cancellation (§8)", () => {
  it("abandoning save-name entry writes nothing; saving afterwards still works", async () => {
    const { project, dataset } = await seedWorkspace();
    await renderWorkspace(project.id, dataset.id);

    fireEvent.click(
      screen.getByRole("button", { name: "Evaluate QA/QC" }),
    );
    await screen.findByText("QA result — verdict: Fail");

    // Type a name, then abandon it: clear the field and walk
    // away without ever clicking Save.
    const nameInput = await screen.findByLabelText("QA run name");
    fireEvent.change(nameInput, { target: { value: "QA-ABANDONED" } });
    fireEvent.change(nameInput, { target: { value: "" } });

    expect(await db.qaRuns.count()).toBe(0);
    expect(await db.qaIssues.count()).toBe(0);
    expect(screen.getByText("No saved QA runs yet.")).toBeTruthy();

    // The same evaluation is not consumed: saving it now lands.
    fireEvent.change(nameInput, { target: { value: "QA-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save QA run" }));
    await screen.findByText(/Saved as QA-01/);
    expect(await db.qaRuns.count()).toBe(1);
    expect(await db.qaIssues.count()).toBe(1);
  });

  it("cancelling the resolution form leaves the issue open and unwritten", async () => {
    const { project, dataset } = await seedWorkspace();
    await renderWorkspace(project.id, dataset.id);

    fireEvent.click(
      screen.getByRole("button", { name: "Evaluate QA/QC" }),
    );
    await screen.findByText("QA result — verdict: Fail");
    fireEvent.change(await screen.findByLabelText("QA run name"), {
      target: { value: "QA-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save QA run" }));
    await screen.findByText(/Saved as QA-01/);
    fireEvent.click(
      await screen.findByRole("button", { name: "View QA run" }),
    );
    await screen.findByText("Stored issues");

    fireEvent.click(
      await screen.findByRole("button", { name: "Resolve issue" }),
    );
    fireEvent.change(await screen.findByLabelText("Resolution note"), {
      target: { value: "changed my mind" },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel resolution" }),
    );

    const stored = await db.qaIssues.toArray();
    expect(stored).toHaveLength(1);
    expect(stored[0].status).toBe("open");
    expect(stored[0].resolutionNote).toBeUndefined();
    expect(stored[0].resolvedBy).toBeUndefined();
  });
});
